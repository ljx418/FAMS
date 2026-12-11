/**
 * ELG-E3 — the verifier's command.
 *
 * This is the VERIFIER CLI entrypoint. It imports NOTHING from the producer closure: it
 * reads the immutable fixture bytes, the observed journal and the observed final state from
 * the disk, re-derives the expected outcome from the sealed facts and compares.
 *
 * The command has two phases and it is READ ONLY beneath a candidate root:
 *
 *   --phase=pre-publication  the root is the disposable work root that carries the
 *                            fixtures and the root artifact; the report is written to the
 *                            work root of the attempt;
 *   --phase=post-publication the root is the SEALED attempt root; the command verifies the
 *                            reservation, the seal, the canonical sums, the exact payload
 *                            file set, the closed schemas, the exact fixture sets, the
 *                            source closures and both roots, and it writes its report ONLY
 *                            to the explicitly supplied disposable path, which is refused
 *                            when it lies beneath the candidate.
 *
 * Usage:
 *   `elg-e3-verify.ts --root=<work root> --phase=pre-publication`
 *   `elg-e3-verify.ts --root=<attempt root> --phase=post-publication --report=<path>`
 */

import { existsSync, mkdirSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  e3CanonicalBytes,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/canonical.js';
import { E3_SCHEMA_IDS, E3_STAGE_ID } from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/shared-v3/constants.js';
import {
  V_EXPECTED_COHORT_FIXTURE_IDS,
  V_EXPECTED_PAYLOAD_FILES,
  vVerifyPublishedCandidate,
  vVerifyWorkRoot,
} from '../../../../src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3/index.js';

/** The backend root. */
const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../../..');

/** The implementation owner of the activation receipt 97. */
const IMPLEMENTATION_OWNER = 'ClaudeCode window fams-龙头个股策略开发';

/** The workflow-defined Codex root-cause repair after the consumed R1. */
const ATTEMPT = 'CODEX_FIX';

/**
 * The recursive file list of one directory, relative to the backend root.
 *
 * The formal post-publication entrypoint passes the SOURCE FILES of the verifier closure. A
 * directory is never a source-file row.
 */
function listSourceFiles(root: string): string[] {
  if (!existsSync(root)) return [];
  const found: string[] = [];
  const walk = (directory: string): void => {
    for (const name of readdirSync(directory).sort()) {
      const absolute = resolve(directory, name);
      if (statSync(absolute).isDirectory()) walk(absolute);
      else found.push(relative(BACKEND_ROOT, absolute).replace(/\\/gu, '/'));
    }
  };
  walk(resolve(BACKEND_ROOT, root));
  return found.sort();
}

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

/** Is the path inside the given directory? */
function isInside(path: string, directory: string): boolean {
  const target = resolve(path);
  const base = resolve(directory);
  return target === base || target.startsWith(`${base}/`);
}

/** Verify the disposable work root and write the verification report. */
function verifyWorkRoot(root: string, reportPath: string): number {
  const outcome = vVerifyWorkRoot({
    root,
    // The cohort carries the twelve bound diagnostics AND the stage-owned allocation-failure
    // fixture of contract 92 §12.
    expectedFixtureIds: V_EXPECTED_COHORT_FIXTURE_IDS,
  });
  const report = {
    schemaVersion: E3_SCHEMA_IDS.verification,
    stageId: E3_STAGE_ID,
    attempt: ATTEMPT,
    status: outcome.ok ? 'VERIFIED' : 'REJECTED',
    observedFixtureIds: outcome.observedFixtureIds,
    expectedEventCount: outcome.expectedEventCount,
    observedEventCount: outcome.observedEventCount,
    verifiedBoundaryCount: outcome.verifiedBoundaryCount,
    failedCheckIds: outcome.failedCheckIds,
    checks: outcome.checks,
    hashes: outcome.hashes,
    permissions: {
      canCreateOrder: false,
      networkAcquisitionAllowed: false,
      performanceCalculationAllowed: false,
      productionAccessAllowed: false,
    },
  };
  mkdirSync(dirname(reportPath), { recursive: true });
  writeFileSync(reportPath, e3CanonicalBytes(report));
  for (const check of outcome.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  say(`report ${reportPath}`);
  say(`status ${report.status}`);
  if (!outcome.ok) {
    say(`FAILED the expected-event verification with ${outcome.failedCheckIds.join(',')}`);
    return 3;
  }
  say('PASS the expected-event verification');
  return 0;
}

/** Verify a sealed candidate root, read only. */
function verifyCandidateRoot(root: string, reportPath: string): number {
  if (isInside(reportPath, root)) {
    say(`BLOCKED_OUTPUT the report path ${reportPath} lies beneath the candidate root ${root}`);
    return 2;
  }
  const outcome = vVerifyPublishedCandidate({
    attemptRoot: root,
    stageId: E3_STAGE_ID,
    attempt: ATTEMPT,
    implementationOwner: IMPLEMENTATION_OWNER,
    expectedFixtureIds: V_EXPECTED_COHORT_FIXTURE_IDS,
    expectedPayloadFiles: V_EXPECTED_PAYLOAD_FILES,
    backendRoot: BACKEND_ROOT,
    verifierSourceFiles: [
      ...listSourceFiles('src/research/equity-leader-grid-backtest/risk-frontier/verifier-v3'),
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-tests.ts',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-verify.ts',
    ],
    producerEntryPoints: [
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-common.ts',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-run.ts',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-package.ts',
      'scripts/research/equity-leader-grid-backtest/risk-frontier/elg-e3-gate.ts',
    ],
  });
  const report = {
    schemaVersion: 'fams.elg-e3.candidate-verification.v1',
    stageId: E3_STAGE_ID,
    attempt: ATTEMPT,
    status: outcome.ok ? 'VERIFIED' : 'REJECTED',
    observedFixtureIds: outcome.observedFixtureIds,
    payloadFileCount: outcome.payloadFileCount,
    payloadTreeHash: outcome.payloadTreeHash,
    sha256SumsSha256: outcome.sha256SumsSha256,
    sealSha256: outcome.sealSha256,
    reservationSha256: outcome.reservationSha256,
    failedCheckIds: outcome.failedCheckIds,
    checks: outcome.checks,
    fixtureVerifications: outcome.fixtureVerifications,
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
  writeFileSync(reportPath, e3CanonicalBytes(report));
  for (const check of outcome.checks) {
    say(`${check.ok ? 'PASS' : 'FAIL'} ${check.checkId} ${check.name} :: ${check.detail}`);
  }
  say(`report ${reportPath}`);
  say(`status ${report.status}`);
  if (!outcome.ok) {
    say(`FAILED the candidate verification with ${outcome.failedCheckIds.join(',')}`);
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
  if (rootArgument === null) {
    say('BLOCKED_ARGUMENTS the --root argument is required');
    process.exitCode = 2;
    return;
  }
  if (phase !== 'pre-publication' && phase !== 'post-publication') {
    say('BLOCKED_ARGUMENTS the --phase argument must be pre-publication or post-publication');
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
    const exitCode = verifyCandidateRoot(root, resolve(BACKEND_ROOT, reportArgument));
    if (exitCode !== 0) process.exitCode = exitCode;
    return;
  }
  const reportPath =
    reportArgument === null
      ? resolve(root, '..', 'expected-event-verification.json')
      : resolve(BACKEND_ROOT, reportArgument);
  const exitCode = verifyWorkRoot(root, reportPath);
  if (exitCode !== 0) process.exitCode = exitCode;
}

main();
