/**
 * ELG-E2 — the publication command.
 *
 * This is the ONLY script of the Stage that writes under `runs/ELG-E2-LEDGER`. It reads the
 * sealed command evidence, the deterministic matrix and the two disposable roots, builds the
 * EXACT contract payload file set, validates every artifact against its closed schema,
 * EXCLUSIVELY reserves `runs/ELG-E2-LEDGER/CODEX_FIX`, publishes the sealed payload with the
 * hash-pinned legacy ER0 protocol and verifies the published attempt.
 *
 * The command runs EXACTLY ONCE per attempt. A second invocation is refused by the
 * exclusive reservation and it never reuses, resumes, renames or deletes an attempt.
 *
 * Usage: `elg-e2-package.ts --attempt=CODEX_FIX --command-evidence=<work path>`
 */

import { closeSync, existsSync, fstatSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

import {
  ElgEr0AttemptAlreadyReservedError,
  ElgEr0FilesystemDurabilityError,
  publishAttempt,
  reserveAttempt,
  verifyPublishedAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  E2_AMENDMENT_SHA256,
  E2_ATTEMPT,
  E2_ATTEMPT_WORK_ROOT,
  E2_BACKEND_ROOT,
  E2_C0_PAYLOAD_TREE_SHA256,
  E2_C0_RESERVATION_SHA256,
  E2_C0_SEAL_SHA256,
  E2_C0_SUMS_SHA256,
  E2_CONTRACT_SHA256,
  E2_CODEX_FIX_RECEIPT_SHA256,
  E2_DIAGNOSTIC_HASHES,
  E2_IMPLEMENTATION_OWNER,
  E2_MANIFEST_SHA256,
  E2_NEXT_GATE,
  E2_PACKAGE_BASELINE_SHA256,
  E2_PRODUCER_ENTRYPOINTS,
  E2_PUBLICATION_HASHES,
  E2_R1_PROMPT_SHA256,
  E2_R1_RECEIPT_SHA256,
  E2_R1_FINAL_REVIEW_SHA256,
  E2_R1_PAYLOAD_TREE_SHA256,
  E2_R1_RESERVATION_SHA256,
  E2_R1_SEAL_SHA256,
  E2_R1_SUMS_SHA256,
  E2_REALITY_REPORT_SHA256,
  E2_REVIEW_SHA256,
  E2_RUNS_CONTAINER,
  E2_RUNS_STAGE_ROOT,
  E2_STAGE_ID,
  E2_VERIFIER_ENTRYPOINTS,
  buildSourceManifest,
  forbiddenActionCounters,
  listFiles,
  runStartAssertion,
  runProducerSourceGuard,
  say,
  sha256Bytes,
  sha256File,
} from './elg-e2-common.js';
import {
  canonicalJson,
  E2_CANDIDATE_REPORT_SCHEMA,
  E2_COMMAND_EVIDENCE_SCHEMA,
  E2_DUAL_ROOT_REPORT_SCHEMA,
  E2_ENGINE_CONTRACT_SCHEMA,
  E2_FALSIFICATION_MATRIX_SCHEMA,
  E2_FINAL_STATE_BUNDLE_SCHEMA,
  E2_FIXTURE_MANIFEST_SCHEMA,
  E2_FIXTURE_SCHEMA,
  E2_INPUT_MANIFEST_SCHEMA,
  E2_LEGACY_REGRESSION_SCHEMA,
  E2_ROOT_ARTIFACT_SCHEMA,
  E2_SESSION_STATE_BUNDLE_SCHEMA,
  E2_SOURCE_CLOSURES_SCHEMA,
  E2_VERIFICATION_REPORT_SCHEMA,
  E2ObjectSchema,
  buildEngineContract,
  canonicalBytes,
  validateE2JournalPayloads,
  validateE2Schema,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/index.js';

/** The argument of one named command-line flag. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** One payload file. */
interface PayloadFile {
  readonly relativePath: string;
  readonly value: unknown;
}

/** One payload entry, in the shape of the legacy publication protocol. */
interface PayloadEntry {
  readonly relativePath: string;
  readonly byteLength: number;
  readonly fileSha256: string;
}

/**
 * The EXACT payload file set of contract §15.
 *
 * The set is frozen and it is compared in BOTH directions: a missing file and an extra
 * file both fail the publication before the attempt is reserved.
 */
export const E2_PAYLOAD_FILE_SET: readonly string[] = Object.freeze([
  'contract/engine-contract.json',
  'contract/input-manifest.json',
  'contract/source-closures.json',
  'fixtures/fixture-manifest.json',
  'fixtures/active-risk.json',
  'fixtures/cash-competition.json',
  'fixtures/company-actions.json',
  'fixtures/execution-blocks.json',
  'fixtures/grid-d3-fill.json',
  'fixtures/grid-d4-fill.json',
  'fixtures/malformed-facts.json',
  'fixtures/parity-c4-base-off.json',
  'fixtures/parity-r15-base-off.json',
  'fixtures/partial-fill.json',
  'fixtures/profit-stops.json',
  'fixtures/r15-gradual-rebuild.json',
  'reports/candidate-report.json',
  'reports/command-evidence.json',
  'reports/dual-root.json',
  'reports/expected-event-verification.json',
  'reports/falsification-matrix.json',
  'reports/legacy-regression.json',
  'root-a/final-state.json',
  'root-a/journal.json',
  'root-a/session-states.json',
  'root-b/final-state.json',
  'root-b/journal.json',
  'root-b/session-states.json',
]);

/**
 * Compare an observed file set with the frozen exact set, in BOTH directions.
 *
 * A missing file and an undeclared file are both failures.
 */
export function compareExactFileSet(
  expected: readonly string[],
  observed: readonly string[],
): { readonly ok: boolean; readonly failures: readonly string[] } {
  const expectedSet = new Set(expected);
  const observedSet = new Set(observed);
  const failures: string[] = [];
  for (const path of expected) {
    if (!observedSet.has(path)) failures.push(`the payload file ${path} is missing`);
  }
  for (const path of observed) {
    if (!expectedSet.has(path)) failures.push(`the payload file ${path} is not declared`);
  }
  return { ok: failures.length === 0, failures };
}

/** Validate one artifact against its closed schema and fail closed. */
function requireSchema(relativePath: string, value: unknown, schema: E2ObjectSchema): void {
  const result = validateE2Schema(schema, value);
  if (!result.valid) {
    throw new Error(
      `the artifact ${relativePath} violates its closed schema: ${result.errors.slice(0, 5).join('; ')}`,
    );
  }
}

/**
 * Write one payload file exclusively and return its entry.
 *
 * The bytes are written through one exclusive descriptor, fsynced and read back through
 * that same descriptor, so the entry and the bytes cannot disagree.
 */
function writePayloadFile(root: string, relativePath: string, value: unknown): PayloadEntry {
  const absolute = resolve(root, relativePath);
  const parent = resolve(absolute, '..');
  mkdirSync(parent, { recursive: true });
  const bytes = canonicalBytes(value);
  // The descriptor is opened for reading and writing, so the bytes can be read back
  // through the SAME descriptor that wrote them.
  const fd = openSync(absolute, 'wx+', 0o644);
  try {
    writeSync(fd, bytes, 0, bytes.length, 0);
    fsyncSync(fd);
    const stat = fstatSync(fd);
    const buffer = Buffer.alloc(Number(stat.size));
    let read = 0;
    while (read < buffer.length) {
      const count = readSync(fd, buffer, read, buffer.length - read, read);
      if (count <= 0) break;
      read += count;
    }
    const digest = createHash('sha256').update(buffer.subarray(0, read)).digest('hex');
    return {
      relativePath,
      byteLength: buffer.length,
      fileSha256: digest,
    };
  } finally {
    closeSync(fd);
  }
}

/** Publish the E2 candidate. */
function main(): void {
  const attempt = argumentOf('attempt') ?? E2_ATTEMPT;
  if (attempt !== E2_ATTEMPT) {
    say(`BLOCKED_ATTEMPT the authorized attempt is ${E2_ATTEMPT}`);
    process.exitCode = 2;
    return;
  }

  // ---- the start assertion, BEFORE any repository write ------------------------------------
  const assertion = runStartAssertion();
  for (const check of assertion.checks) {
    if (!check.ok) say(`FAIL ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }
  say(`PASS the start assertion over ${assertion.checks.length} bound checks`);

  // ---- the source guard, BEFORE the reservation and BEFORE the publication -------------------
  const sourceGuard = runProducerSourceGuard();
  if (!sourceGuard.ok) {
    say('BLOCKED_SOURCE_GUARD the producer closure declares an undeclared or forbidden dependency');
    process.exitCode = 2;
    return;
  }

  // ---- the command evidence -------------------------------------------------------------------
  const evidenceArgument = argumentOf('command-evidence');
  if (evidenceArgument === null) {
    say('BLOCKED_COMMAND_EVIDENCE the --command-evidence argument is required');
    process.exitCode = 2;
    return;
  }
  const evidencePath = resolve(E2_BACKEND_ROOT, evidenceArgument);
  const allowedEvidenceRoot = E2_ATTEMPT_WORK_ROOT;
  if (!evidencePath.startsWith(`${allowedEvidenceRoot}/`)) {
    say(`BLOCKED_COMMAND_EVIDENCE the command evidence must live under ${allowedEvidenceRoot}`);
    process.exitCode = 2;
    return;
  }
  const evidence = JSON.parse(readFileSync(evidencePath, 'utf8')) as {
    readonly schemaVersion: string;
    readonly stageId: string;
    readonly attempt: string;
    readonly status: string;
    readonly commandCount: number;
    readonly commands: readonly {
      readonly ordinal: number;
      readonly command: string;
      readonly startedAt: string;
      readonly finishedAt: string;
      readonly exitCode: number | null;
      readonly signal: string | null;
      readonly timedOut: boolean;
      readonly stdoutSha256: string;
      readonly stderrSha256: string;
      readonly sourceTreeSha256: string;
      readonly workRootIdentity: string;
    }[];
  };
  if (
    evidence.schemaVersion !== 'fams.elg-e2.command-evidence.v1' ||
    evidence.stageId !== E2_STAGE_ID ||
    evidence.attempt !== E2_ATTEMPT ||
    evidence.status !== 'COMPLETED' ||
    evidence.commandCount !== 7 ||
    evidence.commands.length !== 7
  ) {
    say('BLOCKED_COMMAND_EVIDENCE the command evidence identity is not the completed CODEX_FIX evidence');
    process.exitCode = 2;
    return;
  }
  const evidenceTrees = new Set(evidence.commands.map((row) => row.sourceTreeSha256));
  if (evidenceTrees.size !== 1) {
    say('BLOCKED_COMMAND_EVIDENCE the commands ran against more than one source tree');
    process.exitCode = 2;
    return;
  }
  for (const row of evidence.commands) {
    if (row.exitCode !== 0 || row.timedOut || row.signal !== null) {
      say(`BLOCKED_COMMAND_EVIDENCE the command ${row.ordinal} did not exit with zero`);
      process.exitCode = 2;
      return;
    }
  }
  say(`PASS the command evidence over ${evidence.commands.length} completed commands`);

  // ---- the deterministic matrix ------------------------------------------------------------------
  const unit = JSON.parse(
    readFileSync(resolve(E2_ATTEMPT_WORK_ROOT, 'matrix-unit.json'), 'utf8'),
  ) as {
    readonly failureCount: number;
    readonly coveredRows: readonly number[];
    readonly caseCount: number;
    readonly cases: readonly {
      readonly row: number;
      readonly control: string;
      readonly executed: boolean;
      readonly finding: string | null;
    }[];
  };
  const falsification = JSON.parse(
    readFileSync(resolve(E2_ATTEMPT_WORK_ROOT, 'matrix-falsification.json'), 'utf8'),
  ) as {
    readonly failureCount: number;
    readonly coveredRows: readonly number[];
    readonly caseCount: number;
    readonly cases: readonly {
      readonly row: number;
      readonly control: string;
      readonly executed: boolean;
      readonly finding: string | null;
    }[];
  };
  const coveredRows = [...new Set([...unit.coveredRows, ...falsification.coveredRows])].sort(
    (left, right) => left - right,
  );
  if (unit.failureCount !== 0 || falsification.failureCount !== 0) {
    say('FAILED the deterministic matrix; nothing was published');
    process.exitCode = 3;
    return;
  }
  if (coveredRows.length !== 34) {
    say(`FAILED the deterministic matrix covers ${coveredRows.length} rows instead of thirty four`);
    process.exitCode = 3;
    return;
  }
  // The union of the two matrices must carry, for EVERY row, at least one executed positive
  // control and at least one executed falsifying control, and every review finding must
  // carry both control types as well.
  const unionCases = [...unit.cases, ...falsification.cases];
  const unionRows = new Map<number, { positive: number; falsifying: number }>();
  const unionFindings = new Map<string, { positive: number; falsifying: number }>();
  for (const entry of unionCases) {
    const counts = unionRows.get(entry.row) ?? { positive: 0, falsifying: 0 };
    if (entry.control === 'POSITIVE') counts.positive += 1;
    else counts.falsifying += 1;
    unionRows.set(entry.row, counts);
    if (entry.finding === null) continue;
    const findingCounts = unionFindings.get(entry.finding) ?? { positive: 0, falsifying: 0 };
    if (entry.control === 'POSITIVE') findingCounts.positive += 1;
    else findingCounts.falsifying += 1;
    unionFindings.set(entry.finding, findingCounts);
  }
  const coverageFailures: string[] = [];
  for (let row = 1; row <= 34; row += 1) {
    const counts = unionRows.get(row) ?? { positive: 0, falsifying: 0 };
    if (counts.positive === 0) coverageFailures.push(`the row ${row} has no positive control`);
    if (counts.falsifying === 0) coverageFailures.push(`the row ${row} has no falsifying control`);
  }
  for (const finding of ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F11', 'F12']) {
    const counts = unionFindings.get(finding) ?? { positive: 0, falsifying: 0 };
    if (counts.positive === 0) coverageFailures.push(`the finding ${finding} has no positive control`);
    if (counts.falsifying === 0) {
      coverageFailures.push(`the finding ${finding} has no falsifying control`);
    }
  }
  const nonExecuted = unionCases.filter((entry) => entry.executed !== true);
  if (nonExecuted.length > 0) {
    coverageFailures.push(`${nonExecuted.length} matrix cases did not execute a boundary`);
  }
  if (coverageFailures.length > 0) {
    say(`FAILED the acceptance matrix coverage: ${coverageFailures.join('; ')}`);
    process.exitCode = 3;
    return;
  }
  say(
    `PASS the deterministic matrix over ${coveredRows.length} rows and ${unionFindings.size} review findings`,
  );

  // ---- the two disposable roots -------------------------------------------------------------------
  const rootA = resolve(E2_ATTEMPT_WORK_ROOT, 'root-a');
  const rootB = resolve(E2_ATTEMPT_WORK_ROOT, 'root-b');
  for (const root of [rootA, rootB]) {
    for (const name of ['journal.json', 'final-state.json', 'session-states.json', 'fixtures/fixture-manifest.json']) {
      if (!existsSync(resolve(root, name))) {
        say(`BLOCKED_ROOTS ${resolve(root, name)} is missing`);
        process.exitCode = 2;
        return;
      }
    }
  }
  const readJson = (path: string): unknown => JSON.parse(readFileSync(path, 'utf8')) as unknown;
  const dualFiles = [
    'journal.json',
    'final-state.json',
    'session-states.json',
  ];
  const fixtureIds = (
    readJson(resolve(rootA, 'fixtures/fixture-manifest.json')) as {
      readonly fixtures: readonly { readonly fixtureId: string }[];
    }
  ).fixtures.map((entry) => entry.fixtureId);
  const dualDifferences: string[] = [];
  for (const name of dualFiles) {
    const left = sha256File(resolve(rootA, name));
    const right = sha256File(resolve(rootB, name));
    if (left !== right) dualDifferences.push(name);
  }
  for (const fixtureId of fixtureIds) {
    const left = sha256File(resolve(rootA, `fixtures/${fixtureId}.json`));
    const right = sha256File(resolve(rootB, `fixtures/${fixtureId}.json`));
    if (left !== right) dualDifferences.push(`fixtures/${fixtureId}.json`);
  }
  if (dualDifferences.length > 0) {
    say(`FAILED the two disposable roots differ in ${dualDifferences.join(',')}; nothing was published`);
    process.exitCode = 3;
    return;
  }
  say(`PASS the two disposable roots produce ${dualFiles.length + fixtureIds.length} identical files`);

  // ---- the accepted R1 baseline is preserved outside the repaired fixture ----------------------
  // F11 necessarily changes the two fixtures that contain positive profit-tier fills. Every
  // other fixture must remain byte identical to the immutable R1 candidate.
  const r1JournalPath = resolve(
    E2_RUNS_STAGE_ROOT,
    'R1',
    E2_R1_PAYLOAD_TREE_SHA256,
    'root-a/journal.json',
  );
  const economicDifferences: string[] = [];
  const changedFixtureIds: string[] = [];
  if (existsSync(r1JournalPath)) {
    const r1Baseline = JSON.parse(readFileSync(r1JournalPath, 'utf8')) as {
      readonly journal: readonly { readonly fixtureId: string; readonly events: unknown[] }[];
    };
    const currentJournal = readJson(resolve(rootA, 'journal.json')) as {
      readonly journal: readonly { readonly fixtureId: string; readonly events: unknown[] }[];
    };
    for (const entry of r1Baseline.journal) {
      const observed = currentJournal.journal.find((row) => row.fixtureId === entry.fixtureId);
      if (observed === undefined) {
        economicDifferences.push(`${entry.fixtureId} is missing`);
        continue;
      }
      if (canonicalJson(observed.events) !== canonicalJson(entry.events)) {
        changedFixtureIds.push(entry.fixtureId);
      }
    }
    if (canonicalJson(changedFixtureIds.sort()) !== canonicalJson(['execution-blocks', 'profit-stops'])) {
      economicDifferences.push(
        `the changed fixture set is ${changedFixtureIds.sort().join(',')} instead of execution-blocks,profit-stops`,
      );
    }
  } else {
    economicDifferences.push('the immutable R1 journal is missing');
  }
  if (economicDifferences.length > 0) {
    say(`FAILED the Codex-fix economic delta is not limited to F11: ${economicDifferences.join(',')}`);
    process.exitCode = 3;
    return;
  }
  say('PASS only the two F11 profit-tier fixtures differ from the immutable R1 economic journals');

  // ---- the verification report of the verifier closure ---------------------------------------------
  const verificationReport = readJson(
    resolve(rootA, 'reports/expected-event-verification.json'),
  ) as { readonly status: string };
  if (verificationReport.status !== 'VERIFIED') {
    say('FAILED the expected-event verification is not VERIFIED; nothing was published');
    process.exitCode = 3;
    return;
  }
  say('PASS the expected-event verification of the verifier closure');

  // ---- the legacy regression -------------------------------------------------------------------------
  const legacyStdout = readFileSync(
    resolve(E2_ATTEMPT_WORK_ROOT, 'command-output/4.stdout'),
    'utf8',
  );
  const legacyRows = legacyStdout
    .split('\n')
    .filter((line) => line.startsWith('PASS ') || line.startsWith('FAIL '));
  const legacyFailures = legacyRows.filter((line) => line.startsWith('FAIL '));
  const legacySummary = legacyStdout
    .split('\n')
    .filter((line) => line.startsWith('matrixRows'))
    .join(' ');
  const legacyRegression = {
    schemaVersion: 'fams.elg-e2.legacy-regression.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    suite: 'elg-e1-tests.ts',
    role: 'DIAGNOSTIC_REGRESSION_ONLY',
    caseCount: legacyRows.length,
    failureCount: legacyFailures.length,
    summary: legacySummary,
    passed: legacyFailures.length === 0,
    note: 'the legacy E1 suite is a diagnostic regression only; a green result never promotes E1 or E1V and a red result blocks this publication',
  };
  if (legacyRegression.failureCount !== 0) {
    say(`FAILED the legacy E1 suite carries ${legacyRegression.failureCount} failures; nothing was published`);
    process.exitCode = 3;
    return;
  }
  say(`PASS the legacy E1 regression over ${legacyRegression.caseCount} cases`);

  // ---- the source closures ------------------------------------------------------------------------------
  // The producer closure is engine-v2 plus the PRODUCER CLI entrypoints; the verifier closure
  // is verifier-v2 plus the VERIFIER and TEST entrypoints; the publication closure is the nine
  // hash-pinned legacy publication files. The three sets are disjoint.
  const engineFiles = listFiles(
    resolve(E2_BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2'),
  );
  const verifierFiles = listFiles(
    resolve(E2_BACKEND_ROOT, 'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2'),
  );
  const publicationFiles = Object.keys(E2_PUBLICATION_HASHES).map((name) =>
    `src/research/equity-leader-grid-backtest/risk-frontier/${name}`,
  );
  const producerClosure = buildSourceManifest('producer', [
    ...engineFiles,
    ...E2_PRODUCER_ENTRYPOINTS,
  ]);
  const verifierClosure = buildSourceManifest('verifier', [
    ...verifierFiles,
    ...E2_VERIFIER_ENTRYPOINTS,
  ]);
  const publicationClosure = buildSourceManifest('publication', publicationFiles);
  const producerSet = new Set(producerClosure.files.map((file) => file.path));
  const verifierSet = new Set(verifierClosure.files.map((file) => file.path));
  const publicationSet = new Set(publicationClosure.files.map((file) => file.path));
  const overlap = [
    ...[...producerSet].filter((path) => verifierSet.has(path)),
    ...[...producerSet].filter((path) => publicationSet.has(path)),
    ...[...verifierSet].filter((path) => publicationSet.has(path)),
  ];
  if (overlap.length > 0) {
    say(`FAILED the source closures overlap in ${overlap.join(',')}`);
    process.exitCode = 3;
    return;
  }
  const repositoryRelative = (path: string): string => `backend/${path}`;
  const sourceClosures = {
    schemaVersion: 'fams.elg-e2.source-closures.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    disjoint: overlap.length === 0,
    sharedImportAllowlist: [
      'node built-ins',
      'reserveAttempt',
      'publishAttempt',
      'verifyPublishedAttempt',
      'ElgEr0AttemptAlreadyReservedError',
      'the publication result and expectation types',
      'the accepted canonical JSON and the payload file structural types',
    ],
    producer: {
      ...producerClosure,
      files: producerClosure.files.map((file) => ({
        ...file,
        path: repositoryRelative(file.path),
      })),
    },
    verifier: {
      ...verifierClosure,
      files: verifierClosure.files.map((file) => ({
        ...file,
        path: repositoryRelative(file.path),
      })),
    },
    publication: {
      ...publicationClosure,
      files: publicationClosure.files.map((file) => ({
        ...file,
        path: repositoryRelative(file.path),
      })),
    },
    note: 'the producer closure is engine-v2 plus the producer CLI entrypoints and the verifier closure is verifier-v2 plus the verifier and test entrypoints; they share no file and the test entrypoint drives the producer CLI as a child process and never imports the producer closure',
  };
  requireSchema('contract/source-closures.json', sourceClosures, E2_SOURCE_CLOSURES_SCHEMA);
  say(`PASS the disjoint source closures`);

  // ---- the payload -------------------------------------------------------------------------------------
  const fixtureManifest = readJson(resolve(rootA, 'fixtures/fixture-manifest.json'));
  const fixtureManifestSha256 = sha256File(resolve(rootA, 'fixtures/fixture-manifest.json'));
  requireSchema('fixtures/fixture-manifest.json', fixtureManifest, E2_FIXTURE_MANIFEST_SCHEMA);
  const engineContract = buildEngineContract({
    attempt: E2_ATTEMPT,
    contractSha256: E2_CONTRACT_SHA256,
    fixtureSchemaSha256: sha256File(
      resolve(
        E2_BACKEND_ROOT,
        'src/research/equity-leader-grid-backtest/risk-frontier/engine-v2/types.ts',
      ),
    ),
  });
  requireSchema('contract/engine-contract.json', engineContract, E2_ENGINE_CONTRACT_SCHEMA);
  const inputManifest = {
    schemaVersion: 'fams.elg-e2.input-manifest.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    authority: {
      frozenContractSha256: E2_CONTRACT_SHA256,
      consolidatedReviewSha256: E2_REVIEW_SHA256,
      contractGapAmendmentSha256: E2_AMENDMENT_SHA256,
      r1PromptSha256: E2_R1_PROMPT_SHA256,
      r1ActivationReceiptSha256: E2_R1_RECEIPT_SHA256,
      r1FinalReviewSha256: E2_R1_FINAL_REVIEW_SHA256,
      codexFixActivationReceiptSha256: E2_CODEX_FIX_RECEIPT_SHA256,
      preimplementationManifestSha256: E2_MANIFEST_SHA256,
      realityCheckReportSha256: E2_REALITY_REPORT_SHA256,
      packageBaselineSha256: E2_PACKAGE_BASELINE_SHA256,
    },
    diagnosticFixtures: Object.keys(E2_DIAGNOSTIC_HASHES)
      .sort()
      .map((name) => ({ path: name, sha256: E2_DIAGNOSTIC_HASHES[name]! })),
    legacyPublication: Object.keys(E2_PUBLICATION_HASHES)
      .sort()
      .map((name) => ({ path: name, sha256: E2_PUBLICATION_HASHES[name]! })),
    fixtureManifestSha256,
    commandEvidenceSha256: sha256File(evidencePath),
    implementationOwner: E2_IMPLEMENTATION_OWNER,
    nextGate: E2_NEXT_GATE,
  };
  requireSchema('contract/input-manifest.json', inputManifest, E2_INPUT_MANIFEST_SCHEMA);

  const files: PayloadFile[] = [];
  files.push({ relativePath: 'contract/engine-contract.json', value: engineContract });
  files.push({ relativePath: 'contract/input-manifest.json', value: inputManifest });
  files.push({ relativePath: 'contract/source-closures.json', value: sourceClosures });
  files.push({ relativePath: 'fixtures/fixture-manifest.json', value: fixtureManifest });
  for (const fixtureId of fixtureIds) {
    const value = readJson(resolve(rootA, `fixtures/${fixtureId}.json`));
    requireSchema(`fixtures/${fixtureId}.json`, value, E2_FIXTURE_SCHEMA);
    files.push({ relativePath: `fixtures/${fixtureId}.json`, value });
  }
  for (const root of ['root-a', 'root-b']) {
    const journal = readJson(resolve(E2_ATTEMPT_WORK_ROOT, root, 'journal.json'));
    requireSchema(`${root}/journal.json`, journal, E2_ROOT_ARTIFACT_SCHEMA);
    const payloadResult = validateE2JournalPayloads(
      (journal as { journal: readonly { events: { kind: string; payload: unknown }[] }[] }).journal.flatMap(
        (entry) => entry.events,
      ),
    );
    if (!payloadResult.valid) {
      say(`FAILED the ${root} event payloads violate their closed schemas: ${payloadResult.errors.slice(0, 3).join('; ')}`);
      process.exitCode = 3;
      return;
    }
    files.push({ relativePath: `${root}/journal.json`, value: journal });
    const finalState = readJson(resolve(E2_ATTEMPT_WORK_ROOT, root, 'final-state.json'));
    requireSchema(`${root}/final-state.json`, finalState, E2_FINAL_STATE_BUNDLE_SCHEMA);
    files.push({ relativePath: `${root}/final-state.json`, value: finalState });
    const sessionStates = readJson(resolve(E2_ATTEMPT_WORK_ROOT, root, 'session-states.json'));
    requireSchema(`${root}/session-states.json`, sessionStates, E2_SESSION_STATE_BUNDLE_SCHEMA);
    files.push({ relativePath: `${root}/session-states.json`, value: sessionStates });
  }
  requireSchema(
    'reports/expected-event-verification.json',
    verificationReport,
    E2_VERIFICATION_REPORT_SCHEMA,
  );
  files.push({
    relativePath: 'reports/expected-event-verification.json',
    value: verificationReport,
  });
  const falsificationMatrix = {
    schemaVersion: 'fams.elg-e2.falsification-matrix.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    coveredRows,
    unitCaseCount: unit.caseCount,
    falsificationCaseCount: falsification.caseCount,
    caseCount: unit.caseCount + falsification.caseCount,
    failureCount: unit.failureCount + falsification.failureCount,
    unit,
    falsification,
  };
  requireSchema('reports/falsification-matrix.json', falsificationMatrix, E2_FALSIFICATION_MATRIX_SCHEMA);
  files.push({ relativePath: 'reports/falsification-matrix.json', value: falsificationMatrix });
  const dualRootReport = {
    schemaVersion: 'fams.elg-e2.dual-root.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    rootA,
    rootB,
    comparedFiles: [...dualFiles, ...fixtureIds.map((id) => `fixtures/${id}.json`)],
    identical: true,
    differingFiles: [],
    note: 'the two roots are two independent absolute directories and they carry byte identical payload files',
  };
  requireSchema('reports/dual-root.json', dualRootReport, E2_DUAL_ROOT_REPORT_SCHEMA);
  files.push({ relativePath: 'reports/dual-root.json', value: dualRootReport });
  requireSchema('reports/legacy-regression.json', legacyRegression, E2_LEGACY_REGRESSION_SCHEMA);
  files.push({ relativePath: 'reports/legacy-regression.json', value: legacyRegression });
  const commandEvidence = readJson(evidencePath);
  requireSchema('reports/command-evidence.json', commandEvidence, E2_COMMAND_EVIDENCE_SCHEMA);
  files.push({ relativePath: 'reports/command-evidence.json', value: commandEvidence });

  // ---- the candidate report ------------------------------------------------------------------------------
  // The implementation delta is the exact set whose digest differs from the immutable R1
  // source closure. C0 and R1 remain read-only historical evidence.
  const baselinePayloadRoot = resolve(
    E2_RUNS_STAGE_ROOT,
    'R1',
    E2_R1_PAYLOAD_TREE_SHA256,
  );
  const baselineSourceClosuresPath = resolve(baselinePayloadRoot, 'contract/source-closures.json');
  const baselineRows = new Map<string, string>();
  if (existsSync(baselineSourceClosuresPath)) {
    const baselineClosures = JSON.parse(readFileSync(baselineSourceClosuresPath, 'utf8')) as {
      producer: { files: readonly { path: string; sha256: string }[] };
      verifier: { files: readonly { path: string; sha256: string }[] };
      publication: { files: readonly { path: string; sha256: string }[] };
    };
    for (const closure of [baselineClosures.producer, baselineClosures.verifier, baselineClosures.publication]) {
      for (const file of closure.files) baselineRows.set(file.path, file.sha256);
    }
  }
  const currentRows = new Map<string, string>();
  for (const closure of [producerClosure, verifierClosure, publicationClosure]) {
    for (const file of closure.files) {
      currentRows.set(repositoryRelative(file.path), file.sha256);
    }
  }
  currentRows.set('backend/tsconfig.elg-e2.json', sha256File(resolve(E2_BACKEND_ROOT, 'tsconfig.elg-e2.json')));
  const changedFiles = [...currentRows.entries()]
    .filter(([path, digest]) => baselineRows.get(path) !== digest)
    .map(([path]) => path)
    .sort();
  const boundAuthorityFiles = [
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/70_ELG_E2_EVENT_SOURCED_ENGINE_FROZEN_CONTRACT.md',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/71_ELG_E2_PREIMPLEMENTATION_MANIFEST.json',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/81_ELG_E2_C0_CODEX_REVIEW.md',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/82_ELG_E2_R1_CONTRACT_GAP_AMENDMENT.md',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/83_ELG_E2_R1_CLAUDECODE_PROMPT.md',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/84_ELG_E2_R1_ACTIVATION_RECEIPT.md',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/85_ELG_E2_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md',
    'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/86_ELG_E2_CODEX_FIX_ACTIVATION_RECEIPT.md',
  ].sort();

  const rootArtifact = readJson(resolve(rootA, 'journal.json')) as {
    readonly counts: Readonly<Record<string, number>>;
  };
  const finalStateBundle = readJson(resolve(rootA, 'final-state.json')) as {
    readonly fixtures: readonly {
      readonly fixtureId: string;
      readonly finalState: {
        readonly availableCashFen: number;
        readonly reservedCashFen: number;
        readonly pendingCashCreditFen: number;
        readonly receivablesFen: number;
        readonly liabilitiesFen: number;
        readonly unassignedRealizedPnlFen: number;
        readonly cumulativeCostFen: number;
        readonly lots: readonly unknown[];
        readonly chains: readonly unknown[];
        readonly receivables: readonly unknown[];
        readonly liabilities: readonly unknown[];
        readonly orders: readonly unknown[];
        readonly attempts: readonly unknown[];
        readonly fills: readonly unknown[];
        readonly reservations: readonly unknown[];
        readonly appliedActions: readonly unknown[];
        readonly positionPolicies: readonly unknown[];
        readonly riskStates: readonly unknown[];
        readonly sessionCloses: readonly unknown[];
      };
    }[];
  };
  const stateTotals = {
    availableCashFen: 0,
    reservedCashFen: 0,
    pendingCashCreditFen: 0,
    receivablesFen: 0,
    liabilitiesFen: 0,
    unassignedRealizedPnlFen: 0,
    cumulativeCostFen: 0,
    lotCount: 0,
    chainCount: 0,
    receivableRowCount: 0,
    liabilityRowCount: 0,
    orderRowCount: 0,
    attemptRowCount: 0,
    fillRowCount: 0,
    reservationRowCount: 0,
    appliedActionRowCount: 0,
    positionPolicyRowCount: 0,
    riskStateRowCount: 0,
    sessionCloseRowCount: 0,
  };
  for (const entry of finalStateBundle.fixtures) {
    const state = entry.finalState;
    stateTotals.availableCashFen += state.availableCashFen;
    stateTotals.reservedCashFen += state.reservedCashFen;
    stateTotals.pendingCashCreditFen += state.pendingCashCreditFen;
    stateTotals.receivablesFen += state.receivablesFen;
    stateTotals.liabilitiesFen += state.liabilitiesFen;
    stateTotals.unassignedRealizedPnlFen += state.unassignedRealizedPnlFen;
    stateTotals.cumulativeCostFen += state.cumulativeCostFen;
    stateTotals.lotCount += state.lots.length;
    stateTotals.chainCount += state.chains.length;
    stateTotals.receivableRowCount += state.receivables.length;
    stateTotals.liabilityRowCount += state.liabilities.length;
    stateTotals.orderRowCount += state.orders.length;
    stateTotals.attemptRowCount += state.attempts.length;
    stateTotals.fillRowCount += state.fills.length;
    stateTotals.reservationRowCount += state.reservations.length;
    stateTotals.appliedActionRowCount += state.appliedActions.length;
    stateTotals.positionPolicyRowCount += state.positionPolicies.length;
    stateTotals.riskStateRowCount += state.riskStates.length;
    stateTotals.sessionCloseRowCount += state.sessionCloses.length;
  }

  const candidateReportCounts: Record<string, number> = {
    ...rootArtifact.counts,
    ...stateTotals,
    fixtureCount: fixtureIds.length,
    matrixCaseCount: unit.caseCount + falsification.caseCount,
    matrixRowCount: coveredRows.length,
    producerSourceFileCount: producerClosure.files.length,
    verifierSourceFileCount: verifierClosure.files.length,
    publicationSourceFileCount: publicationClosure.files.length,
    // The payload file count is NEVER predicted: it is derived from the FINAL payload list
    // after this very report has been appended to it.
    payloadFileCount: 0,
  };
  const candidateReport = {
    schemaVersion: 'fams.elg-e2.candidate-report.v1',
    stageId: E2_STAGE_ID,
    attempt: E2_ATTEMPT,
    status: 'CODEX_FIX_CANDIDATE',
    changedFiles,
    boundAuthorityFiles,
    commands: evidence.commands.map((row) => ({
      ordinal: row.ordinal,
      command: row.command,
      startedAt: row.startedAt,
      finishedAt: row.finishedAt,
      exitCode: row.exitCode,
      signal: row.signal,
      timedOut: row.timedOut,
      stdoutSha256: row.stdoutSha256,
      stderrSha256: row.stderrSha256,
      sourceTreeSha256: row.sourceTreeSha256,
      workRootIdentity: row.workRootIdentity,
    })),
    counts: candidateReportCounts,
    hashes: {
      contractSha256: E2_CONTRACT_SHA256,
      reviewSha256: E2_REVIEW_SHA256,
      amendmentSha256: E2_AMENDMENT_SHA256,
      r1PromptSha256: E2_R1_PROMPT_SHA256,
      r1ActivationReceiptSha256: E2_R1_RECEIPT_SHA256,
      r1FinalReviewSha256: E2_R1_FINAL_REVIEW_SHA256,
      codexFixActivationReceiptSha256: E2_CODEX_FIX_RECEIPT_SHA256,
      manifestSha256: E2_MANIFEST_SHA256,
      realityCheckReportSha256: E2_REALITY_REPORT_SHA256,
      packageBaselineSha256: E2_PACKAGE_BASELINE_SHA256,
      fixtureManifestSha256,
      producerSourceTreeSha256: producerClosure.treeSha256,
      verifierSourceTreeSha256: verifierClosure.treeSha256,
      publicationSourceTreeSha256: publicationClosure.treeSha256,
      commandEvidenceSha256: sha256File(evidencePath),
      c0PayloadTreeHash: E2_C0_PAYLOAD_TREE_SHA256,
      c0Sha256SumsSha256: E2_C0_SUMS_SHA256,
      c0CandidateSealSha256: E2_C0_SEAL_SHA256,
      c0ReservationSha256: E2_C0_RESERVATION_SHA256,
      r1PayloadTreeHash: E2_R1_PAYLOAD_TREE_SHA256,
      r1Sha256SumsSha256: E2_R1_SUMS_SHA256,
      r1CandidateSealSha256: E2_R1_SEAL_SHA256,
      r1ReservationSha256: E2_R1_RESERVATION_SHA256,
      journalSha256: sha256File(resolve(rootA, 'journal.json')),
      finalStateSha256: sha256File(resolve(rootA, 'final-state.json')),
      sessionStatesSha256: sha256File(resolve(rootA, 'session-states.json')),
      rootBJournalSha256: sha256File(resolve(rootB, 'journal.json')),
      rootBFinalStateSha256: sha256File(resolve(rootB, 'final-state.json')),
      rootBSessionStatesSha256: sha256File(resolve(rootB, 'session-states.json')),
    },
    failedCheckIds: [],
    limitations: engineContract.limitations,
    forbiddenActionCounters: forbiddenActionCounters(),
    nextGate: E2_NEXT_GATE,
  };
  files.push({ relativePath: 'reports/candidate-report.json', value: candidateReport });
  files.sort((left, right) => (left.relativePath < right.relativePath ? -1 : 1));
  // The count is read back from the FINAL payload list and the report is validated afterwards,
  // so the report can never claim a file count that the sealed payload does not carry.
  candidateReportCounts['payloadFileCount'] = files.length;
  requireSchema('reports/candidate-report.json', candidateReport, E2_CANDIDATE_REPORT_SCHEMA);
  say(`PASS the candidate report carries the derived payload file count ${files.length}`);

  // ---- the EXACT payload file set ----------------------------------------------------------------------
  const setComparison = compareExactFileSet(
    E2_PAYLOAD_FILE_SET,
    files.map((file) => file.relativePath),
  );
  if (!setComparison.ok) {
    say(`FAILED the payload file set is not the exact contract set: ${setComparison.failures.join('; ')}`);
    process.exitCode = 3;
    return;
  }
  say(`PASS the exact payload file set over ${files.length} files`);

  // ---- the disposable publication root -------------------------------------------------------------------
  const buildRoot = resolve(E2_ATTEMPT_WORK_ROOT, 'publish-root');
  if (existsSync(buildRoot)) {
    say(`BLOCKED_BUILD_ROOT ${buildRoot} already exists; the build root is never reused`);
    process.exitCode = 4;
    return;
  }
  mkdirSync(buildRoot, { recursive: true });
  const entries: PayloadEntry[] = [];
  for (const file of files) {
    entries.push(writePayloadFile(buildRoot, file.relativePath, file.value));
  }
  entries.sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  const payloadTreeIdentity = sha256Bytes(
    Buffer.concat(entries.map((entry) => canonicalBytes(entry))),
  );
  say(`payloadTreeIdentity ${payloadTreeIdentity}`);

  // ---- the hardlink probe -------------------------------------------------------------------------------
  const probe = probeHardlinkSupport(buildRoot);

  // ---- the exclusive reservation --------------------------------------------------------------------------
  const attemptRoot = resolve(E2_RUNS_STAGE_ROOT, attempt);
  if (existsSync(attemptRoot)) {
    say(`BLOCKED_ATTEMPT_ALREADY_RESERVED ${attemptRoot} already exists`);
    say('an existing attempt is never completed, renamed, deleted or reused; the attempt is left exactly where it is');
    process.exitCode = 4;
    return;
  }
  let reservation;
  try {
    reservation = reserveAttempt({
      runsRoot: E2_RUNS_CONTAINER,
      stageId: E2_STAGE_ID,
      attempt,
      implementationOwner: E2_IMPLEMENTATION_OWNER,
      reservedAt: new Date().toISOString(),
    });
  } catch (error) {
    if (error instanceof ElgEr0AttemptAlreadyReservedError) {
      say(`BLOCKED_ATTEMPT_ALREADY_RESERVED ${error.attemptRoot}`);
      say('a different content hash never publishes a second attempt; the existing attempt is left exactly where it is');
      process.exitCode = 4;
      return;
    }
    throw error;
  }
  say(`reserved ${attemptRoot}`);

  // ---- the publication -------------------------------------------------------------------------------------
  const boundInputHashes: Record<string, string> = {
    'frozen-contract.md': E2_CONTRACT_SHA256,
    'c0-review.md': E2_REVIEW_SHA256,
    'contract-gap-amendment.md': E2_AMENDMENT_SHA256,
    'r1-prompt.md': E2_R1_PROMPT_SHA256,
    'r1-activation-receipt.md': E2_R1_RECEIPT_SHA256,
    'r1-final-review.md': E2_R1_FINAL_REVIEW_SHA256,
    'codex-fix-activation-receipt.md': E2_CODEX_FIX_RECEIPT_SHA256,
    'preimplementation-manifest.json': E2_MANIFEST_SHA256,
    'reality-check-report.md': E2_REALITY_REPORT_SHA256,
    'package-baseline.json': E2_PACKAGE_BASELINE_SHA256,
    'fixture-manifest.json': fixtureManifestSha256,
    'command-evidence.json': sha256File(evidencePath),
  };
  for (const name of Object.keys(E2_DIAGNOSTIC_HASHES).sort()) {
    boundInputHashes[`diagnostic/${name}`] = E2_DIAGNOSTIC_HASHES[name]!;
  }
  for (const name of Object.keys(E2_PUBLICATION_HASHES).sort()) {
    boundInputHashes[`publication/${name}`] = E2_PUBLICATION_HASHES[name]!;
  }

  let published;
  try {
    published = publishAttempt({
      runsRoot: E2_RUNS_CONTAINER,
      stageId: E2_STAGE_ID,
      attempt,
      implementationOwner: E2_IMPLEMENTATION_OWNER,
      workRootBuild: { root: buildRoot, entries, identities: [] },
      payloadFiles: files.map((file) => ({ relativePath: file.relativePath, value: file.value })),
      boundInputHashes,
      packageBaselineSha256: E2_PACKAGE_BASELINE_SHA256,
      nonce: payloadTreeIdentity.slice(0, 16),
      reservedAt: reservation.reservation.reservedAt,
      hardlinkProbe: probe,
    });
  } catch (error) {
    if (error instanceof ElgEr0FilesystemDurabilityError) {
      say(`BLOCKED_FILESYSTEM_DURABILITY ${error.operation} ${error.path} :: ${error.detail}`);
      say(`reservation ${attemptRoot} is kept; the attempt is never reused`);
      process.exitCode = 5;
      return;
    }
    throw error;
  }
  say(`status ${published.status}`);
  say(`publishedPath ${published.publishedPath ?? 'none'}`);
  say(`payloadTreeHash ${published.payloadTreeHash}`);
  say(`sha256SumsSha256 ${published.sha256SumsSha256}`);
  say(`sealSha256 ${published.sealSha256}`);
  say(`payloadFileCount ${published.entries.length}`);

  if (published.status !== 'PUBLISHED') {
    say('BLOCKED_FILESYSTEM_DURABILITY the payload could not be sealed; the partial evidence is kept and the attempt is never reused');
    process.exitCode = 5;
    return;
  }

  // ---- the verification of the published attempt ----------------------------------------------------------------
  const report = verifyPublishedAttempt({
    stageRoot: E2_RUNS_STAGE_ROOT,
    expectation: {
      stageId: E2_STAGE_ID,
      attempt,
      implementationOwner: E2_IMPLEMENTATION_OWNER,
      boundInputHashes,
      packageBaselineSha256: E2_PACKAGE_BASELINE_SHA256,
      enforceSingleLink: probe.linkSupported && probe.linkCountReliable,
      hardlinkLimitation: probe.detail,
    },
  });
  for (const check of report.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.detail}`);
  }
  say(`publishedStatus ${report.status}`);
  if (!report.ok) {
    say(`FAILED the post-publication verification with ${report.failedCheckIds.join(',')}`);
    say('the attempt stays reserved and unsealed: it is terminal evidence and it is never reused');
    process.exitCode = 3;
    return;
  }
  say(`publishedOk ${report.ok}`);
  say(`nextGate ${E2_NEXT_GATE}`);
}

/** The hardlink probe of the disposable build root. */
function probeHardlinkSupport(probeDirectory: string): {
  readonly linkSupported: boolean;
  readonly linkCountReliable: boolean;
  readonly detail: string;
} {
  const source = resolve(probeDirectory, `.elg-e2-hardlink-probe-${process.pid}`);
  const target = resolve(probeDirectory, `.elg-e2-hardlink-probe-target-${process.pid}`);
  try {
    writeFileSync(source, 'probe', 'utf8');
    try {
      linkSync(source, target);
    } catch (error) {
      return {
        linkSupported: false,
        linkCountReliable: false,
        detail: `link() is not supported on this mount: ${(error as Error).message}`,
      };
    }
    const sourceStat = lstatSync(source, { bigint: true });
    const targetStat = lstatSync(target, { bigint: true });
    const linkCountReliable = sourceStat.nlink === 2n && targetStat.nlink === 2n;
    return {
      linkSupported: true,
      linkCountReliable,
      detail: linkCountReliable
        ? 'this mount supports link() and reports a reliable link count'
        : `this mount supports link() but reports an unreliable link count (source nlink=${sourceStat.nlink}, target nlink=${targetStat.nlink})`,
    };
  } catch (error) {
    return {
      linkSupported: false,
      linkCountReliable: false,
      detail: `the hardlink probe could not run on this mount: ${(error as Error).message}`,
    };
  } finally {
    try {
      unlinkSync(target);
    } catch {
      /* the probe artefact is best-effort */
    }
    try {
      unlinkSync(source);
    } catch {
      /* the probe artefact is best-effort */
    }
  }
}

main();
