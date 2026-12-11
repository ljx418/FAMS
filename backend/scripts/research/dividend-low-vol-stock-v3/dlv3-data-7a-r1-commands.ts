#!/usr/bin/env node
/**
 * DLV3-800 / Stage 7A — the R1 command runner.
 *
 * STAGE7A_R1_CORRECTIVE_PROMPT.md §9 and §10:
 *
 *   "Record exact argv/cwd/timestamps/exit code/stdout+stderr hashes for
 *    acquisition, build, unit, falsification, independent verification,
 *    packaging, full backend typecheck, v3 scripts typecheck and Prisma
 *    validation. Required package aliases must be used with fully recorded
 *    explicit arguments; reviewers must not guess paths."
 *
 *   "Seal the exact reachable source surface, including `backend/package.json`
 *    and `backend/tsconfig.dlv3-scripts.json`, and report only Stage 7A-owned
 *    deltas relative to the recorded campaign baseline."
 *
 * The runner invokes EVERY required package alias through `npm run <alias> --
 * <explicit arguments>` and records the exact argv, the cwd, the timestamps,
 * the exit code and the SHA-256 of both output streams. It also seals the
 * reachable source surface and reports the Stage 7A-owned delta against the
 * recorded campaign baseline.
 *
 * The command records live in the SESSION root, never in the sealed candidate:
 * the packaging command seals the candidate, and after the seal no file of
 * the candidate may be written.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';

import {
  appendStage7aCommandRecords,
  runStage7aCommand,
  type Stage7aCommandRecord,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-command-record.js';
import {
  computeStage7aSourceClosure,
  computeStage7aSourceDelta,
  type Stage7aSourceBaseline,
} from '../../../src/research/dividend-low-vol-stock-v3/data/stage7a-source-closure.js';

function arg(name: string, fallback?: string): string {
  const index = process.argv.indexOf(name);
  if (index >= 0 && process.argv[index + 1]) return process.argv[index + 1]!;
  if (fallback !== undefined) return fallback;
  throw new Error(`missing required argument ${name}`);
}

const BACKEND_ROOT = resolve(process.cwd());
const WORKSPACE_ROOT = resolve(BACKEND_ROOT, '..');
const CAMPAIGN_ID = 'DLV3-POST-G6-DEV-20261026T115514Z';

const ALLOWED_COMPONENTS = [
  'backend/src/research/dividend-low-vol-stock-v3/data/',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-',
  'backend/package.json',
  'backend/tsconfig.dlv3-scripts.json',
];

function main(): number {
  const continueFrozen = process.argv.includes('--continue-frozen');
  const continueBuilt = process.argv.includes('--continue-built');
  if (continueFrozen && continueBuilt) {
    throw new Error('--continue-frozen and --continue-built are mutually exclusive');
  }
  const sessionRoot = resolve(arg('--session-root'));
  const acquisitionRoot = resolve(arg('--acquisition-root'));
  const candidateRoot = resolve(arg('--candidate-root'));
  const replicaRoot = resolve(arg('--replica-root'));
  const runId = arg('--run-id');
  const attempt = arg('--attempt', 'R1');
  const resumeFrom = continueFrozen || continueBuilt ? null : resolve(arg('--resume-from'));
  const frozenManifestPath = resolve(
    arg('--frozen-manifest', join(sessionRoot, 'session', 'frozen-input-manifest.json')),
  );
  const recordsPath = join(sessionRoot, 'session', 'command-records.json');
  const logDir = join(sessionRoot, 'session', 'logs');
  const forbiddenRoots = arg('--forbidden-root', '')
    .split(',')
    .map((value) => value.trim())
    .filter((value) => value.length > 0)
    .map((value) => resolve(value));

  const records: Stage7aCommandRecord[] = [];

  const run = (alias: string, aliasArgs: readonly string[], deterministic: boolean): Stage7aCommandRecord => {
    const argv = ['npm', 'run', alias, '--', ...aliasArgs];
    process.stdout.write(`Stage 7A command: ${argv.join(' ')}\n`);
    const result = runStage7aCommand({
      commandId: alias,
      alias,
      argv,
      cwd: BACKEND_ROOT,
      deterministic,
      logDir,
    });
    records.push(result.record);
    appendStage7aCommandRecords(recordsPath, [result.record]);
    process.stdout.write(
      `Stage 7A command ${alias}: exit=${result.record.exitCode} stdout=${result.record.stdoutBytes}B stderr=${result.record.stderrBytes}B\n`,
    );
    return result.record;
  };

  // --- 1. the acquisition and the build ------------------------------------
  const dataRun = continueBuilt
    ? null
    : continueFrozen
    ? run('build:dividend-low-vol-stock-v3-stage7a-frozen', [
        '--acquisition-root', acquisitionRoot,
        '--root', candidateRoot,
        '--run-id', runId,
        '--attempt', attempt,
        '--frozen-manifest', frozenManifestPath,
        '--campaign-id', CAMPAIGN_ID,
        '--recover-stale-lock',
      ], true)
    : run('run:dividend-low-vol-stock-v3-stage7a-data', [
        '--session-root', sessionRoot,
        '--acquisition-root', acquisitionRoot,
        '--candidate-root', candidateRoot,
        '--replica-root', replicaRoot,
        '--run-id', runId,
        '--attempt', attempt,
        '--resume-from', resumeFrom!,
        '--frozen-manifest', frozenManifestPath,
        '--campaign-id', CAMPAIGN_ID,
        '--forbidden-root', forbiddenRoots.join(','),
      ], false);
  if (dataRun !== null && dataRun.exitCode !== 0) {
    process.stderr.write('the Stage 7A data run failed; the pipeline stops here\n');
    return dataRun.exitCode;
  }

  // --- 2. the unit suite ----------------------------------------------------
  const unit = run('test:dividend-low-vol-stock-v3-stage7a-unit', ['--root', candidateRoot], true);
  if (unit.exitCode !== 0) {
    process.stderr.write('the Stage 7A unit suite failed; the pipeline stops here\n');
    return unit.exitCode;
  }

  // --- 3. the falsification suite -------------------------------------------
  const falsification = run('test:dividend-low-vol-stock-v3-stage7a-falsification', ['--root', candidateRoot], true);
  if (falsification.exitCode !== 0) {
    process.stderr.write('the Stage 7A falsification suite failed; the pipeline stops here\n');
    return falsification.exitCode;
  }

  // --- 4. the independent verification (before the seal) ---------------------
  const verification = run('verify:dividend-low-vol-stock-v3-stage7a', [
    '--root', candidateRoot,
    '--frozen-manifest', frozenManifestPath,
    '--acquisition-root', acquisitionRoot,
  ], true);
  if (verification.exitCode !== 0) {
    process.stderr.write('the Stage 7A independent verification failed; the pipeline stops here\n');
    return verification.exitCode;
  }

  // --- 5. the packaging ------------------------------------------------------
  const packaging = run('package:dividend-low-vol-stock-v3-stage7a', [
    '--root', candidateRoot,
    '--replica-root', replicaRoot,
    '--acquisition-root', acquisitionRoot,
    '--frozen-manifest', frozenManifestPath,
    '--run-id', runId,
    '--attempt', attempt,
    '--verification-out', join(sessionRoot, 'session', 'seal-verification.json'),
    '--forbidden-root', forbiddenRoots.join(','),
  ], true);
  if (packaging.exitCode !== 0) {
    process.stderr.write('the Stage 7A packaging failed; the pipeline stops here\n');
    return packaging.exitCode;
  }

  // --- 6. the independent verification (read-only, after the seal) ----------
  const postSeal = run('verify:dividend-low-vol-stock-v3-stage7a', [
    '--root', candidateRoot,
    '--read-only',
    '--require-seal',
    '--out', join(sessionRoot, 'session', 'post-seal-independent-verification.json'),
    '--frozen-manifest', frozenManifestPath,
    '--acquisition-root', acquisitionRoot,
  ], true);
  if (postSeal.exitCode !== 0) {
    process.stderr.write('the read-only post-seal verification failed; the pipeline stops here\n');
    return postSeal.exitCode;
  }

  // --- 7. the type checks and the schema validation -------------------------
  const backendTypecheck = run('backend-tsc-noemit', [], true);
  const scriptsTypecheck = run('v3-scripts-typecheck', [], true);
  const prismaValidate = run('prisma-validate', [], true);

  // --- 8. the source closure and the Stage 7A-owned delta -------------------
  const closure = computeStage7aSourceClosure({
    backendRoot: BACKEND_ROOT,
    workspaceRoot: WORKSPACE_ROOT,
    entrypoints: [
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-run.ts',
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-build.ts',
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-unit.ts',
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-falsification.ts',
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-r1-case.ts',
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-verify.ts',
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-package.ts',
      'scripts/research/dividend-low-vol-stock-v3/dlv3-data-7a-r1-commands.ts',
    ],
    campaignId: CAMPAIGN_ID,
    stageId: 'STAGE7A',
    attempt,
    mandatory: ['backend/package.json', 'backend/tsconfig.dlv3-scripts.json'],
  });
  writeFileSync(
    join(sessionRoot, 'session', 'source-closure.json'),
    `${JSON.stringify(closure, null, 2)}\n`,
    'utf8',
  );

  const baselinePath = join(sessionRoot, 'session', 'source-baseline.json');
  let delta: unknown = null;
  if (existsSync(baselinePath)) {
    const baseline = JSON.parse(readFileSync(baselinePath, 'utf8')) as Stage7aSourceBaseline;
    delta = computeStage7aSourceDelta({
      baseline,
      current: closure.files.map((file) => ({ path: file.path, sha256: file.sha256, bytes: file.bytes })),
      scope: ALLOWED_COMPONENTS,
    });
    writeFileSync(
      join(sessionRoot, 'session', 'source-delta.json'),
      `${JSON.stringify(delta, null, 2)}\n`,
      'utf8',
    );
  }

  // --- 9. the summary --------------------------------------------------------
  const summary = {
    schemaVersion: 'dlv3.stage7a.command-summary.v1',
    campaignId: CAMPAIGN_ID,
    stageId: 'STAGE7A',
    attempt,
    runId,
    roots: { sessionRoot, acquisitionRoot, candidateRoot, replicaRoot },
    continuation: {
      fromFrozenInput: continueFrozen,
      fromBuiltCandidate: continueBuilt,
      frozenManifestPath,
      networkAcquisitionPerformed: !continueFrozen && !continueBuilt,
    },
    commandCount: records.length,
    checks: {
      'backend-tsc-noemit': backendTypecheck.exitCode,
      'v3-scripts-typecheck': scriptsTypecheck.exitCode,
      'prisma-validate': prismaValidate.exitCode,
    },
    commands: records.map((record) => ({
      alias: record.alias,
      argv: record.argv,
      cwd: record.cwd,
      startedAt: record.startedAt,
      finishedAt: record.finishedAt,
      exitCode: record.exitCode,
      stdoutSha256: record.stdoutSha256,
      stderrSha256: record.stderrSha256,
      stdoutBytes: record.stdoutBytes,
      stderrBytes: record.stderrBytes,
      deterministic: record.deterministic,
    })),
    sourceClosure: {
      fileCount: closure.fileCount,
      closureDigest: closure.closureDigest,
      entrypoints: closure.entrypoints,
      mandatory: ['backend/package.json', 'backend/tsconfig.dlv3-scripts.json'],
    },
    sourceDelta: delta,
  };
  writeFileSync(
    join(sessionRoot, 'session', 'command-summary.json'),
    `${JSON.stringify(summary, null, 2)}\n`,
    'utf8',
  );

  const failures = records.filter((record) => record.exitCode !== 0);
  process.stdout.write(`Stage 7A command runner: commands=${records.length} failed=${failures.length}\n`);
  for (const failure of failures) {
    process.stderr.write(`the command ${failure.alias} exited ${failure.exitCode}\n`);
  }
  return failures.length === 0 ? 0 : 1;
}

process.exit(main());
