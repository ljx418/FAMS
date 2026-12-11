/**
 * ELG-RESEARCH-RUNNER — the publication and the read-only reading of the candidate.
 *
 * The runner reuses the accepted ER0 publication primitive: the attempt is reserved
 * exclusively, the payload tree hash is computed before any byte reaches the disk, the
 * publication is an atomic same-device rename and the seal detects a later tampering.
 *
 * The publisher NEVER accepts a self-issued authorization: it re-verifies the strict
 * context, the context digest, the two manifests, the physical snapshot, the actual
 * economic bytes of BOTH roots and the binding of the verification BEFORE it reserves the
 * attempt. A stub, a rejected or a foreign verification never reaches a reservation.
 *
 * The reader is read only: it verifies the exact payload file set, the closed schema of
 * every payload file, the external context, the actual source and fact snapshots, the two
 * roots and the independent economic result. It never re-runs the producer and it never
 * trusts the report that the candidate published about itself.
 */

import { createHash } from 'node:crypto';
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  realpathSync,
  writeFileSync,
} from 'node:fs';
import { resolve, sep } from 'node:path';

import { ElgEr0PayloadFile } from '../contract/payload.js';
import {
  ElgEr0PublishResult,
  ElgEr0VerifyExpectation,
  ElgEr0VerifyReport,
  buildWorkRoot,
  probeHardlinkSupport,
  publishAttempt,
  reserveAttempt,
  verifyPublishedAttempt,
} from '../publication/index.js';

import {
  RunnerContext,
  RunnerMode,
  assertUnderRoot,
  resolveModeRoot,
  runnerContextHash,
  runnerCanonicalJson,
  validateRunnerContext,
} from './authority.js';
import { RunnerCohortResult, RunnerSnapshotModules } from './runner.js';
import { RunnerSnapshot } from './snapshot.js';
import { runnerLoadSnapshot } from './snapshot.js';
import {
  RUNNER_FINAL_STATE_SHAPE,
  RUNNER_JOURNAL_SHAPE,
  RUNNER_SESSION_STATE_SHAPE,
  RunnerVerificationReport,
  runnerValidateClosedShape,
  runnerVerifyArtifacts,
} from './verification.js';

/** The exact twelve payload files of contract 107. */
export const RUNNER_PAYLOAD_FILES: readonly string[] = Object.freeze([
  'authority/receipt.json',
  'inputs/manifest.json',
  'reports/candidate.json',
  'reports/tests.json',
  'reports/verification.json',
  'root-a/final-state.json',
  'root-a/journal.json',
  'root-a/session-states.json',
  'root-b/final-state.json',
  'root-b/journal.json',
  'root-b/session-states.json',
  'sources/manifest.json',
]);

/** The rejection of a publication that is not trusted. */
export class RunnerPublicationError extends Error {
  constructor(readonly rule: string, detail: string) {
    super(`PUBLICATION_REJECTED ${rule}: ${detail}`);
    this.name = 'RunnerPublicationError';
  }
}

/**
 * The runs root of one mode.
 *
 * The context fixes the exact publication root of a mode. The ER0 primitive addresses an
 * attempt as `<runsRoot>/<stageId>/<attempt>`, so the runs root of a mode is the parent of
 * the stage directory and the result is checked against the registered root.
 */
export function runnerRunsRootOf(context: RunnerContext, mode: RunnerMode): {
  readonly runsRoot: string;
  readonly attemptRoot: string;
} {
  const attemptRoot = resolveModeRoot(context, mode);
  const runsRoot = resolve(attemptRoot, '..', '..');
  const derived = resolve(runsRoot, context.stageId, context.attempt);
  if (derived !== attemptRoot) {
    throw new RunnerPublicationError(
      'root-mapping',
      `the mode ${mode} maps to ${attemptRoot} but the runs root derives ${derived}`,
    );
  }
  return { runsRoot, attemptRoot };
}

/** The input of a publication. */
export interface RunnerPublicationInput {
  readonly context: RunnerContext;
  readonly contextSha256: string;
  readonly mode: RunnerMode;
  readonly snapshot: RunnerSnapshot;
  readonly cohortA: RunnerCohortResult;
  readonly cohortB: RunnerCohortResult;
  readonly verification: RunnerVerificationReport;
  readonly testsReport: unknown;
  readonly candidateReport: unknown;
  readonly receipt: unknown;
  readonly workRoot: string;
  readonly reservedAt: string;
  readonly nonce: string;
}

/**
 * Build the twelve payload files.
 *
 * The payload is the candidate: the authority receipt, the two manifests, the two roots and
 * the three reports. The file set is exact and it never carries a second candidate.
 */
export function runnerBuildPayloadFiles(input: RunnerPublicationInput): ElgEr0PayloadFile[] {
  const files: ElgEr0PayloadFile[] = [
    { relativePath: 'authority/receipt.json', value: input.receipt },
    { relativePath: 'inputs/manifest.json', value: input.snapshot.inputManifest },
    { relativePath: 'sources/manifest.json', value: input.snapshot.sourceManifest },
    { relativePath: 'root-a/journal.json', value: input.cohortA.journalArtifact },
    { relativePath: 'root-a/final-state.json', value: input.cohortA.finalStateArtifact },
    { relativePath: 'root-a/session-states.json', value: input.cohortA.sessionStateArtifact },
    { relativePath: 'root-b/journal.json', value: input.cohortB.journalArtifact },
    { relativePath: 'root-b/final-state.json', value: input.cohortB.finalStateArtifact },
    { relativePath: 'root-b/session-states.json', value: input.cohortB.sessionStateArtifact },
    { relativePath: 'reports/verification.json', value: input.verification },
    { relativePath: 'reports/tests.json', value: input.testsReport },
    { relativePath: 'reports/candidate.json', value: input.candidateReport },
  ];
  const names = files.map((file) => file.relativePath).sort();
  const expected = [...RUNNER_PAYLOAD_FILES].sort();
  if (names.length !== expected.length || names.some((name, index) => name !== expected[index])) {
    throw new RunnerPublicationError('payload-set', 'the payload file set is not the frozen set');
  }
  return files;
}

/** The only receipt projection permitted by an externally fixed context. */
export function runnerReceiptFromContext(context: RunnerContext): Record<string, unknown> {
  return { ...context, schemaVersion: 'elg.runner.authority.v1', contextSha256: runnerContextHash(context) };
}

/** The outcome of the publication readiness check. */
export interface RunnerPublishBinding {
  readonly ok: boolean;
  readonly violations: readonly string[];
}

/**
 * Re-verify every binding of the candidate BEFORE the attempt is reserved.
 *
 * The check refuses a stub, a rejected and a foreign verification, a drifted context, a
 * drifted manifest, a drifted snapshot and two roots whose economic bytes differ. A
 * refusal leaves the attempt root absent, so a rejected candidate never consumes the
 * single formal publication budget.
 */
export function runnerAssertPublishable(input: {
  readonly context: RunnerContext;
  readonly contextSha256: string;
  readonly snapshot: RunnerSnapshot;
  readonly cohortA: RunnerCohortResult;
  readonly cohortB: RunnerCohortResult;
  readonly verification: RunnerVerificationReport;
  readonly modules: RunnerSnapshotModules;
}): RunnerPublishBinding {
  const violations: string[] = [];
  try {
    validateRunnerContext(input.context);
  } catch (error) {
    violations.push(`the context is refused: ${(error as Error).message}`);
  }
  const contextDigest = runnerContextHash(input.context);
  if (contextDigest !== input.contextSha256) {
    violations.push(
      `the context carries ${contextDigest} instead of the fixed ${input.contextSha256}`,
    );
  }
  violations.push(...runnerVerifySnapshotTreeForPublication(input.snapshot, input.context));
  if (
    input.modules.canonical.e3CanonicalDigest(input.snapshot.inputManifest) !==
    input.context.inputManifestHash
  ) {
    violations.push('the snapshot input manifest differs from the context');
  }
  if (
    input.modules.canonical.e3CanonicalDigest(input.snapshot.sourceManifest) !==
    input.context.sourceManifestHash
  ) {
    violations.push('the snapshot source manifest differs from the context');
  }
  const bytes = (value: unknown): string => input.modules.canonical.e3CanonicalJson(value);
  if (bytes(input.cohortA.journalArtifact) !== bytes(input.cohortB.journalArtifact)) {
    violations.push('the two roots carry different journal bytes');
  }
  if (bytes(input.cohortA.finalStateArtifact) !== bytes(input.cohortB.finalStateArtifact)) {
    violations.push('the two roots carry different final state bytes');
  }
  if (bytes(input.cohortA.sessionStateArtifact) !== bytes(input.cohortB.sessionStateArtifact)) {
    violations.push('the two roots carry different session state bytes');
  }
  const verification = input.verification;
  if (verification === null || verification === undefined) {
    violations.push('the verification is missing');
    return { ok: false, violations };
  }
  if (verification.status !== 'VERIFIED') {
    violations.push(`the verification carries the status ${String(verification.status)}`);
  }
  if (verification.failedCheckIds.length > 0) {
    violations.push(`the verification carries the failed checks ${verification.failedCheckIds.join(',')}`);
  }
  if (verification.stageId !== input.context.stageId) {
    violations.push('the verification belongs to another stage');
  }
  if (verification.attempt !== input.context.attempt) {
    violations.push('the verification belongs to another attempt');
  }
  if (verification.inputManifestSha256 !== input.context.inputManifestHash) {
    violations.push('the verification is bound to another input manifest');
  }
  if (verification.sourceManifestSha256 !== input.context.sourceManifestHash) {
    violations.push('the verification is bound to another source manifest');
  }
  const observedIds = verification.observedFixtureIds;
  const cohortIds = input.cohortA.fixtureIds;
  if (
    observedIds.length !== cohortIds.length ||
    observedIds.some((id, index) => id !== cohortIds[index])
  ) {
    violations.push('the verification does not cover the fixtures of the cohort');
  }
  for (const entry of input.cohortA.journal) {
    const observed = input.modules.canonical.e3CanonicalDigest(
      input.cohortA.finalStates.find((row) => row.fixtureId === entry.fixtureId)?.finalState ?? null,
    );
    const derived = verification.hashes[`${entry.fixtureId}.observedStateSha256`];
    if (derived !== observed) {
      violations.push(`the verification is not bound to the final state of ${entry.fixtureId}`);
    }
    const observedJournal = input.modules.canonical.e3CanonicalDigest(entry.events);
    const verifiedJournal = verification.hashes[`${entry.fixtureId}.observedJournalSha256`];
    if (verifiedJournal !== observedJournal) {
      violations.push(`the verification is not bound to the journal of ${entry.fixtureId}`);
    }
  }
  for (const cohort of [input.cohortA, input.cohortB]) {
    violations.push(...runnerVerifyArtifacts(input.snapshot, input.modules, cohort, {
      stageId: input.context.stageId, attempt: input.context.attempt, mode: cohort.mode,
      inputManifestSha256: input.context.inputManifestHash, sourceManifestSha256: input.context.sourceManifestHash,
    }).violations);
  }
  return { ok: violations.length === 0, violations };
}

/**
 * Verify the physical snapshot for a publication.
 *
 * The function enumerates the ACTUAL file set of the snapshot and it compares it with the
 * expected set. An extra file, a missing file, a symbolic link and a hard link alias are
 * refusals, and the digests of the manifest files themselves are compared with the digests
 * that the context carries.
 */
export function runnerVerifySnapshotTreeForPublication(
  snapshot: RunnerSnapshot,
  context: RunnerContext,
): readonly string[] {
  const violations: string[] = [];
  const expected = new Map<string, string>();
  for (const row of snapshot.inputManifest.fixtures) {
    expected.set(`inputs/${row.relativePath}`, row.sha256);
  }
  for (const row of snapshot.inputManifest.contractArtifacts) {
    expected.set(`inputs/${row.relativePath}`, row.sha256);
  }
  for (const row of snapshot.sourceManifest.files) {
    expected.set(`sources/${row.relativePath}`, row.sha256);
  }
  const observed = new Map<string, string>();
  expected.set('manifests/inputs.manifest.json', context.inputManifestHash);
  expected.set('manifests/sources.manifest.json', context.sourceManifestHash);
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      const stat = lstatSync(absolute);
      if (stat.isSymbolicLink()) {
        violations.push(`the snapshot carries the symbolic link ${relativePath}`);
        continue;
      }
      if (stat.isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (!stat.isFile()) {
        violations.push(`the snapshot carries the irregular file ${relativePath}`);
        continue;
      }
      if (stat.nlink !== 1) {
        violations.push(`the snapshot carries the hard link alias ${relativePath}`);
        continue;
      }
      observed.set(relativePath, runnerBytesDigest(absolute));
    }
  };
  walk(snapshot.root, '');
  for (const [relativePath, digest] of observed) {
    const wanted = expected.get(relativePath);
    if (wanted === undefined) {
      violations.push(`the snapshot carries the undeclared file ${relativePath}`);
      continue;
    }
    if (wanted !== digest) {
      violations.push(`the snapshot copy of ${relativePath} carries ${digest}`);
    }
  }
  for (const relativePath of expected.keys()) {
    if (!observed.has(relativePath)) {
      violations.push(`the snapshot lost the file ${relativePath}`);
    }
  }
  if (violations.length > 0) return violations;
  const manifestDirectory = resolve(snapshot.root, 'manifests');
  const inputDigest = runnerBytesDigest(resolve(manifestDirectory, 'inputs.manifest.json'));
  const sourceDigest = runnerBytesDigest(resolve(manifestDirectory, 'sources.manifest.json'));
  if (inputDigest !== context.inputManifestHash) {
    violations.push('the manifest file of the inputs differs from the context');
  }
  if (sourceDigest !== context.sourceManifestHash) {
    violations.push('the manifest file of the sources differs from the context');
  }
  return violations;
}

/** The physical digest of one file. */
function runnerBytesDigest(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

/** The outcome of a publication. */
export interface RunnerPublicationOutcome {
  readonly status: 'PUBLISHED' | 'PARTIAL';
  readonly mode: RunnerMode;
  readonly attemptRoot: string;
  readonly publishedPath: string | null;
  readonly payloadTreeHash: string;
  readonly sha256SumsSha256: string;
  readonly sealSha256: string;
  readonly payloadFileCount: number;
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly hardlinkEnforced: boolean;
  readonly hardlinkLimitation: string;
  readonly detail: string;
}

/**
 * Publish the candidate.
 *
 * The publication consumes ONE attempt: the reservation is exclusive and the attempt is
 * never reused. The publisher re-verifies every binding before the reservation and it
 * never removes the visible partial evidence.
 */
export function runnerPublishCandidate(
  input: RunnerPublicationInput,
  modules: RunnerSnapshotModules,
): RunnerPublicationOutcome {
  if (input.cohortA.mode !== input.mode || input.cohortB.mode !== input.mode || input.verification.mode !== input.mode) {
    throw new RunnerPublicationError('binding', 'the actual artifacts and verification must belong to the publication mode');
  }
  const { runsRoot, attemptRoot } = runnerRunsRootOf(input.context, input.mode);
  const binding = runnerAssertPublishable({
    context: input.context,
    contextSha256: input.contextSha256,
    snapshot: input.snapshot,
    cohortA: input.cohortA,
    cohortB: input.cohortB,
    verification: input.verification,
    modules,
  });
  if (!binding.ok) {
    throw new RunnerPublicationError(
      'binding',
      `the candidate is refused before the reservation: ${binding.violations.join('; ')}`,
    );
  }
  if (modules.canonical.e3CanonicalJson(input.receipt) !== modules.canonical.e3CanonicalJson(runnerReceiptFromContext(input.context))) {
    throw new RunnerPublicationError('receipt-binding', 'the actual receipt differs from the complete externally fixed context');
  }
  const payloadFiles = runnerBuildPayloadFiles(input);
  const boundInputHashes: Record<string, string> = {
    contextSha256: input.contextSha256,
    inputManifestSha256: input.context.inputManifestHash,
    sourceManifestSha256: input.context.sourceManifestHash,
    contractHash: input.context.contractHash,
  };
  mkdirSync(input.workRoot, { recursive: true });
  const probe = probeHardlinkSupport(input.workRoot);
  const enforceSingleLink = probe.linkSupported && probe.linkCountReliable;
  const reservation = reserveAttempt({
    runsRoot,
    stageId: input.context.stageId,
    attempt: input.context.attempt,
    implementationOwner: input.context.owner,
    reservedAt: input.reservedAt,
  });
  if (reservation.attemptRoot !== attemptRoot) {
    throw new RunnerPublicationError(
      'root-mapping',
      `the reservation landed on ${reservation.attemptRoot} instead of ${attemptRoot}`,
    );
  }
  const workRootBuild = buildWorkRoot(resolve(input.workRoot, 'payload'), payloadFiles, {
    enforceSingleLink,
  });
  const published: ElgEr0PublishResult = publishAttempt({
    runsRoot,
    stageId: input.context.stageId,
    attempt: input.context.attempt,
    implementationOwner: input.context.owner,
    workRootBuild,
    payloadFiles,
    boundInputHashes,
    packageBaselineSha256: input.context.contractHash,
    nonce: input.nonce,
    reservedAt: input.reservedAt,
    hardlinkProbe: probe,
  });
  assertUnderRoot(attemptRoot, published.publishedPath ?? attemptRoot);
  return {
    status: published.status,
    mode: input.mode,
    attemptRoot,
    publishedPath: published.publishedPath,
    payloadTreeHash: published.payloadTreeHash,
    sha256SumsSha256: published.sha256SumsSha256,
    sealSha256: published.sealSha256,
    payloadFileCount: published.entries.length,
    boundInputHashes,
    hardlinkEnforced: enforceSingleLink,
    hardlinkLimitation: probe.detail,
    detail: published.detail,
  };
}

/**
 * The external expectation of a published candidate.
 *
 * The expectation is composed by the caller from the trusted context and it is validated
 * BEFORE the seal is compared.
 */
export function runnerPublicationExpectation(
  context: RunnerContext,
  boundInputHashes: Readonly<Record<string, string>>,
  hardlinkEnforced: boolean,
  hardlinkLimitation: string,
): ElgEr0VerifyExpectation {
  return {
    stageId: context.stageId,
    attempt: context.attempt,
    implementationOwner: context.owner,
    boundInputHashes,
    packageBaselineSha256: context.contractHash,
    enforceSingleLink: hardlinkEnforced,
    hardlinkLimitation,
  };
}

/**
 * Assert that a report path lies outside the candidate.
 *
 * The check resolves the REAL ancestors of the report path: a symbolic link in the path and
 * a leaf that is an alias of a file inside the candidate are both refusals. A string
 * prefix alone is never accepted.
 */
export function runnerAssertReportPathOutside(
  candidateRoot: string,
  reportPath: string,
): string {
  const resolved = resolve(reportPath);
  const candidate = resolve(candidateRoot);
  let ancestor = resolve(resolved, '..');
  while (true) {
    if (existsSync(ancestor) && lstatSync(ancestor).isSymbolicLink()) {
      throw new RunnerPublicationError(
        'report-path',
        `the ancestor ${ancestor} of the report path is a symbolic link`,
      );
    }
    const parentAncestor = resolve(ancestor, '..');
    if (parentAncestor === ancestor) break;
    ancestor = parentAncestor;
  }
  const realCandidate = existsSync(candidate) ? realpathSync(candidate) : candidate;
  const parent = resolve(resolved, '..');
  const realParent = existsSync(parent) ? realpathSync(parent) : parent;
  if (realParent === realCandidate || realParent.startsWith(`${realCandidate}${sep}`)) {
    throw new RunnerPublicationError(
      'report-path',
      `the report path ${resolved} resolves into the candidate root ${realCandidate}`,
    );
  }
  if (existsSync(resolved)) {
    const leaf = lstatSync(resolved);
    if (leaf.isSymbolicLink() || !leaf.isFile() || leaf.nlink !== 1) {
      throw new RunnerPublicationError(
        'report-path',
        `the report path ${resolved} is a symbolic link`,
      );
    }
    const realLeaf = realpathSync(resolved);
    if (realLeaf === realCandidate || realLeaf.startsWith(`${realCandidate}${sep}`)) {
      throw new RunnerPublicationError(
        'report-path',
        `the report path ${resolved} is an alias of a file inside the candidate`,
      );
    }
  }
  return resolved;
}

/** The read-only reading of a published candidate. */
export interface RunnerReadOptions {
  readonly context: RunnerContext;
  readonly mode: RunnerMode;
  readonly boundInputHashes: Readonly<Record<string, string>>;
  readonly hardlinkEnforced: boolean;
  readonly hardlinkLimitation: string;
  readonly reportPath: string;
  /** the physical snapshot that the packaged manifests declare */
  readonly snapshotRoot?: string;
  readonly modules?: RunnerSnapshotModules;
}

/** The outcome of the read-only reading. */
export interface RunnerReadOutcome {
  readonly report: ElgEr0VerifyReport;
  readonly reportPath: string;
  readonly violations: readonly string[];
  readonly ok: boolean;
}

/**
 * Read the published candidate, read only.
 *
 * The function never deletes, never repairs and never re-runs the producer. It verifies
 * the seal, the exact payload file set, the closed schema of every payload file, the
 * external context, the physical snapshot, the two roots and the independent economic
 * result. The report that the candidate published about itself is never trusted.
 */
export function runnerVerifyPublishedCandidate(options: RunnerReadOptions): RunnerReadOutcome {
  if (options.snapshotRoot === undefined || options.modules === undefined) {
    throw new RunnerPublicationError('snapshot-required', 'the physical snapshot and independent modules are required');
  }
  const { runsRoot, attemptRoot } = runnerRunsRootOf(options.context, options.mode);
  const reportPath = runnerAssertReportPathOutside(attemptRoot, options.reportPath);
  if (!existsSync(attemptRoot)) {
    throw new RunnerPublicationError('missing', `the candidate root ${attemptRoot} is missing`);
  }
  const expectation = runnerPublicationExpectation(
    options.context,
    options.boundInputHashes,
    options.hardlinkEnforced,
    options.hardlinkLimitation,
  );
  const report = verifyPublishedAttempt({
    stageRoot: resolve(runsRoot, options.context.stageId),
    expectation,
  });
  const violations: string[] = [];
  const publishedPath = report.publishedPath;
  if (report.ok && publishedPath !== null) {
    violations.push(...runnerVerifyPublishedPayload(options, publishedPath));
  }
  const ok = report.ok && violations.length === 0;
  mkdirSync(resolve(reportPath, '..'), { recursive: true });
  writeFileSync(
    reportPath,
    Buffer.from(
      `${JSON.stringify({ ...report, payloadViolations: violations, ok }, null, 2)}\n`,
      'utf8',
    ),
  );
  return { report, reportPath, violations, ok };
}

/**
 * Verify the published payload beyond the ER0 seal.
 *
 * The function checks the exact payload file set, the closed schema of the three
 * artifacts, the identity of the receipt, the physical snapshot and the independent
 * economic result of the two roots. It never re-runs the producer.
 */
export function runnerVerifyPublishedPayload(
  options: RunnerReadOptions,
  publishedPath: string,
): readonly string[] {
  const violations: string[] = [];
  const payloadNames: string[] = [];
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      const relativePath = prefix === '' ? name : `${prefix}/${name}`;
      if (lstatSync(absolute).isDirectory()) {
        walk(absolute, relativePath);
        continue;
      }
      if (relativePath === 'SHA256SUMS' || relativePath === 'candidate-seal.json') continue;
      payloadNames.push(relativePath);
    }
  };
  walk(publishedPath, '');
  payloadNames.sort();
  const expected = [...RUNNER_PAYLOAD_FILES].sort();
  if (
    payloadNames.length !== expected.length ||
    payloadNames.some((name, index) => name !== expected[index])
  )
 {
    violations.push(`the payload carries [${payloadNames.join(',')}] instead of the frozen set`);
  }
  const read = (relativePath: string): unknown => {
    const path = resolve(publishedPath, relativePath);
    if (!existsSync(path)) {
      violations.push(`the payload lacks ${relativePath}`);
      return null;
    }
    return JSON.parse(readFileSync(path, 'utf8')) as unknown;
  };
  for (const root of ['root-a', 'root-b']) {
    const journal = read(`${root}/journal.json`);
    const finalState = read(`${root}/final-state.json`);
    const sessionStates = read(`${root}/session-states.json`);
    violations.push(
      ...runnerValidateClosedShape(journal, RUNNER_JOURNAL_SHAPE).map(
        (violation) => `${root}/journal.json: ${violation}`,
      ),
    );
    violations.push(
      ...runnerValidateClosedShape(finalState, RUNNER_FINAL_STATE_SHAPE).map(
        (violation) => `${root}/final-state.json: ${violation}`,
      ),
    );
    violations.push(
      ...runnerValidateClosedShape(sessionStates, RUNNER_SESSION_STATE_SHAPE).map(
        (violation) => `${root}/session-states.json: ${violation}`,
      ),
    );
    for (const artifact of [journal, finalState, sessionStates]) {
      const record = artifact as Record<string, unknown> | null;
      if (record === null) continue;
      if (record['stageId'] !== options.context.stageId) {
        violations.push(`${root} carries the stage ${String(record['stageId'])}`);
      }
      if (record['attempt'] !== options.context.attempt) {
        violations.push(`${root} carries the attempt ${String(record['attempt'])}`);
      }
      if (record['mode'] !== options.mode) {
        violations.push(`${root} carries the mode ${String(record['mode'])}`);
      }
    }
  }
  const journalA = read('root-a/journal.json') as Record<string, unknown> | null;
  const journalB = read('root-b/journal.json') as Record<string, unknown> | null;
  if (journalA !== null && journalB !== null) {
    if (JSON.stringify(journalA) !== JSON.stringify(journalB)) {
      violations.push('the two published roots carry different journal bytes');
    }
  }
  const receipt = read('authority/receipt.json') as Record<string, unknown> | null;
  if (runnerCanonicalJson(receipt) !== runnerCanonicalJson(runnerReceiptFromContext(options.context))) violations.push('the actual receipt differs from the complete externally fixed context');
  const closedPayloadReports: Record<string, string[]> = {
    'authority/receipt.json': ['schemaVersion','stageId','attempt','owner','contractHash','inputManifestHash','sourceManifestHash','formalRoot','rehearsalRoot','capabilities','budgets','modeMapping','activationReceiptHash','contextSha256'],
    'reports/tests.json': ['schemaVersion','stageId','attempt','status','checkCount','checks','failedCheckIds','failureCount','note','syntheticOnly'],
    'reports/candidate.json': ['schemaVersion','stageId','attempt','mode','owner','contractHash','activationReceiptHash','contextSha256','budgets','capabilities','modeMapping','roots','closure','inputs','environment','commands','dualRootIdentical','verification','limitations','prohibitedCounts','nextGate','workRoot'],
    'reports/verification.json': ['schemaVersion','stageId','attempt','mode','status','observedFixtureIds','expectedEventCount','observedEventCount','verifiedBoundaryCount','failedCheckIds','checks','hashes','matrixCoverage','inheritance','inputManifestSha256','sourceManifestSha256','readOnly','resolutionEconomicTraces','sessionStateComparison'],
  };
  for (const [name, allowed] of Object.entries(closedPayloadReports)) {
    const report = read(name) as Record<string, unknown> | null;
    if (!report || typeof report !== 'object' || Array.isArray(report) || typeof report.schemaVersion !== 'string') violations.push(`the ${name} must be a versioned object`);
    else for (const key of Object.keys(report)) if (!allowed.includes(key)) violations.push(`the ${name} carries unknown field ${key}`);
  }
  if (receipt === null) {
    violations.push('the payload lacks the authority receipt');
  } else {
    for (const key of ['stageId', 'attempt', 'owner', 'contractHash']) {
      if (receipt[key] !== (options.context as unknown as Record<string, unknown>)[key]) {
        violations.push(`the published receipt carries another ${key}`);
      }
    }
    if (receipt['formalRoot'] !== options.context.formalRoot) {
      violations.push('the published receipt carries another formal root');
    }
    if (receipt['rehearsalRoot'] !== options.context.rehearsalRoot) {
      violations.push('the published receipt carries another rehearsal root');
    }
  }
  if (options.modules === undefined || options.snapshotRoot === undefined) violations.push('the physical snapshot and independent modules are required');
  else violations.push(...runnerVerifyPublishedEconomics(options, publishedPath));
  return violations;
}

/**
 * Re-derive the economic result of the published roots from the physical snapshot.
 *
 * The function NEVER re-runs the producer: it replays the sealed facts with the
 * independent verifier of the frozen stage and it compares the derived result with the
 * published artifacts. A coordinated tamper of the economic artifacts is refused even when
 * the sums and the seal are recomputed.
 */
export function runnerVerifyPublishedEconomics(
  options: RunnerReadOptions,
  publishedPath: string,
): readonly string[] {
  const violations: string[] = [];
  const modules = options.modules as RunnerSnapshotModules;
  const snapshotRoot = options.snapshotRoot as string;
  if (!existsSync(snapshotRoot)) {
    violations.push('the physical snapshot of the published candidate is missing');
    return violations;
  }
  const fixtureDirectory = resolve(snapshotRoot, 'inputs', 'fixtures');
  if (!existsSync(fixtureDirectory)) {
    violations.push('the physical snapshot of the published candidate lost its facts');
    return violations;
  }
  const snapshot = runnerLoadSnapshot(snapshotRoot);
  violations.push(...runnerVerifySnapshotTreeForPublication(snapshot, options.context));
  const read = (name: string): any => JSON.parse(readFileSync(resolve(publishedPath, name), 'utf8'));
  for (const [name, expectedHash] of [['inputs/manifest.json', options.context.inputManifestHash], ['sources/manifest.json', options.context.sourceManifestHash]]) {
    const bytes = readFileSync(resolve(publishedPath, name!));
    if (createHash('sha256').update(bytes).digest('hex') !== expectedHash) violations.push(`the published ${name} differs from external context`);
  }
  for (const root of ['root-a', 'root-b']) {
    const journalArtifact = read(`${root}/journal.json`);
    const finalStateArtifact = read(`${root}/final-state.json`);
    const sessionStateArtifact = read(`${root}/session-states.json`);
    const cohort: RunnerCohortResult = {
      mode: options.mode, fixtureIds: journalArtifact.journal.map((row: any) => row.fixtureId),
      journal: journalArtifact.journal, finalStates: finalStateArtifact.fixtures,
      sessionStates: sessionStateArtifact.fixtures, counts: {},
      journalArtifact, finalStateArtifact, sessionStateArtifact,
    };
    violations.push(...runnerVerifyArtifacts(snapshot, modules, cohort, {
      stageId: options.context.stageId, attempt: options.context.attempt, mode: options.mode,
      inputManifestSha256: options.context.inputManifestHash, sourceManifestSha256: options.context.sourceManifestHash,
    }).violations);
    for (const name of ['journal.json', 'final-state.json', 'session-states.json']) {
      if (!readFileSync(resolve(publishedPath, 'root-a', name)).equals(readFileSync(resolve(publishedPath, 'root-b', name)))) violations.push(`the roots differ in ${name}`);
    }
  }
  return violations;
}

/** Read the seal of a published candidate, read only. */
export function runnerReadSeal(attemptRoot: string): unknown {
  const candidates = readdirSync(attemptRoot)
    .filter((name) => existsSync(resolve(attemptRoot, name, 'candidate-seal.json')))
    .sort();
  if (candidates.length !== 1) {
    throw new RunnerPublicationError(
      'missing',
      `the attempt root ${attemptRoot} carries ${candidates.length} sealed directories`,
    );
  }
  const path = resolve(attemptRoot, candidates[0] as string, 'candidate-seal.json');
  return JSON.parse(readFileSync(path, 'utf8')) as unknown;
}

export { probeHardlinkSupport as runnerProbeHardlinkSupport };
