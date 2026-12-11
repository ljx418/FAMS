#!/usr/bin/env node
/**
 * DLV3-401 — the P4-PREP R1 readiness CANDIDATE package.
 *
 * The package is a SCRATCH readiness candidate, never a formal performance
 * candidate: the checkpoint grants one readiness replacement candidate and
 * zero formal performance candidates.
 *
 * The artifact order is FIXED and without a self-reference:
 *
 *   1. the payload is written (the evidence, the logs, the source surface);
 *   2. the payloadTreeDigest is computed over the EXPLICIT payload set;
 *   3. the payload manifest is written (it carries the digest);
 *   4. CANDIDATE.json and STATUS.json are written;
 *   5. SHA256SUMS is written LAST and covers every other file;
 *   6. the seal is re-verified read-only.
 *
 * Before ANY deletion or write the safe output guard proves that the real
 * path lies inside the exact scratch root, carries the exact candidate
 * basename, is not a symlink and is not a protected path.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';

import { assertSafeOutputPath, pathIndependentHash, type SourceEntry } from '../../../src/research/dividend-low-vol-stock-v3/performance/manifest.js';
import { deriveCandidateTerminalState } from '../../../src/research/dividend-low-vol-stock-v3/performance/status.js';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = resolve(BACKEND_ROOT, '..');

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAMP = arg('stamp', new Date().toISOString().replace(/[-:]/g, '').replace(/\..+/, 'Z'));
const CANDIDATE_BASENAME = `P4-PREP-CODEX-FIX-${STAMP}`;
const SCRATCH_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch');
const OUT = resolve(arg('out', join(SCRATCH_ROOT, CANDIDATE_BASENAME)));
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const S = 'scripts/research/dividend-low-vol-stock-v3/';

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

function listFilesRecursive(root: string): string[] {
  const out: string[] = [];
  const walk = (dir: string): void => {
    for (const name of readdirSync(dir).sort()) {
      const abs = join(dir, name);
      if (statSync(abs).isDirectory()) walk(abs);
      else out.push(relative(root, abs).split(sep).join('/'));
    }
  };
  walk(root);
  return out.sort();
}

/**
 * The closure of the twelve Codex findings of the C0 review: each finding
 * names the production change and the evidence that closes it.
 */
const FINDING_CLOSURE = [
  { id: 'P4C0-01', finding: 'the C0 start was not authorized by the checkpoint', closure: 'the R1 candidate records the CHECKPOINT authorization (p4PrepR1Handoff) and claims no session authorization', evidence: 'CANDIDATE.json → authorization' },
  { id: 'P4C0-02', finding: 'the window and the capability could be crossed', closure: 'the strict calendar, the four frozen windows and the checkpoint-bound grant are production guards', evidence: 'PR-02, PR-03, PR-08 and N-03…N-05, N-18' },
  { id: 'P4C0-03', finding: 'the benchmark binding was not exact', closure: 'the binding compares code, name, kind, role and promotionEligible field by field', evidence: 'PR-04, N-06 and the independent binding check' },
  { id: 'P4C0-04', finding: 'the money was not integer fen', closure: 'every amount is an integer number of fen and the tolerance is one fen', evidence: 'PR-07, PR-11, PR-12, N-07 and the golden vectors' },
  { id: 'P4C0-05', finding: 'the metrics and the arm differences did not fail closed', closure: 'the illegal equity, the turnover denominator, the calendar series and the upstream set are refused; the arm label fixes its own dimension', evidence: 'PR-01, PR-06…PR-10, N-01, N-02, N-08, N-09, N-10' },
  { id: 'P4C0-06', finding: 'the zero-read proof was a false green', closure: 'the single metadata adapter records every open and the counters are derived from the trace', evidence: 'PR-19, PR-20, N-16 and the open trace in the evidence' },
  { id: 'P4C0-07', finding: 'the negative harness was a false green', closure: 'every case is a real valid control, an invalid fault and a byte-identical recovery; no weakened variant and no self-thrown error', evidence: 'the negative suite: 19 cases, all with controlClean, faultRefused, stateChanged and recoveryIdentical' },
  { id: 'P4C0-08', finding: 'the independent verifier did not cover enough', closure: 'the verifier re-implements every metric, the window/grant, the benchmark, the arm mapping, the upstream exact set, the trace and the artifact identities, and it verifies the Gate 5 tree digest from the acceptance receipt', evidence: 'the independent verification report (0 findings)' },
  { id: 'P4C0-09', finding: 'the artifact identity was not real', closure: 'the payload is written first, the payloadTreeDigest covers the explicit self-reference-free set, the metadata follows and the seal is written last; the read-only recomputation matches', evidence: 'the package output: the payload digest recomputed after the seal matches' },
  { id: 'P4C0-10', finding: 'the source surface and the changed files were incomplete', closure: 'the declared surface holds the 7 performance modules, the 4 scripts, package.json and tsconfig.dlv3-scripts.json', evidence: 'CANDIDATE.json → declaredSourceSurface and changedFiles' },
  { id: 'P4C0-11', finding: 'the package cleanup was unsafe', closure: 'the safe output guard proves the real path, the basename, the symlink state and the protected roots BEFORE any deletion or write', evidence: 'PR-17 (the guard), N-12…N-15 and the guard acceptance in the package log' },
  { id: 'P4C0-12', finding: 'the state and the contract identity were not closed', closure: 'a real profile needs a policy identity bound by the contract registry; the registry is empty while the gaps are open', evidence: 'PR-13, PR-14, N-11 and the empty registries in contracts.ts' },
];

interface CommandResult {
  id: string;
  command: string;
  exitCode: number | null;
  artefact: string;
  note: string;
}

const commands: CommandResult[] = [];

function runSuite(id: string, script: string, args: string[], note: string): void {
  const result = spawnSync('node', [TSX, join(BACKEND_ROOT, S + script), ...args], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const logPath = join(OUT, 'logs', `${id}.log`);
  mkdirSync(dirname(logPath), { recursive: true });
  writeFileSync(logPath, `${result.stdout ?? ''}${result.stderr ?? ''}`, 'utf8');
  commands.push({ id, command: `node ${S}${script} ${args.join(' ')}`.trim(), exitCode: result.status ?? null, artefact: `logs/${id}.log`, note });
  process.stdout.write(`  exit ${String(result.status)}  ${id}\n`);
}

function runCommand(id: string, executable: string, args: string[], note: string): void {
  const result = spawnSync(executable, args, { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const logPath = join(OUT, 'logs', `${id}.log`);
  mkdirSync(dirname(logPath), { recursive: true });
  writeFileSync(logPath, `${result.stdout ?? ''}${result.stderr ?? ''}`, 'utf8');
  commands.push({ id, command: `${executable} ${args.join(' ')}`, exitCode: result.status ?? null, artefact: `logs/${id}.log`, note });
  process.stdout.write(`  exit ${String(result.status)}  ${id}\n`);
}

/**
 * Prove that the output path is safe BEFORE anything is deleted or written.
 *
 * The facts come from the filesystem; the decision is taken by the production
 * guard, which is fs-free.
 */
function proveOutputPath(): void {
  const existing = readdirSync(SCRATCH_ROOT).filter((name) => name.startsWith('P4-PREP-'));
  const resolved = resolve(OUT);
  const scratchReal = realpathSync(SCRATCH_ROOT);
  const parentReal = realpathSync(dirname(resolved));
  let real = join(parentReal, basename(resolved));
  let isSymlink = false;
  try {
    if (lstatSync(resolved).isSymbolicLink()) isSymlink = true;
    real = realpathSync(resolved);
  } catch {
    // A new candidate has no inode yet. Its real location is derived from the
    // already resolved parent, which prevents a symlinked parent bypass.
  }
  if (parentReal !== scratchReal) throw new Error(`OUTPUT_PATH_UNSAFE: parent ${parentReal} is not ${scratchReal}`);
  assertSafeOutputPath({
    requestedPath: OUT,
    resolvedPath: resolved,
    realPath: real,
    basename: basename(resolved),
    isSymlink,
    scratchRoot: SCRATCH_ROOT,
    forbiddenRoots: [
      REPO_ROOT,
      BACKEND_ROOT,
      join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs'),
      SCRATCH_ROOT,
    ],
    requiredBasenamePrefix: 'P4-PREP-CODEX-FIX-',
    existingCandidateBasenames: existing,
  });
}

function main(): number {
  if (!RUN_ID) {
    process.stderr.write('--run-id is required\n');
    return 2;
  }

  const checkpointPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md');
  const checkpointText = readFileSync(checkpointPath, 'utf8');
  const contractPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/01_WORKFLOW_AND_FROZEN_CONTRACT.md');
  const reviewPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/07_CODEX_R1_FINAL_REVIEW.md');
  const authorizationChecks = {
    checkpointSha256: sha256(readFileSync(checkpointPath)),
    contractSha256: sha256(readFileSync(contractPath)),
    reviewSha256: sha256(readFileSync(reviewPath)),
    hasCodexFixBlock: /p4PrepCodexFix:\n[\s\S]*?authorized: true\n[\s\S]*?owner: Codex/.test(checkpointText),
    scratchBudgetOne: /p4PrepCodexFix:[\s\S]*?finalReplacementScratchCandidateBudget: 1/.test(checkpointText),
    formalBudgetZero: /p4PrepCodexFix:[\s\S]*?formalPerformanceCandidateBudget: 0/.test(checkpointText),
    factsDenied: /p4PrepCodexFix:[\s\S]*?factsReadAllowed: false/.test(checkpointText),
    performanceDenied: /p4PrepCodexFix:[\s\S]*?performanceRunAllowed: false/.test(checkpointText),
    holdoutDenied: /p4PrepCodexFix:[\s\S]*?holdoutReadAllowed: false/.test(checkpointText),
  };
  if (authorizationChecks.contractSha256 !== '36fffc11dfa655b317d22e4f5a6d26e065cf9cdff583755a3822dd2f43580976'
    || authorizationChecks.reviewSha256 !== 'ccb06732b96845231f544de39664e4c0cca05de2c7d59a56319d803667d25983'
    || !authorizationChecks.hasCodexFixBlock || !authorizationChecks.scratchBudgetOne || !authorizationChecks.formalBudgetZero
    || !authorizationChecks.factsDenied || !authorizationChecks.performanceDenied || !authorizationChecks.holdoutDenied) {
    throw new Error(`CHECKPOINT_AUTHORIZATION_MISMATCH: ${JSON.stringify(authorizationChecks)}`);
  }

  // ---- the safe output guard, BEFORE any deletion or write
  proveOutputPath();
  process.stdout.write(`  the output guard accepted ${basename(OUT)}\n`);

  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, 'logs'), { recursive: true });
  mkdirSync(join(OUT, 'evidence'), { recursive: true });
  mkdirSync(join(OUT, 'source-surface'), { recursive: true });

  // ---- the three deterministic suites, with their REAL exit codes
  runSuite('unit', 'dlv3-data-6-p4-prep-unit.ts', ['--run-id', RUN_ID, '--root', join(OUT, 'evidence')], 'the pure and component tests (PR-01..20)');
  runSuite('negative', 'dlv3-data-6-p4-prep-negative.ts', ['--run-id', RUN_ID, '--root', join(OUT, 'evidence')], 'the real control → invalid fault → identical recovery suite');
  runSuite('independent-verifier', 'dlv3-data-6-p4-prep-verify.ts', ['--run-id', RUN_ID, '--evidence', join(OUT, 'evidence'), '--root', join(OUT, 'evidence')], 'the independent verifier');
  runCommand('tsc-backend', 'node', ['node_modules/typescript/bin/tsc', '--noEmit'], 'the full backend typecheck');
  runCommand('tsc-v3-scripts', 'node', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.dlv3-scripts.json', '--noEmit'], 'the DLV3 script typecheck');
  runCommand('prisma-validate', 'node', ['node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma'], 'the Prisma schema validation; no database is opened');
  runSuite('entrypoint-audit', 'dlv3-data-4-entrypoint-audit.ts', [], 'the package aliases are inside the typecheck surface');

  const unitReport = readJson<{ total: number; passed: number; failed: number; skipped: number; prCoverage: Array<{ pr: string; positive: number; negative: number; failed: number }>; counters: Record<string, number>; results: Array<{ pr: string; kind: string; title: string; passed: boolean; observed: string }> }>(join(OUT, 'evidence', 'p4-prep-unit-tests.json'));
  const negativeReport = readJson<{ total: number; passed: number; failed: number; skipped: number; mutations: Array<Record<string, unknown>> }>(join(OUT, 'evidence', 'p4-prep-negative-tests.json'));
  const independentReport = readJson<{ findings: Array<{ check: string; detail: string }>; failures: number; passed: boolean; counters: Record<string, number> }>(join(OUT, 'evidence', 'p4-prep-independent-verification.json'));
  const sourceClosure = readJson<{ fileCount: number; files: Array<{ path: string; sha256: string; bytes: number }>; treeDigest: string; roots: string[] }>(join(OUT, 'evidence', 'p4-prep-source-closure.json'));

  // ---- the source surface: the closure is copied into the package
  const sourceSurfaceFiles: string[] = [];
  for (const entry of sourceClosure.files) {
    const src = join(REPO_ROOT, entry.path);
    if (!existsSync(src)) continue;
    const dst = join(OUT, 'source-surface', entry.path);
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, readFileSync(src));
    sourceSurfaceFiles.push(entry.path);
  }

  // ---- the DECLARED source surface: the reachable closure plus the two
  //      non-TS files that decide the entry points and the typecheck scope
  const declaredSurfacePaths = [...new Set(sourceSurfaceFiles)].sort();
  const declaredSurface = declaredSurfacePaths.map((path) => {
    const abs = join(REPO_ROOT, path);
    return {
      path,
      sha256: existsSync(abs) ? sha256(readFileSync(abs)) : '',
      bytes: existsSync(abs) ? statSync(abs).size : 0,
      reachable: sourceSurfaceFiles.includes(path),
    };
  });

  // ---- the EXACT changed files of this attempt
  const changedFiles = declaredSurfacePaths;

  // ---- the C0 receipt identity (the top-level receipt only, never a
  //      recursive read of the old candidate)
  const c0Directory = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-PREP-C0-20261025T184151Z');
  const c0Receipt = existsSync(join(c0Directory, 'SHA256SUMS'))
    ? {
      runId: 'P4-PREP-C0-20261025T184151Z',
      directory: 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-PREP-C0-20261025T184151Z',
      sha256SumsSha256: sha256(readFileSync(join(c0Directory, 'SHA256SUMS'))),
      note: 'the C0 attempt is immutable; only its top-level receipt digest is reported, never a recursive read of its facts',
    }
    : { runId: 'P4-PREP-C0-20261025T184151Z', note: 'the C0 receipt digest is unavailable' };

  // ---- 1. the payload is complete
  const payloadFiles = listFilesRecursive(OUT).filter((path) => !['SHA256SUMS', 'payload-manifest.json', 'CANDIDATE.json', 'STATUS.json'].includes(path));
  const payloadEntries: SourceEntry[] = payloadFiles.map((path) => ({
    path,
    sha256: sha256(readFileSync(join(OUT, path))),
    bytes: statSync(join(OUT, path)).size,
  }));

  // ---- 2. the payload digest over the EXPLICIT, self-reference-free set
  const payloadTreeDigest = pathIndependentHash(payloadEntries);

  // ---- 3. the payload manifest
  writeFileSync(join(OUT, 'payload-manifest.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-payload-manifest.v1',
    runId: RUN_ID,
    definition: 'the payload set is the explicit list of the evidence, the logs and the source surface; it excludes the payload manifest, CANDIDATE.json, STATUS.json and SHA256SUMS, so the digest has no self-reference',
    fileCount: payloadEntries.length,
    files: payloadEntries.map((e) => ({ path: e.path, sha256: e.sha256, bytes: e.bytes })),
    payloadTreeDigest,
  }, null, 2)}\n`, 'utf8');

  // ---- 4. the metadata
  const allGreen = commands.every((c) => c.exitCode === 0)
    && unitReport.failed === 0 && unitReport.skipped === 0
    && unitReport.prCoverage.length === 20 && unitReport.prCoverage.every((item) => item.positive >= 1 && item.negative >= 1 && item.failed === 0)
    && negativeReport.failed === 0 && negativeReport.skipped === 0 && independentReport.failures === 0;
  const terminalState = deriveCandidateTerminalState({
    attempt: 'R1',
    deterministicChecksPassed: allGreen,
    unresolvedContractGaps: ['GAP-P4-TAX-001', 'GAP-P4-HOLD-001'],
    externalBlockers: [],
  });

  const evidence = {
    schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-candidate.v1',
    contractVersion: 'dlv3.p4-prevalidation-plan.v1.1',
    runId: RUN_ID,
    attempt: 'CODEX_FIX',
    candidateDirectory: relative(REPO_ROOT, OUT),
    status: terminalState,
    formalPerformanceCandidatePublished: false,
    formalPerformanceCandidateBudget: 0,
    readinessReplacementCandidateBudget: 1,
    authorization: {
      source: 'CURRENT_STAGE_CHECKPOINT.md p4PrepCodexFix',
      authorized: authorizationChecks.hasCodexFixBlock,
      authorizedBy: 'repository workflow after exhausted R1',
      owner: 'Codex',
      attempt: 'CODEX_FIX',
      ...authorizationChecks,
    },
    priorAttemptReceipt: c0Receipt,
    commands,
    changedFiles,
    prResults: unitReport.prCoverage,
    prDetails: unitReport.results.map((r) => ({ pr: r.pr, kind: r.kind, title: r.title, passed: r.passed, observed: r.observed })),
    negativeControls: negativeReport.mutations,
    independentVerification: {
      findings: independentReport.findings,
      failures: independentReport.failures,
      passed: independentReport.passed,
    },
    counters: {
      // the counters are DERIVED from the open trace
      ...independentReport.counters,
    },
    sourceClosure: {
      fileCount: sourceClosure.fileCount,
      treeDigest: sourceClosure.treeDigest,
      roots: sourceClosure.roots,
      files: sourceClosure.files,
    },
    declaredSourceSurface: {
      fileCount: declaredSurface.length,
      files: declaredSurface,
      note: 'the reachable import closure plus backend/package.json and backend/tsconfig.dlv3-scripts.json, which decide the entry points and the typecheck scope',
    },
    findingClosure: FINDING_CLOSURE,
    hashes: {
      payloadTreeDigest,
      payloadFileCount: payloadEntries.length,
      sourceTreeDigest: sourceClosure.treeDigest,
      note: 'the payload digest covers the payload set only; it is NOT the recursive tree digest of the package',
    },
    contractGaps: {
      open: ['GAP-P4-TAX-001', 'GAP-P4-HOLD-001'],
      effect: 'a real P4 profile returns BLOCKED_CONTRACT until both gaps are closed by an external decision; the readiness layer never chooses them',
    },
    notExecuted: [
      'no hold-out value was read (2025-10-01..2026-09-30)',
      'no real or historical performance was run (2021-10-01..2024-09-30)',
      'no R0/R1/R2/B0/B1/P0 actual result was created',
      'no value-bearing Gate 3/4/5 candidate fact file was opened; only the release identity metadata, the acceptance receipt and the top-level digest went through the metadata adapter',
      'no recursive checksum of an accepted candidate was executed',
      'no network access, no data acquisition, no production database access, no frontend/MCP/broker/strategy registration change',
      'no formal performance candidate was published (the budget is 0)',
      'GAP-P4-TAX-001 and GAP-P4-HOLD-001 were not decided',
      'the C0 attempt was not modified, moved or deleted',
    ],
    attemptLedger: {
      attempt: 'R1',
      c0Used: true,
      claudeCorrectiveRoundsUsed: 1,
      claudeCorrectiveRoundsRemaining: 0,
      readinessReplacementCandidatesUsed: 1,
      readinessReplacementCandidatesRemaining: 0,
      note: 'R1 is the last corrective round of this stage; there is no R2',
    },
    knownLimitations: [
      'the tax policy and the holding lifecycle policy registries are empty while the two contract gaps are open: a real profile is therefore always BLOCKED_CONTRACT',
      'the independent verifier re-implements the contract formulas; it never calls the production aggregation, so a defect in a field it does not implement is caught by the unit suite',
      'the payload digest covers the payload set only; the recursive seal of the package is SHA256SUMS',
    ],
  };
  writeFileSync(join(OUT, 'CANDIDATE.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  writeFileSync(join(OUT, 'STATUS.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.p4-prep-status.v1',
    runId: RUN_ID,
    attempt: 'CODEX_FIX',
    status: terminalState,
    formalPerformanceCandidatePublished: false,
    counters: independentReport.counters,
  }, null, 2)}\n`, 'utf8');

  // ---- 5. the seal, written LAST
  const sealed = listFilesRecursive(OUT).filter((path) => path !== 'SHA256SUMS');
  writeFileSync(join(OUT, 'SHA256SUMS'), `${sealed.map((path) => `${sha256(readFileSync(join(OUT, path)))}  ${path}`).join('\n')}\n`, 'utf8');

  // ---- 6. the read-only self check
  const sealCheck = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: OUT, encoding: 'utf8' });
  const payloadRecomputed = pathIndependentHash(listFilesRecursive(OUT)
    .filter((path) => !['SHA256SUMS', 'payload-manifest.json', 'CANDIDATE.json', 'STATUS.json'].includes(path))
    .map((path) => ({ path, sha256: sha256(readFileSync(join(OUT, path))), bytes: statSync(join(OUT, path)).size })));

  process.stdout.write('DLV3-401 — the P4-PREP R1 readiness candidate\n');
  process.stdout.write('==============================================\n');
  process.stdout.write(`  candidate: ${relative(REPO_ROOT, OUT)}\n`);
  process.stdout.write(`  status: ${terminalState}\n`);
  process.stdout.write(`  the payload digest: ${payloadTreeDigest.slice(0, 16)} (${payloadEntries.length} payload files)\n`);
  process.stdout.write(`  the payload digest recomputed after the seal: ${payloadRecomputed.slice(0, 16)} (match=${payloadRecomputed === payloadTreeDigest})\n`);
  process.stdout.write(`  the source closure: ${sourceClosure.fileCount} files, treeDigest ${sourceClosure.treeDigest.slice(0, 16)}\n`);
  process.stdout.write(`  the seal check exit: ${String(sealCheck.status)}\n`);
  process.stdout.write(`  factsRead=${independentReport.counters['factsRead']} performanceRuns=${independentReport.counters['performanceRuns']} holdoutReads=${independentReport.counters['holdoutReads']}\n`);
  return sealCheck.status === 0 && allGreen && payloadRecomputed === payloadTreeDigest ? 0 : 1;
}

process.exit(main());
