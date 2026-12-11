/**
 * ELG-E3 — the packaging command.
 *
 * The command assembles the exact 31-file payload of contract 92 §12, validates every
 * artifact against its closed schema, proves that the two disposable roots carry byte
 * identical economic bytes and publishes the payload ONCE through the accepted legacy
 * publication primitive.
 *
 * The attempt is created with an EXCLUSIVE reservation: an existing attempt is never
 * resumed, renamed, deleted or reused.
 *
 * Usage: `elg-e3-package.ts --attempt=CODEX_FIX --command-evidence=<path>`
 */

import {
  closeSync,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  linkSync,
  mkdirSync,
  openSync,
  readFileSync,
  readdirSync,
  readSync,
  rmSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';

import {
  ElgEr0AttemptAlreadyReservedError,
  ElgEr0FilesystemDurabilityError,
  publishAttempt,
  reserveAttempt,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/publication/index.js';
import {
  e3CanonicalBytes,
  e3CanonicalDigest,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import { E3_SCHEMA_IDS, E3_STAGE_ID } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.js';
import {
  E3_CANDIDATE_REPORT_SCHEMA,
  E3_COMMAND_EVIDENCE_SCHEMA,
  E3_DUAL_ROOT_REPORT_SCHEMA,
  E3_ENGINE_CONTRACT_SCHEMA,
  E3_FALSIFICATION_MATRIX_SCHEMA,
  E3_FINAL_STATE_BUNDLE_SCHEMA,
  E3_FIXTURE_MANIFEST_SCHEMA,
  E3_INPUT_MANIFEST_SCHEMA,
  E3_LEGACY_REGRESSION_SCHEMA,
  E3_ROOT_ARTIFACT_SCHEMA,
  E3_SESSION_STATE_BUNDLE_SCHEMA,
  E3_SOURCE_CLOSURES_SCHEMA,
  E3_VERIFICATION_REPORT_SCHEMA,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/schemas.js';
import {
  e3ValidateClosed,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/projector.js';
import {
  e3BuildResolutionMatrix,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/engine-v3/resolution.js';
import {
  E3_ATTEMPT,
  E3_ATTEMPT_WORK_ROOT,
  E3_AUTHORITY,
  E3_DIAGNOSTIC_HASHES,
  E3_IMPLEMENTATION_OWNER,
  E3_NEXT_GATE,
  E3_PUBLICATION_HASHES,
  E3_READ_ONLY_IDENTITIES,
  E3_REJECTED_C0_ATTEMPT,
  E3_REPOSITORY_ROOT,
  E3_RUNS_CONTAINER,
  E3_RUNS_STAGE_ROOT,
  e3BuildSourceManifest,
  e3ForbiddenActionCounters,
  e3Limitations,
  e3Permissions,
  e3ProducerClosureFiles,
  e3PublicationClosureFiles,
  e3RunStartAssertion,
  e3Sha256Bytes,
  e3Sha256File,
  e3SharedClosureFiles,
  e3VerifierClosureFiles,
  say,
} from './elg-e3-common.js';

/** One payload file of the candidate. */
interface PayloadFile {
  readonly relativePath: string;
  readonly value: unknown;
}

/** One payload entry of the build root. */
interface PayloadEntry {
  readonly relativePath: string;
  readonly byteLength: number;
  readonly fileSha256: string;
}

/** The exact 31-file payload set of contract 92 §12. */
const E3_PAYLOAD_FILE_SET: readonly string[] = Object.freeze([
  'contract/engine-contract.json',
  'contract/input-manifest.json',
  'contract/source-closures.json',
  'contract/resolution-matrix.json',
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
  'fixtures/positive-proposal-allocation-failure.json',
  'fixtures/profit-stops.json',
  'fixtures/r15-gradual-rebuild.json',
  'root-a/final-state.json',
  'root-a/journal.json',
  'root-a/session-states.json',
  'root-b/final-state.json',
  'root-b/journal.json',
  'root-b/session-states.json',
  'reports/candidate-report.json',
  'reports/command-evidence.json',
  'reports/dual-root.json',
  'reports/expected-event-verification.json',
  'reports/falsification-matrix.json',
  'reports/legacy-regression.json',
  'reports/resolution-matrix-coverage.json',
]);

/** The argument of one named command-line flag. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** Write one payload file into the disposable build root and return its entry. */
function writePayloadFile(root: string, relativePath: string, value: unknown): PayloadEntry {
  const absolute = resolve(root, relativePath);
  mkdirSync(resolve(absolute, '..'), { recursive: true });
  const bytes = e3CanonicalBytes(value);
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
    closeSync(fd);
    return {
      relativePath,
      byteLength: buffer.length,
      fileSha256: createHash('sha256').update(buffer.subarray(0, read)).digest('hex'),
    };
  } finally {
    try {
      closeSync(fd);
    } catch {
      /* the descriptor is already closed */
    }
  }
}

/** The hardlink support probe of the publication primitive. */
function probeHardlinkSupport(probeDirectory: string): {
  readonly linkSupported: boolean;
  readonly linkCountReliable: boolean;
  readonly detail: string;
} {
  const source = resolve(probeDirectory, `.elg-e3-hardlink-probe-${process.pid}`);
  const target = resolve(probeDirectory, `.elg-e3-hardlink-probe-target-${process.pid}`);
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
      detail: `the hardlink probe failed: ${(error as Error).message}`,
    };
  }
}

/** Compare an observed file set with the frozen set, in BOTH directions. */
function compareExactSet(
  expected: readonly string[],
  observed: readonly string[],
): { readonly ok: boolean; readonly failures: readonly string[] } {
  const failures: string[] = [];
  const observedSet = new Set(observed);
  const expectedSet = new Set(expected);
  for (const path of expected) {
    if (!observedSet.has(path)) failures.push(`the payload file ${path} is missing`);
  }
  for (const path of observed) {
    if (!expectedSet.has(path)) failures.push(`the payload file ${path} is not declared`);
  }
  return { ok: failures.length === 0, failures };
}

/** Require one artifact to validate against its closed schema. */
function requireSchema(
  relativePath: string,
  value: unknown,
  schema: Parameters<typeof e3ValidateClosed>[0],
): void {
  const result = e3ValidateClosed(schema, value);
  if (!result.valid) {
    throw new Error(
      `the artifact ${relativePath} violates its closed schema: ${result.errors.slice(0, 5).join('; ')}`,
    );
  }
}

/** Build and publish the candidate. */
function main(): void {
  const attempt = argumentOf('attempt') ?? E3_ATTEMPT;
  if (attempt !== E3_ATTEMPT) {
    say(`BLOCKED_ATTEMPT the authorized attempt is ${E3_ATTEMPT}`);
    process.exitCode = 2;
    return;
  }
  const assertion = e3RunStartAssertion();
  for (const check of assertion.checks) {
    if (!check.ok) say(`FAIL ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  if (!assertion.ok) {
    say(`BLOCKED_INPUT_DRIFT ${assertion.drifted.join(',')}`);
    process.exitCode = 2;
    return;
  }
  say(`PASS the start assertion over ${assertion.checks.length} bound checks`);

  // ---- the command evidence -------------------------------------------------------------------
  const evidenceArgument = argumentOf('command-evidence');
  if (evidenceArgument === null) {
    say('BLOCKED_COMMAND_EVIDENCE the --command-evidence argument is required');
    process.exitCode = 2;
    return;
  }
  const declaredEvidence = resolve(evidenceArgument);
  if (!declaredEvidence.startsWith(`${E3_ATTEMPT_WORK_ROOT}/`)) {
    say(`BLOCKED_COMMAND_EVIDENCE the command evidence must live under ${E3_ATTEMPT_WORK_ROOT}`);
    process.exitCode = 2;
    return;
  }
  const evidencePath = resolve(E3_ATTEMPT_WORK_ROOT, 'command-evidence.json');
  if (!existsSync(evidencePath)) {
    say(`BLOCKED_COMMAND_EVIDENCE ${evidencePath} is missing`);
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
    evidence.schemaVersion !== E3_SCHEMA_IDS.commandEvidence ||
    evidence.stageId !== E3_STAGE_ID ||
    evidence.attempt !== E3_ATTEMPT ||
    evidence.status !== 'COMPLETED' ||
    evidence.commandCount !== 7
  ) {
    say('BLOCKED_COMMAND_EVIDENCE the command evidence is not the completed seven-command evidence');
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
  requireSchema('reports/command-evidence.json', evidence, E3_COMMAND_EVIDENCE_SCHEMA);
  say(`PASS the command evidence over ${evidence.commands.length} completed commands`);

  // ---- the two disposable roots ------------------------------------------------------------------
  const rootA = resolve(E3_ATTEMPT_WORK_ROOT, 'root-a');
  const rootB = resolve(E3_ATTEMPT_WORK_ROOT, 'root-b');
  const rootFiles = ['journal.json', 'final-state.json', 'session-states.json'];
  const dualDifferences: string[] = [];
  for (const name of rootFiles) {
    const left = resolve(rootA, name);
    const right = resolve(rootB, name);
    if (!existsSync(left) || !existsSync(right)) {
      dualDifferences.push(name);
      continue;
    }
    if (e3Sha256File(left) !== e3Sha256File(right)) dualDifferences.push(name);
  }
  const fixtureDirectory = resolve(rootA, 'fixtures');
  const fixtureFiles = readdirSync(fixtureDirectory)
    .filter((name) => name !== 'fixture-manifest.json')
    .sort();
  for (const name of fixtureFiles) {
    const left = resolve(rootA, 'fixtures', name);
    const right = resolve(rootB, 'fixtures', name);
    if (!existsSync(right)) {
      dualDifferences.push(`fixtures/${name}`);
      continue;
    }
    if (e3Sha256File(left) !== e3Sha256File(right)) dualDifferences.push(`fixtures/${name}`);
  }
  if (dualDifferences.length > 0) {
    say(`FAILED the two disposable roots differ in ${dualDifferences.join(',')}; nothing was published`);
    process.exitCode = 3;
    return;
  }
  say(`PASS the two disposable roots carry byte identical economic bytes`);

  // ---- the acceptance matrix ---------------------------------------------------------------------
  const falsificationPath = resolve(E3_ATTEMPT_WORK_ROOT, 'falsification-matrix.json');
  const coveragePath = resolve(E3_ATTEMPT_WORK_ROOT, 'resolution-matrix-coverage.json');
  const legacyPath = resolve(E3_ATTEMPT_WORK_ROOT, 'legacy-regression.json');
  const verificationPath = resolve(E3_ATTEMPT_WORK_ROOT, 'expected-event-verification.json');
  for (const path of [falsificationPath, coveragePath, legacyPath, verificationPath]) {
    if (!existsSync(path)) {
      say(`BLOCKED_EVIDENCE ${path} is missing`);
      process.exitCode = 3;
      return;
    }
  }
  const falsification = JSON.parse(readFileSync(falsificationPath, 'utf8')) as {
    readonly failureCount: number;
    readonly nonExecutedCount: number;
    readonly coveredRows: readonly number[];
    readonly cases: readonly {
      readonly row: number;
      readonly control: string;
      readonly passed: boolean;
      readonly executed: boolean;
    }[];
  };
  const coverageFailures: string[] = [];
  const unionRows = new Map<number, { positive: number; falsifying: number }>();
  for (const entry of falsification.cases) {
    const counts = unionRows.get(entry.row) ?? { positive: 0, falsifying: 0 };
    if (entry.control === 'POSITIVE') counts.positive += 1;
    else counts.falsifying += 1;
    unionRows.set(entry.row, counts);
  }
  for (let row = 1; row <= 42; row += 1) {
    const counts = unionRows.get(row) ?? { positive: 0, falsifying: 0 };
    if (counts.positive === 0) coverageFailures.push(`the row ${row} has no positive control`);
    if (counts.falsifying === 0) coverageFailures.push(`the row ${row} has no falsifying control`);
  }
  if (falsification.failureCount !== 0) coverageFailures.push('the acceptance matrix carries failures');
  if (falsification.nonExecutedCount !== 0) {
    coverageFailures.push('the acceptance matrix carries a case that did not execute');
  }
  if (coverageFailures.length > 0) {
    say(`FAILED the acceptance matrix coverage: ${coverageFailures.join('; ')}`);
    process.exitCode = 3;
    return;
  }
  say(`PASS the acceptance matrix over ${falsification.coveredRows.length} rows`);

  // ---- the resolution matrix -----------------------------------------------------------------------
  const matrixRows = e3BuildResolutionMatrix();
  const resolutionMatrix = {
    schemaVersion: E3_SCHEMA_IDS.resolutionMatrix,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    caseCount: matrixRows.length,
    cases: matrixRows,
  };
  const resolutionMatrixSha256 = e3CanonicalDigest(resolutionMatrix);
  const resolutionMatrixPath = resolve(E3_ATTEMPT_WORK_ROOT, 'resolution-matrix.json');
  if (!existsSync(resolutionMatrixPath)) {
    say('BLOCKED_EVIDENCE the resolution matrix is missing');
    process.exitCode = 3;
    return;
  }
  const sealedResolutionMatrix = JSON.parse(
    readFileSync(resolutionMatrixPath, 'utf8'),
  ) as unknown;
  if (e3CanonicalDigest(sealedResolutionMatrix) !== resolutionMatrixSha256) {
    say('FAILED the sealed resolution matrix differs from the generated matrix');
    process.exitCode = 3;
    return;
  }
  const coverage = JSON.parse(readFileSync(coveragePath, 'utf8')) as {
    readonly passed: boolean;
    readonly caseCount: number;
  };
  if (!coverage.passed || coverage.caseCount !== matrixRows.length) {
    say('FAILED the resolution matrix coverage; nothing was published');
    process.exitCode = 3;
    return;
  }
  say(`PASS the resolution matrix over ${matrixRows.length} cases`);

  // ---- the payload ----------------------------------------------------------------------------------
  const files: PayloadFile[] = [];
  const fixtureManifest = JSON.parse(
    readFileSync(resolve(rootA, 'fixtures/fixture-manifest.json'), 'utf8'),
  ) as unknown;
  requireSchema('fixtures/fixture-manifest.json', fixtureManifest, E3_FIXTURE_MANIFEST_SCHEMA);
  files.push({ relativePath: 'fixtures/fixture-manifest.json', value: fixtureManifest });
  for (const name of fixtureFiles) {
    files.push({
      relativePath: `fixtures/${name}`,
      value: JSON.parse(readFileSync(resolve(rootA, 'fixtures', name), 'utf8')) as unknown,
    });
  }
  for (const root of ['root-a', 'root-b']) {
    const journal = JSON.parse(readFileSync(resolve(rootA, 'journal.json'), 'utf8')) as unknown;
    requireSchema(`${root}/journal.json`, journal, E3_ROOT_ARTIFACT_SCHEMA);
    files.push({ relativePath: `${root}/journal.json`, value: journal });
    const finalState = JSON.parse(
      readFileSync(resolve(rootA, 'final-state.json'), 'utf8'),
    ) as unknown;
    requireSchema(`${root}/final-state.json`, finalState, E3_FINAL_STATE_BUNDLE_SCHEMA);
    files.push({ relativePath: `${root}/final-state.json`, value: finalState });
    const sessionStates = JSON.parse(
      readFileSync(resolve(rootA, 'session-states.json'), 'utf8'),
    ) as unknown;
    requireSchema(`${root}/session-states.json`, sessionStates, E3_SESSION_STATE_BUNDLE_SCHEMA);
    files.push({ relativePath: `${root}/session-states.json`, value: sessionStates });
  }
  const verificationReport = JSON.parse(readFileSync(verificationPath, 'utf8')) as {
    readonly status: string;
  };
  if (verificationReport.status !== 'VERIFIED') {
    say('FAILED the expected-event verification is not VERIFIED; nothing was published');
    process.exitCode = 3;
    return;
  }
  requireSchema(
    'reports/expected-event-verification.json',
    verificationReport,
    E3_VERIFICATION_REPORT_SCHEMA,
  );
  files.push({ relativePath: 'reports/expected-event-verification.json', value: verificationReport });
  requireSchema('reports/falsification-matrix.json', falsification, E3_FALSIFICATION_MATRIX_SCHEMA);
  files.push({ relativePath: 'reports/falsification-matrix.json', value: falsification });
  files.push({ relativePath: 'reports/resolution-matrix-coverage.json', value: coverage });
  const dualRoot = {
    schemaVersion: E3_SCHEMA_IDS.dualRoot,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    rootA: 'work/ELG-E3/CODEX_FIX/root-a',
    rootB: 'work/ELG-E3/CODEX_FIX/root-b',
    comparedFiles: [...rootFiles, ...fixtureFiles.map((name) => `fixtures/${name}`)],
    identical: true,
    differingFiles: [],
    note: 'the two roots are two independent absolute directories and they carry byte identical payload files',
  };
  requireSchema('reports/dual-root.json', dualRoot, E3_DUAL_ROOT_REPORT_SCHEMA);
  files.push({ relativePath: 'reports/dual-root.json', value: dualRoot });
  const legacyRegression = JSON.parse(readFileSync(legacyPath, 'utf8')) as unknown;
  requireSchema('reports/legacy-regression.json', legacyRegression, E3_LEGACY_REGRESSION_SCHEMA);
  files.push({ relativePath: 'reports/legacy-regression.json', value: legacyRegression });
  files.push({ relativePath: 'reports/command-evidence.json', value: evidence });

  // ---- the source closures ----------------------------------------------------------------------------
  const sharedClosure = e3BuildSourceManifest('shared', e3SharedClosureFiles());
  const producerClosure = e3BuildSourceManifest('producer', e3ProducerClosureFiles());
  const verifierClosure = e3BuildSourceManifest('verifier', e3VerifierClosureFiles());
  const publicationClosure = e3BuildSourceManifest('publication', e3PublicationClosureFiles());
  const closurePaths = new Map<string, string>();
  for (const closure of [sharedClosure, producerClosure, verifierClosure, publicationClosure]) {
    for (const row of closure.files) {
      if (closurePaths.has(row.path)) {
        say(`FAILED the source closures overlap in ${row.path}`);
        process.exitCode = 3;
        return;
      }
      closurePaths.set(row.path, row.sha256);
    }
  }
  const sourceClosures = {
    schemaVersion: E3_SCHEMA_IDS.sourceClosures,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    disjoint: true,
    sharedImportAllowlist: [
      'node built-ins',
      'shared-v3/canonical.ts',
      'shared-v3/constants.ts',
      'shared-v3/types.ts',
      'the legacy publication barrel',
    ],
    note: 'the producer closure is engine-v3 plus the producer CLI entrypoints, the verifier closure is verifier-v3 plus the verifier and test entrypoints, the shared closure is the four shared-v3 modules and the publication closure is the nine immutable ER0 files',
    shared: sharedClosure.files,
    producer: producerClosure.files,
    verifier: verifierClosure.files,
    publication: publicationClosure.files,
  };
  requireSchema('contract/source-closures.json', sourceClosures, E3_SOURCE_CLOSURES_SCHEMA);
  files.push({ relativePath: 'contract/source-closures.json', value: sourceClosures });

  // ---- the engine contract and the input manifest --------------------------------------------------------
  const engineContract = {
    schemaVersion: E3_SCHEMA_IDS.engineContract,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    contractSha256: E3_AUTHORITY['92_ELG_E3_ATOMIC_FILL_KERNEL_FROZEN_CONTRACT.md']!,
    semantics: [
      'every due order resolves atomically into exactly one closed no-fill termination or one closed fill commit',
      'a proposed quantity is never realized evidence',
      'the allocation, the order state, the reservation and cash, the lot, the fee, the chain, the realized P&L and the profit tier either commit together or do not occur',
      'a profit tier advances only inside a committed fill',
      'an allocation insufficiency has exactly one outcome: the no-fill termination',
      'the tier-1 order is legal only when tier1 is false and the tier-2 order only when tier1 is true and tier2 is false',
      'the reservation release happens exactly once',
      'the account realized P&L sums the owning-chain amounts plus the null-owned unassigned amount and never the execution P&L',
      'the expected reservation delta of the resolution matrix is -1 when the complete remaining reservation leaves the reserved pool and 0 when no reservation changes',
    ],
    permissions: e3Permissions(),
    limitations: e3Limitations(),
  };
  requireSchema('contract/engine-contract.json', engineContract, E3_ENGINE_CONTRACT_SCHEMA);
  files.push({ relativePath: 'contract/engine-contract.json', value: engineContract });
  const inputManifest = {
    schemaVersion: E3_SCHEMA_IDS.inputManifest,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    authority: E3_AUTHORITY,
    diagnosticFixtures: Object.entries(E3_DIAGNOSTIC_HASHES)
      .map(([path, sha256]) => ({ path, sha256 }))
      .sort((left, right) => (left.path < right.path ? -1 : 1)),
    legacyPublication: Object.entries(E3_PUBLICATION_HASHES)
      .map(([path, sha256]) => ({ path, sha256 }))
      .sort((left, right) => (left.path < right.path ? -1 : 1)),
    fixtureManifestSha256: e3CanonicalDigest(fixtureManifest),
    resolutionMatrixSha256,
    commandEvidenceSha256: e3Sha256File(evidencePath),
    implementationOwner: E3_IMPLEMENTATION_OWNER,
    nextGate: E3_NEXT_GATE,
  };
  requireSchema('contract/input-manifest.json', inputManifest, E3_INPUT_MANIFEST_SCHEMA);
  files.push({ relativePath: 'contract/input-manifest.json', value: inputManifest });
  files.push({ relativePath: 'contract/resolution-matrix.json', value: sealedResolutionMatrix });

  // ---- the candidate report ------------------------------------------------------------------------------
  const changedFiles = e3ChangedFiles();
  const candidateReportCounts: Record<string, number> = {
    fixtureCount: 13,
    matrixCaseCount: falsification.cases.length,
    matrixRowCount: falsification.coveredRows.length,
    payloadFileCount: 0,
    resolutionCaseCount: matrixRows.length,
    producerSourceFileCount: producerClosure.files.length,
    verifierSourceFileCount: verifierClosure.files.length,
    sharedSourceFileCount: sharedClosure.files.length,
    publicationSourceFileCount: publicationClosure.files.length,
  };
  const candidateReport = {
    schemaVersion: E3_SCHEMA_IDS.candidateReport,
    stageId: E3_STAGE_ID,
    attempt: E3_ATTEMPT,
    status: 'CODEX_FIX_CANDIDATE',
    changedFiles,
    boundAuthorityFiles: Object.keys(E3_AUTHORITY)
      .sort()
      .map((name) => `docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/${name}`),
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
      contractSha256: E3_AUTHORITY['92_ELG_E3_ATOMIC_FILL_KERNEL_FROZEN_CONTRACT.md']!,
      manifestSha256: E3_AUTHORITY['93_ELG_E3_PREIMPLEMENTATION_MANIFEST.json']!,
      r1ReviewSha256: E3_AUTHORITY['101_ELG_E3_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md']!,
      codexFixActivationReceiptSha256:
        E3_AUTHORITY['102_ELG_E3_CODEX_FIX_ACTIVATION_RECEIPT.md']!,
      fixtureManifestSha256: e3CanonicalDigest(fixtureManifest),
      resolutionMatrixSha256,
      commandEvidenceSha256: e3Sha256File(evidencePath),
      sharedSourceTreeSha256: sharedClosure.treeSha256,
      producerSourceTreeSha256: producerClosure.treeSha256,
      verifierSourceTreeSha256: verifierClosure.treeSha256,
      publicationSourceTreeSha256: publicationClosure.treeSha256,
      packageBaselineSha256: E3_READ_ONLY_IDENTITIES['backend/package.json']!,
    },
    failedCheckIds: [],
    limitations: e3Limitations(),
    forbiddenActionCounters: e3ForbiddenActionCounters(),
    nextGate: E3_NEXT_GATE,
  };
  files.push({ relativePath: 'reports/candidate-report.json', value: candidateReport });

  // ---- the exact payload file set ---------------------------------------------------------------------------
  const observedFiles = files.map((file) => file.relativePath).sort();
  const setComparison = compareExactSet(E3_PAYLOAD_FILE_SET, observedFiles);
  if (!setComparison.ok) {
    say(`FAILED the payload file set is not the exact contract set: ${setComparison.failures.join('; ')}`);
    process.exitCode = 3;
    return;
  }
  candidateReportCounts['payloadFileCount'] = files.length;
  requireSchema('reports/candidate-report.json', candidateReport, E3_CANDIDATE_REPORT_SCHEMA);
  say(`PASS the exact payload file set over ${files.length} files`);

  // ---- the disposable build root ------------------------------------------------------------------------------
  const buildRoot = resolve(E3_ATTEMPT_WORK_ROOT, 'publish-root');
  if (existsSync(buildRoot)) {
    say(`BLOCKED_BUILD_ROOT ${buildRoot} already exists; the build root is never reused`);
    process.exitCode = 4;
    return;
  }
  rmSync(buildRoot, { recursive: true, force: true });
  mkdirSync(buildRoot, { recursive: true });
  const entries: PayloadEntry[] = [];
  for (const file of files) {
    entries.push(writePayloadFile(buildRoot, file.relativePath, file.value));
  }
  entries.sort((left, right) =>
    left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0,
  );
  const payloadTreeIdentity = e3Sha256Bytes(
    Buffer.concat(entries.map((entry) => e3CanonicalBytes(entry))),
  );
  say(`payloadTreeIdentity ${payloadTreeIdentity}`);
  const probe = probeHardlinkSupport(buildRoot);

  // ---- the exclusive reservation -------------------------------------------------------------------------------
  const attemptRoot = resolve(E3_RUNS_STAGE_ROOT, attempt);
  if (existsSync(attemptRoot)) {
    say(`BLOCKED_ATTEMPT_ALREADY_RESERVED ${attemptRoot} already exists`);
    say('an existing attempt is never completed, renamed, deleted or reused; the attempt is left exactly where it is');
    process.exitCode = 4;
    return;
  }
  let reservation;
  try {
    reservation = reserveAttempt({
      runsRoot: E3_RUNS_CONTAINER,
      stageId: E3_STAGE_ID,
      attempt,
      implementationOwner: E3_IMPLEMENTATION_OWNER,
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

  // ---- the publication --------------------------------------------------------------------------------------------
  const boundInputHashes: Record<string, string> = {
    'frozen-contract.md': E3_AUTHORITY['92_ELG_E3_ATOMIC_FILL_KERNEL_FROZEN_CONTRACT.md']!,
    'preimplementation-manifest.json': E3_AUTHORITY['93_ELG_E3_PREIMPLEMENTATION_MANIFEST.json']!,
    'c0-prompt.md': E3_AUTHORITY['94_ELG_E3_C0_CLAUDECODE_PROMPT.md']!,
    'prestart-validation.md': E3_AUTHORITY['95_ELG_E3_C0_PRESTART_READ_ONLY_VALIDATION.md']!,
    'c0-activation-receipt.md': E3_AUTHORITY['97_ELG_E3_C0_ACTIVATION_RECEIPT.md']!,
    'c0-codex-review.md': E3_AUTHORITY['98_ELG_E3_C0_CODEX_REVIEW.md']!,
    'r1-prompt.md': E3_AUTHORITY['99_ELG_E3_R1_CLAUDECODE_PROMPT.md']!,
    'r1-activation-receipt.md': E3_AUTHORITY['100_ELG_E3_R1_ACTIVATION_RECEIPT.md']!,
    'r1-final-review.md': E3_AUTHORITY['101_ELG_E3_R1_FINAL_REVIEW_AND_CODEX_FIX_DECISION.md']!,
    'codex-fix-activation-receipt.md':
      E3_AUTHORITY['102_ELG_E3_CODEX_FIX_ACTIVATION_RECEIPT.md']!,
    'c0-payload-tree.txt': E3_REJECTED_C0_ATTEMPT.tree,
    'package-baseline.json': E3_READ_ONLY_IDENTITIES['backend/package.json']!,
    'fixture-manifest.json': e3CanonicalDigest(fixtureManifest),
    'resolution-matrix.json': resolutionMatrixSha256,
    'command-evidence.json': e3Sha256File(evidencePath),
  };
  for (const name of Object.keys(E3_DIAGNOSTIC_HASHES).sort()) {
    boundInputHashes[`diagnostic/${name}`] = E3_DIAGNOSTIC_HASHES[name]!;
  }
  for (const name of Object.keys(E3_PUBLICATION_HASHES).sort()) {
    boundInputHashes[`publication/${name}`] = E3_PUBLICATION_HASHES[name]!;
  }
  let published;
  try {
    published = publishAttempt({
      runsRoot: E3_RUNS_CONTAINER,
      stageId: E3_STAGE_ID,
      attempt,
      implementationOwner: E3_IMPLEMENTATION_OWNER,
      workRootBuild: { root: buildRoot, entries, identities: [] },
      payloadFiles: files.map((file) => ({ relativePath: file.relativePath, value: file.value })),
      boundInputHashes,
      packageBaselineSha256: E3_READ_ONLY_IDENTITIES['backend/package.json']!,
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
  say(`nextGate ${E3_NEXT_GATE}`);
}

/** The exact changed-file delta of the candidate against the preimplementation baseline. */
function e3ChangedFiles(): string[] {
  const manifest = JSON.parse(
    readFileSync(
      resolve(
        E3_REPOSITORY_ROOT,
        'docs/audits/2026-11-01-equity-leader-grid-backtest-fams-ux/93_ELG_E3_PREIMPLEMENTATION_MANIFEST.json',
      ),
      'utf8',
    ) as never,
  ) as { mutableSourceBaseline: { path: string; status: string; sha256: string | null }[] };
  const changed: string[] = [];
  for (const row of manifest.mutableSourceBaseline) {
    const absolute = resolve(E3_REPOSITORY_ROOT, row.path);
    if (!existsSync(absolute)) {
      if (row.status !== 'absent') changed.push(row.path);
      continue;
    }
    const observed = e3Sha256File(absolute);
    if (observed !== row.sha256) changed.push(row.path);
  }
  return changed.sort();
}

main();
