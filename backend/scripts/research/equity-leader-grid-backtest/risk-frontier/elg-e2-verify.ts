/**
 * ELG-E2 — the verifier's command.
 *
 * This is the VERIFIER CLI entrypoint. It imports NOTHING from the producer closure: it
 * reads the immutable fixture bytes, the observed journal and the observed final state from
 * the disk, derives the expected journal from the sealed facts alone and compares.
 *
 * The command has two phases and it is READ ONLY beneath a candidate root:
 *
 *   --phase=pre-publication  the root is a disposable work root; the report is written to
 *                            the explicitly supplied path or to the work root itself;
 *   --phase=post-publication the root is the SEALED CANDIDATE ROOT; the command verifies
 *                            the reservation, the seal, the canonical sums, the exact
 *                            payload file set, the closed schemas, the exact fixture sets,
 *                            the source identities and both roots, and it writes its report
 *                            ONLY to the explicitly supplied disposable path, which is
 *                            refused when it lies beneath the candidate.
 *
 * Usage:
 *   `elg-e2-verify.ts --root=<work root> --phase=pre-publication`
 *   `elg-e2-verify.ts --root=<sealed candidate root> --phase=post-publication --report=<path>`
 */

import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  E2HandVector,
  VEvent,
  VFixture,
  VProjectedState,
  V_EXPECTED_FIXTURE_IDS,
  V_EXPECTED_PAYLOAD_FILES,
  verifierCanonicalBytes,
  verifierCanonicalDigest,
  verifyE2Fixture,
  verifyPublishedCandidate,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2/index.js';

/** The backend root. */
const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The stage identity of every E2 record. */
const STAGE_ID = 'ELG-E2-LEDGER';

/** The default attempt identity of this round. */
const DEFAULT_ATTEMPT = 'CODEX_FIX';

/** The implementation owner of the activation receipt. */
const IMPLEMENTATION_OWNER = 'Codex';

/** The append-only stage root of the runs. */
const RUNS_STAGE_ROOT = resolve(
  BACKEND_ROOT,
  'data/research/equity-leader-grid-backtest/runs/ELG-E2-LEDGER',
);

/** The argument of one named command-line flag. */
function argumentOf(name: string): string | null {
  for (const argument of process.argv.slice(2)) {
    if (argument.startsWith(`--${name}=`)) return argument.slice(name.length + 3);
  }
  return null;
}

/** Print one line of the command log. */
function say(line: string): void {
  process.stdout.write(`${line}\n`);
}

/** The recursive file list of a directory, relative to the backend root. */
function listRelativeFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) walk(absolute);
      else found.push(relative(BACKEND_ROOT, absolute).replace(/\\/gu, '/'));
    }
  };
  walk(root);
  return found.sort();
}

/** The root artifact of a root. */
interface RootArtifact {
  readonly schemaVersion: string;
  readonly journal: readonly {
    readonly fixtureId: string;
    readonly sourceFixtureSha256: string;
    readonly eventCount: number;
    readonly events: readonly VEvent[];
  }[];
}

/** The state bundle of a root. */
interface StateBundle {
  readonly fixtures: readonly { readonly fixtureId: string; readonly finalState: VProjectedState }[];
}

/** The fixture manifest of a root. */
interface FixtureManifest {
  readonly fixtures: readonly { readonly fixtureId: string; readonly handVectors: E2HandVector[] }[];
}

/** Is the path inside the given directory? */
function isInside(path: string, directory: string): boolean {
  const target = resolve(path);
  const base = resolve(directory);
  return target === base || target.startsWith(`${base}/`);
}

/** Verify the disposable work root and write the verification report. */
function verifyWorkRoot(root: string, reportPath: string, attempt: string): number {
  const journalPath = resolve(root, 'journal.json');
  const statePath = resolve(root, 'final-state.json');
  const manifestPath = resolve(root, 'fixtures/fixture-manifest.json');
  for (const path of [journalPath, statePath, manifestPath]) {
    if (!existsSync(path)) {
      say(`BLOCKED_INPUT ${path} is missing`);
      return 2;
    }
  }
  const rootArtifact = JSON.parse(readFileSync(journalPath, 'utf8')) as RootArtifact;
  if (rootArtifact.schemaVersion !== 'fams.elg-e2.root-artifact.v1') {
    say(`BLOCKED_INPUT ${journalPath} is not the closed root artifact`);
    return 2;
  }
  const states = JSON.parse(readFileSync(statePath, 'utf8')) as StateBundle;
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as FixtureManifest;

  const results: Record<string, unknown>[] = [];
  const failures: string[] = [];
  for (const entry of rootArtifact.journal) {
    const fixturePath = resolve(root, `fixtures/${entry.fixtureId}.json`);
    if (!existsSync(fixturePath)) {
      failures.push(`${entry.fixtureId}: the fixture file is missing`);
      continue;
    }
    const fixture = JSON.parse(readFileSync(fixturePath, 'utf8')) as VFixture;
    const observedState =
      states.fixtures.find((row) => row.fixtureId === entry.fixtureId)?.finalState ?? null;
    const vectors =
      manifest.fixtures.find((row) => row.fixtureId === entry.fixtureId)?.handVectors ?? [];
    const result = verifyE2Fixture(fixture, entry.events, observedState, vectors);
    results.push({
      fixtureId: result.fixtureId,
      ok: result.ok,
      expectedEventCount: result.expectedEventCount,
      observedEventCount: result.observedEventCount,
      verifiedBoundaryCount: result.verifiedBoundaryCount,
      firstDivergentSequence: result.firstDivergentSequence,
      expectedJournalSha256: result.expectedJournalSha256,
      observedJournalSha256: result.observedJournalSha256,
      derivedStateSha256: result.derivedStateSha256,
      observedStateSha256: result.observedStateSha256,
      failedCheckIds: result.failedCheckIds,
      checks: result.checks,
    });
    for (const check of result.checks) {
      if (!check.ok) failures.push(`${result.fixtureId} ${check.checkId}: ${check.detail}`);
    }
    say(
      `${result.ok ? 'PASS' : 'FAIL'} ${result.fixtureId} events=${result.observedEventCount}/${result.expectedEventCount} boundaries=${result.verifiedBoundaryCount}`,
    );
  }

  // The observed fixture set is compared with the frozen set in BOTH directions.
  const observedIds = rootArtifact.journal.map((entry) => entry.fixtureId).sort();
  const expectedIds = [...V_EXPECTED_FIXTURE_IDS].sort();
  const missing = expectedIds.filter((id) => !observedIds.includes(id));
  const extra = observedIds.filter((id) => !expectedIds.includes(id));
  if (missing.length > 0 || extra.length > 0) {
    failures.push(
      `the observed fixture set differs from the frozen set: missing ${missing.join(',')} extra ${extra.join(',')}`,
    );
  }
  say(
    `${missing.length === 0 && extra.length === 0 ? 'PASS' : 'FAIL'} the observed fixture set is exactly the frozen set`,
  );

  const report = {
    schemaVersion: 'fams.elg-e2.verification-report.v1',
    stageId: STAGE_ID,
    attempt,
    status: failures.length === 0 ? 'VERIFIED' : 'REJECTED',
    observedFixtureIds: observedIds,
    expectedEventCount: results.reduce(
      (total, row) => total + (row['expectedEventCount'] as number),
      0,
    ),
    observedEventCount: results.reduce(
      (total, row) => total + (row['observedEventCount'] as number),
      0,
    ),
    verifiedBoundaryCount: results.reduce(
      (total, row) => total + (row['verifiedBoundaryCount'] as number),
      0,
    ),
    failedCheckIds: [...new Set(results.flatMap((row) => row['failedCheckIds'] as string[]))],
    checks: results.flatMap((row) => row['checks'] as unknown[]),
    hashes: {
      expectedJournalSha256: verifierCanonicalDigest(
        results.map((row) => row['expectedJournalSha256'] as string),
      ),
      observedJournalSha256: verifierCanonicalDigest(
        results.map((row) => row['observedJournalSha256'] as string),
      ),
    },
    permissions: {
      canCreateOrder: false,
      networkAcquisitionAllowed: false,
      performanceCalculationAllowed: false,
      productionAccessAllowed: false,
    },
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, verifierCanonicalBytes(report));
  say(`report ${reportPath}`);

  say(`status ${report.status}`);
  say(`fixtures ${report.observedFixtureIds.length}`);
  say(`expectedEvents ${report.expectedEventCount}`);
  say(`observedEvents ${report.observedEventCount}`);
  say(`verifiedBoundaries ${report.verifiedBoundaryCount}`);
  for (const failure of failures) say(`FAILURE ${failure}`);
  if (failures.length > 0) {
    say('FAILED the expected-event verification');
    return 3;
  }
  say('PASS the expected-event verification');
  return 0;
}

/** Verify a sealed candidate root, read only. */
function verifyCandidateRoot(root: string, reportPath: string, attempt: string): number {
  // The report path MUST be outside the candidate root: the candidate is immutable.
  if (isInside(reportPath, root)) {
    say(`BLOCKED_OUTPUT the report path ${reportPath} lies beneath the candidate root ${root}`);
    return 2;
  }
  if (isInside(reportPath, RUNS_STAGE_ROOT)) {
    say(`BLOCKED_OUTPUT the report path ${reportPath} lies beneath the append-only runs root`);
    return 2;
  }
  const verifierSourceFiles = [
    ...listRelativeFiles(
      resolve(
        BACKEND_ROOT,
        'src/research/equity-leader-grid-backtest/risk-frontier/verifier-v2',
      ),
    ),
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-verify.ts',
    'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-tests.ts',
  ].sort();
  const verification = verifyPublishedCandidate({
    attemptRoot: root,
    stageId: STAGE_ID,
    attempt,
    implementationOwner: IMPLEMENTATION_OWNER,
    expectedFixtureIds: V_EXPECTED_FIXTURE_IDS,
    expectedPayloadFiles: V_EXPECTED_PAYLOAD_FILES,
    backendRoot: BACKEND_ROOT,
    verifierSourceFiles,
    producerEntryPoints: [
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-common.ts',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-run.ts',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-package.ts',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e2-gate.ts',
    ],
  });
  for (const check of verification.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  const report = {
    schemaVersion: 'fams.elg-e2.candidate-verification.v1',
    stageId: STAGE_ID,
    attempt,
    status: verification.ok ? 'VERIFIED' : 'REJECTED',
    observedFixtureIds: verification.observedFixtureIds,
    payloadFileCount: verification.payloadFileCount,
    payloadTreeHash: verification.payloadTreeHash,
    sha256SumsSha256: verification.sha256SumsSha256,
    sealSha256: verification.sealSha256,
    reservationSha256: verification.reservationSha256,
    failedCheckIds: verification.failedCheckIds,
    checks: verification.checks,
    fixtureVerifications: verification.fixtureVerifications.map((result) => ({
      fixtureId: result.fixtureId,
      ok: result.ok,
      expectedEventCount: result.expectedEventCount,
      observedEventCount: result.observedEventCount,
      verifiedBoundaryCount: result.verifiedBoundaryCount,
      firstDivergentSequence: result.firstDivergentSequence,
      failedCheckIds: result.failedCheckIds,
    })),
    readOnly: true,
    note: 'the verification reads the sealed candidate and writes nothing beneath it',
    permissions: {
      canCreateOrder: false,
      networkAcquisitionAllowed: false,
      performanceCalculationAllowed: false,
      productionAccessAllowed: false,
    },
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, verifierCanonicalBytes(report));
  say(`report ${reportPath}`);
  say(`status ${report.status}`);
  if (!verification.ok) {
    say(`FAILED the candidate verification with ${verification.failedCheckIds.join(',')}`);
    return 3;
  }
  say('PASS the candidate verification');
  return 0;
}

/** The entry point of the verifier command. */
function main(): void {
  const rootArgument = argumentOf('root');
  const phase = argumentOf('phase') ?? 'pre-publication';
  const reportArgument = argumentOf('report');
  const attempt = argumentOf('attempt') ?? DEFAULT_ATTEMPT;
  if (rootArgument === null) {
    say('BLOCKED_ARGUMENTS the --root argument is required');
    process.exitCode = 2;
    return;
  }
  if (phase !== 'pre-publication' && phase !== 'post-publication') {
    say(`BLOCKED_ARGUMENTS the --phase argument must be pre-publication or post-publication`);
    process.exitCode = 2;
    return;
  }
  const root = resolve(rootArgument);
  if (!existsSync(root)) {
    say(`BLOCKED_INPUT ${root} is missing`);
    process.exitCode = 2;
    return;
  }

  if (phase === 'post-publication') {
    if (reportArgument === null) {
      say('BLOCKED_ARGUMENTS the --report argument is required for the post-publication phase');
      process.exitCode = 2;
      return;
    }
    const exitCode = verifyCandidateRoot(root, resolve(BACKEND_ROOT, reportArgument), attempt);
    if (exitCode !== 0) process.exitCode = exitCode;
    return;
  }

  const reportPath =
    reportArgument === null
      ? resolve(root, 'reports/expected-event-verification.json')
      : resolve(BACKEND_ROOT, reportArgument);
  const exitCode = verifyWorkRoot(root, reportPath, attempt);
  if (exitCode !== 0) process.exitCode = exitCode;
}

main();
