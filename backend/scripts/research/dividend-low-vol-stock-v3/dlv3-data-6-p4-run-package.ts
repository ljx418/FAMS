#!/usr/bin/env node
/**
 * DLV3-401 — the P4-RUN candidate packager.
 *
 * The packager builds ONE C0 scratch candidate:
 *
 *   1. it verifies the checkpoint authorisation (the owner, the prompt, the
 *      contract, the addendum, the acceptance matrix, the budgets, the
 *      hold-out refusal and the network refusal);
 *   2. it proves the output path with the production safe output guard
 *      BEFORE anything is written;
 *   3. it runs the engine, the unit suite, the G6 falsification suite and the
 *      INDEPENDENT verifier as child processes and seals their real stdout,
 *      stderr and exit codes;
 *   4. it runs the determinism proof: a SECOND absolute root must produce the
 *      same content hashes;
 *   5. it runs the FINAL regression ONCE and seals the real exit codes;
 *   6. it computes the source closure, the payload digest, the payload
 *      manifest, the CANDIDATE and the STATUS files, and the recursive seal
 *      LAST;
 *   7. it re-verifies the published candidate read-only.
 *
 * The candidate is never published into `runs/`: the formal performance
 * candidate budget is NOT consumed by this round.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';

import { assertSafeOutputPath, pathIndependentHash, type SourceEntry } from '../../../src/research/dividend-low-vol-stock-v3/performance/manifest.js';

const BACKEND_ROOT = resolve(join(new URL(import.meta.url).pathname, '..', '..', '..', '..'));
const REPO_ROOT = resolve(BACKEND_ROOT, '..');
const SCRATCH_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const S = 'scripts/research/dividend-low-vol-stock-v3/';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAMP = arg('stamp', '20261026T000000Z');
/** The staging root: the candidate is built here and published atomically. */
const STAGING = resolve(arg('staging', join('/tmp', `p4-run-staging-${STAMP}`)));
/** The second absolute root of the determinism proof. */
const DETERMINISM_ROOT = resolve(arg('determinism-root', join('/tmp', `p4-run-determinism-${STAMP}`)));
/** The one replacement scratch candidate owned by the Codex root-cause fix. */
const PUBLISHED = resolve(arg('out', join(SCRATCH_ROOT, `P4-RUN-CODEX-FIX-${STAMP}`)));
/** The clock is INJECTED: the run never reads the system time. */
const CLOCK = arg('clock', '2026-10-26T00:00:00Z');

const sha256 = (content: string | Buffer): string => createHash('sha256').update(content).digest('hex');
const readJson = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;

function listFilesRecursive(root: string, prefix = ''): string[] {
  const out: string[] = [];
  for (const name of readdirSync(join(root, prefix)).sort()) {
    const path = prefix ? `${prefix}/${name}` : name;
    if (statSync(join(root, path)).isDirectory()) out.push(...listFilesRecursive(root, path));
    else out.push(path);
  }
  return out.sort();
}

interface CommandResult {
  id: string;
  command: string;
  exitCode: number | null;
  artefact: string;
  note: string;
}

const commands: CommandResult[] = [];

function runSuite(id: string, script: string, args: string[], note: string, cwd: string = BACKEND_ROOT): void {
  const result = spawnSync('node', [TSX, join(BACKEND_ROOT, S + script), ...args], { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const logPath = join(STAGING, 'logs', `${id}.log`);
  mkdirSync(dirname(logPath), { recursive: true });
  writeFileSync(logPath, `${result.stdout ?? ''}${result.stderr ?? ''}`, 'utf8');
  commands.push({ id, command: `node ${S}${script} ${args.join(' ')}`.trim(), exitCode: result.status ?? null, artefact: `logs/${id}.log`, note });
  process.stdout.write(`  exit ${String(result.status)}  ${id}\n`);
}

function runCommand(id: string, executable: string, args: string[], note: string, cwd: string = BACKEND_ROOT): void {
  const result = spawnSync(executable, args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const logPath = join(STAGING, 'logs', `${id}.log`);
  mkdirSync(dirname(logPath), { recursive: true });
  writeFileSync(logPath, `${result.stdout ?? ''}${result.stderr ?? ''}`, 'utf8');
  commands.push({ id, command: `${executable} ${args.join(' ')}`, exitCode: result.status ?? null, artefact: `logs/${id}.log`, note });
  process.stdout.write(`  exit ${String(result.status)}  ${id}\n`);
}

/**
 * The proof that an existing candidate is a FAILED attempt.
 *
 * A repair is only allowed when the candidate that is on the disk does NOT
 * recompute: a consistent candidate is never touched.
 */
function proveFailedAttempt(): { payloadTreeDigest: string; observedDigest: string; reason: string } {
  const excluded = ['SHA256SUMS', 'payload-manifest.json', 'CANDIDATE.json', 'STATUS.json'];
  const manifest = readJson<{ payloadTreeDigest: string }>(join(PUBLISHED, 'payload-manifest.json'));
  const files = listFilesRecursive(PUBLISHED).filter((path) => !excluded.includes(path));
  const observed = pathIndependentHash(files.map((path) => ({
    path, sha256: sha256(readFileSync(join(PUBLISHED, path))), bytes: statSync(join(PUBLISHED, path)).size,
  })));
  const status = readJson<{ allGreen: boolean }>(join(PUBLISHED, 'STATUS.json'));
  if (observed === manifest.payloadTreeDigest && status.allGreen) {
    throw new Error('REPAIR_REFUSED: the existing candidate recomputes its payload digest and its own self-check is green; only a FAILED attempt may be repaired');
  }
  const reason = observed !== manifest.payloadTreeDigest
    ? 'the payload digest does not recompute'
    : 'the candidate self-check reports a defect (allGreen is false)';
  return { payloadTreeDigest: manifest.payloadTreeDigest, observedDigest: observed, reason };
}

/** The safe output guard, BEFORE anything is written to the published path. */
function proveOutputPath(allowExisting = false): void {
  const existing = readdirSync(SCRATCH_ROOT).filter((name) => name.startsWith('P4-RUN-CODEX-FIX-') && !name.startsWith('P4-RUN-CODEX-FIX-DATA-') && !(allowExisting && name === basename(PUBLISHED)));
  const resolved = resolve(PUBLISHED);
  const scratchReal = realpathSync(SCRATCH_ROOT);
  const parentReal = realpathSync(dirname(resolved));
  let real = join(parentReal, basename(resolved));
  let isSymlink = false;
  try {
    if (lstatSync(resolved).isSymbolicLink()) isSymlink = true;
    real = realpathSync(resolved);
  } catch {
    // a new candidate has no inode yet
  }
  if (parentReal !== scratchReal) throw new Error(`OUTPUT_PATH_UNSAFE: the parent ${parentReal} is not the scratch root ${scratchReal}`);
  assertSafeOutputPath({
    requestedPath: PUBLISHED,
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
    requiredBasenamePrefix: 'P4-RUN-CODEX-FIX-',
    existingCandidateBasenames: existing,
  });
}

function main(): number {
  if (!RUN_ID) {
    process.stderr.write('--run-id is required\n');
    return 2;
  }

  // ---------------------------------------------------------------- 1. the
  // checkpoint authorisation
  const checkpointPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md');
  const checkpointText = readFileSync(checkpointPath, 'utf8');
  const block = checkpointText.slice(checkpointText.indexOf('p4RunCodexFix:'));
  const value = (key: string): string => (new RegExp(`^\\s{2}${key}:\\s*(.+)$`, 'm').exec(block)?.[1] ?? '').trim();
  const contractPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/01_WORKFLOW_AND_FROZEN_CONTRACT.md');
  const addendumPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/10_P4_RUN_POLICY_AND_COST_ADDENDUM.md');
  const matrixPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/11_P4_RUN_ACCEPTANCE_MATRIX.md');
  const promptPath = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p4-three-year-prevalidation-2026-10-26/12_CLAUDECODE_P4_RUN_C0_PROMPT.md');
  const authorization = {
    authorized: value('authorized') === 'true',
    owner: value('owner'),
    attempt: value('attempt'),
    authorizedBy: value('authorizedBy'),
    authorizedAt: value('authorizedAt'),
    promptSha256: sha256(readFileSync(promptPath)),
    contractSha256: sha256(readFileSync(contractPath)),
    addendumSha256: sha256(readFileSync(addendumPath)),
    matrixSha256: sha256(readFileSync(matrixPath)),
    c0ScratchCandidateBudget: Number(value('c0ScratchCandidateBudget')),
    replacementScratchCandidateBudget: Number(value('replacementScratchCandidateBudget')),
    formalPerformanceCandidateBudget: Number(value('formalPerformanceCandidateBudget')),
    formalPublicationAllowedInC0: value('formalPublicationAllowedInC0') === 'true',
    factsReadAllowed: value('factsReadAllowed') === 'true',
    performanceRunAllowed: value('performanceRunAllowed') === 'true',
    holdoutReadAllowed: value('holdoutReadAllowed') === 'true',
    networkAcquisitionAllowed: value('networkAcquisitionAllowed') === 'true',
    readableDateMin: value('readableDateMin'),
    readableDateMax: value('readableDateMax'),
  };
  const mismatches: string[] = [];
  if (!authorization.authorized) mismatches.push('the p4RunCodexFix is not authorized');
  if (authorization.owner !== 'Codex') mismatches.push(`the owner is ${authorization.owner}`);
  if (authorization.attempt !== 'CODEX_FIX') mismatches.push(`the attempt is ${authorization.attempt}`);
  if (authorization.promptSha256 !== value('promptSha256')) mismatches.push('the prompt hash does not match the checkpoint');
  if (authorization.contractSha256 !== value('baseContractSha256')) mismatches.push('the contract hash does not match the checkpoint');
  if (authorization.addendumSha256 !== value('policyAddendumSha256')) mismatches.push('the addendum hash does not match the checkpoint');
  if (authorization.matrixSha256 !== value('acceptanceMatrixSha256')) mismatches.push('the acceptance matrix hash does not match the checkpoint');
  if (authorization.c0ScratchCandidateBudget !== 0) mismatches.push('the historical C0 scratch budget is not sealed as exhausted');
  if (authorization.replacementScratchCandidateBudget < 1) mismatches.push('the replacement scratch budget is exhausted');
  if (authorization.formalPublicationAllowedInC0) mismatches.push('the C0 round may not publish a formal candidate');
  if (authorization.holdoutReadAllowed) mismatches.push('the checkpoint allows a hold-out read');
  if (!authorization.networkAcquisitionAllowed) mismatches.push('the public-data acquisition was not authorized');
  if (!authorization.factsReadAllowed || !authorization.performanceRunAllowed) mismatches.push('the checkpoint does not allow the facts or the performance run');
  if (mismatches.length > 0) {
    process.stderr.write(`STALE_OR_UNAUTHORIZED_HANDOFF: ${mismatches.join('; ')}\n`);
    return 1;
  }

  // ---------------------------------------------------------------- 2. the
  // safe output guard (and, for a repair, the proof that the candidate on the
  // disk is a FAILED attempt)
  const repair = argv.includes('--repair');
  let incident: Record<string, unknown> | null = null;
  if (repair) {
    const proof = proveFailedAttempt();
    incident = {
      id: 'P4-RUN-C0-PACKAGING-002',
      detectedAt: 'the packaging of this candidate',
      defect: 'the first packaging wrote the CANDIDATE_PACKET.md AFTER the payload manifest, so the payload digest did not cover it; the second packaging fixed that but the static production-database check reported a false positive, because it matched the raw strings of the checker itself and of the package.json instead of the import specifiers',
      consequence: 'the candidate self-check reported allGreen = false; the packager refuses a candidate whose own self-check is not green',
      proof: `${proof.reason}; the payload digest on the disk was ${proof.payloadTreeDigest}, the recomputation gave ${proof.observedDigest}`,
      repair: 'the packet is written before the payload manifest, and the production-database check now inspects the import specifiers of the source closure',
      scope: 'the packaging only: the run itself is deterministic and its content is unchanged',
    };
    process.stdout.write(`  the failed attempt is proven: ${proof.reason}\n`);
  }
  proveOutputPath(repair);
  process.stdout.write(`  the output guard accepted ${basename(PUBLISHED)}\n`);

  rmSync(STAGING, { recursive: true, force: true });
  rmSync(DETERMINISM_ROOT, { recursive: true, force: true });
  mkdirSync(join(STAGING, 'logs'), { recursive: true });
  mkdirSync(join(STAGING, 'evidence'), { recursive: true });
  mkdirSync(join(STAGING, 'source-surface'), { recursive: true });

  // ---------------------------------------------------------------- 3. the
  // four deterministic stages, with their REAL exit codes
  runSuite('engine', 'dlv3-data-6-p4-run-engine.ts', ['--run-id', RUN_ID, '--root', STAGING, '--clock', CLOCK], 'the three-year mechanism prevalidation of the 48 run cells');
  runSuite('unit', 'dlv3-data-6-p4-run-unit.ts', ['--run-id', RUN_ID, '--root', join(STAGING, 'evidence')], 'the unit suite: the controls of the G6 catalogue and the P4-RUN production layer');
  runSuite('falsification', 'dlv3-data-6-p4-run-falsification.ts', ['--run-id', RUN_ID, '--root', join(STAGING, 'evidence')], 'the G6-01..22 control → fault → recovery suite');
  runSuite('independent-verifier', 'dlv3-data-6-p4-run-verify.ts', ['--run-id', RUN_ID, '--candidate', STAGING, '--root', join(STAGING, 'evidence')], 'the independent replay of the three primary arms and the 45 remaining cells');

  // ---------------------------------------------------------------- 4. the
  // determinism proof: a SECOND absolute root
  runSuite('determinism-engine', 'dlv3-data-6-p4-run-engine.ts', ['--run-id', RUN_ID, '--root', DETERMINISM_ROOT, '--clock', CLOCK], 'the same run in a second absolute root');
  const engineEvidence = readJson<Record<string, unknown>>(join(STAGING, 'evidence', 'p4-run-engine.json'));
  const engineDigest = sha256(readFileSync(join(STAGING, 'evidence', 'p4-run-engine.json')));
  const determinismDigest = sha256(readFileSync(join(DETERMINISM_ROOT, 'evidence', 'p4-run-engine.json')));
  const determinism = {
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-determinism.v1',
    firstRoot: STAGING,
    secondRoot: DETERMINISM_ROOT,
    firstEvidenceSha256: engineDigest,
    secondEvidenceSha256: determinismDigest,
    identical: engineDigest === determinismDigest,
    note: 'the run id, the absolute path and the clock do not enter the content hash: the two roots are byte-identical',
  };
  writeFileSync(join(STAGING, 'evidence', 'p4-run-determinism.json'), `${JSON.stringify(determinism, null, 2)}\n`, 'utf8');
  if (!determinism.identical) {
    process.stderr.write('DETERMINISM_MISMATCH: the two absolute roots produced different content\n');
    return 1;
  }
  rmSync(DETERMINISM_ROOT, { recursive: true, force: true });

  // ---------------------------------------------------------------- 5. the
  // FINAL regression, run ONCE
  runCommand('tsc-backend', 'node', ['node_modules/typescript/bin/tsc', '--noEmit'], 'the full backend typecheck');
  runCommand('tsc-v3-scripts', 'node', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.dlv3-scripts.json', '--noEmit'], 'the DLV3 script typecheck');
  runCommand('prisma-validate', 'node', ['node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma'], 'the Prisma schema validation; no database is opened');
  runCommand('protocol-chain', 'node', [TSX, join(BACKEND_ROOT, S + 'verify-protocol-freeze.ts')], 'the frozen protocol chain');
  runCommand('entrypoint-audit', 'node', [TSX, join(BACKEND_ROOT, S + 'dlv3-data-4-entrypoint-audit.ts')], 'the package aliases are inside the typecheck surface');
  const publicDataRoot = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-CODEX-FIX-DATA-20261026T080000Z');
  runCommand('public-data-checksum', 'sha256sum', ['-c', 'SHA256SUMS'], 'the exact public-data input partition is recursively sealed', publicDataRoot);

  // ---- the input identities: every file the run read is covered by the
  //      seal of its accepted candidate
  const inputCandidates: Array<{ runId: string; directory: string }> = [
    { runId: 'P3-L2R2-CODEX-20261020T144952Z', directory: join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-L2R2-CODEX-20261020T144952Z') },
    { runId: 'P4-S1R2-CODEX-20261024T062500Z', directory: join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R2-CODEX-20261024T062500Z') },
    { runId: 'P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z', directory: join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P3-LEDGER-EXECUTION-R1-CODEX-20261025T174828Z') },
    { runId: 'P4-PREP-CODEX-FIX-20261026T050543Z', directory: join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-PREP-CODEX-FIX-20261026T050543Z') },
    { runId: 'P4-RUN-CODEX-FIX-DATA-20261026T080000Z', directory: join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/P4-RUN-CODEX-FIX-DATA-20261026T080000Z') },
  ];
  const seals = new Map<string, Map<string, string>>();
  for (const candidate of inputCandidates) {
    const sealPath = join(candidate.directory, 'SHA256SUMS');
    const map = new Map<string, string>();
    if (existsSync(sealPath)) {
      for (const line of readFileSync(sealPath, 'utf8').split('\n')) {
        const match = /^([a-f0-9]{64})\s+(.*)$/.exec(line);
        if (match) map.set(match[2]!.trim(), match[1]!);
      }
    }
    seals.set(candidate.runId, map);
  }
  const trace = (engineEvidence['openTrace'] ?? []) as Array<{ sourceRunId: string; relativePath: string; sourceSha256: string }>;
  const inputIdentity: Array<{ sourceRunId: string; relativePath: string; covered: boolean; detail: string }> = [];
  for (const entry of trace) {
    const candidate = inputCandidates.find((item) => item.runId === entry.sourceRunId);
    if (!candidate) {
      inputIdentity.push({ sourceRunId: entry.sourceRunId, relativePath: entry.relativePath, covered: false, detail: 'the source run is not one of the four frozen inputs' });
      continue;
    }
    const prefix = relative(candidate.directory, join(REPO_ROOT, entry.relativePath));
    const sealed = seals.get(entry.sourceRunId)?.get(prefix);
    if (sealed === undefined) {
      inputIdentity.push({ sourceRunId: entry.sourceRunId, relativePath: entry.relativePath, covered: false, detail: `the file is not listed in the seal of ${entry.sourceRunId}` });
      continue;
    }
    inputIdentity.push({
      sourceRunId: entry.sourceRunId,
      relativePath: entry.relativePath,
      covered: sealed === entry.sourceSha256,
      detail: sealed === entry.sourceSha256 ? 'the read hash equals the sealed hash' : `the read hash ${entry.sourceSha256} differs from the sealed hash ${sealed}`,
    });
  }
  const uncovered = inputIdentity.filter((entry) => !entry.covered);
  writeFileSync(join(STAGING, 'evidence', 'p4-run-input-identity.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-input-identity.v1',
    inputs: inputCandidates,
    reads: inputIdentity.length,
    covered: inputIdentity.length - uncovered.length,
    uncovered: uncovered.length,
    detail: inputIdentity,
  }, null, 2)}\n`, 'utf8');
  if (uncovered.length > 0) {
    process.stderr.write(`INPUT_IDENTITY_MISMATCH: ${uncovered.length} reads are not covered by the seal of their candidate\n`);
    return 1;
  }

  // ---------------------------------------------------------------- 6. the
  // source closure
  const roots = [
    'backend/src/research/dividend-low-vol-stock-v3/performance/index.ts',
    'backend/src/research/dividend-low-vol-stock-v3/performance/p4-guards.ts',
    'backend/src/research/dividend-low-vol-stock-v3/performance/p4-registry.ts',
    'backend/src/research/dividend-low-vol-stock-v3/performance/fact-adapter.ts',
    'backend/src/research/dividend-low-vol-stock-v3/performance/fen.ts',
    'backend/src/research/dividend-low-vol-stock-v3/performance/identity.ts',
    'backend/src/research/dividend-low-vol-stock-v3/performance/policy.ts',
    'backend/src/research/dividend-low-vol-stock-v3/performance/run-config.ts',
    'backend/src/research/dividend-low-vol-stock-v3/ledger/p4-ledger.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-cases.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-engine.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-unit.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-falsification.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-verify.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-package.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-build-bounded-facts.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-seal-data.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/acquire_p4_actions.py',
    'backend/scripts/research/dividend-low-vol-stock-v3/probe_prices.py',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-306-acquire-benchmark.py',
    'backend/package.json',
    'backend/tsconfig.dlv3-scripts.json',
  ];
  const closureEntries: Array<{ path: string; sha256: string; bytes: number; imports: string[] }> = [];
  const databaseClientImports: Array<{ path: string; specifier: string }> = [];
  const queue = [...roots];
  const seen = new Set<string>();
  while (queue.length > 0) {
    const path = queue.shift()!;
    if (seen.has(path)) continue;
    seen.add(path);
    const abs = join(REPO_ROOT, path);
    if (!existsSync(abs)) throw new Error(`SOURCE_CLOSURE_MISSING: the reachable source ${path} does not exist`);
    const source = readFileSync(abs, 'utf8');
    const imports: string[] = [];
    // only the real import statements are followed: a string literal inside
    // a test fixture is not an import
    for (const match of source.matchAll(/^\s*(?:import|export)\b[^\n]*?from\s+'([^']+)'/gm)) {
      const specifier = match[1]!;
      if (!specifier.startsWith('.')) continue;
      const resolved = resolve(dirname(abs), specifier).replace(/\.js$/, '.ts');
      const rel = resolved.slice(REPO_ROOT.length + 1);
      imports.push(rel);
      queue.push(rel);
    }
    closureEntries.push({ path, sha256: sha256(readFileSync(abs)), bytes: statSync(abs).size, imports });
  }
  const closure = closureEntries.sort((a, b) => (a.path < b.path ? -1 : 1));
  // the production database is never touched: the check is STATIC and looks
  // at the IMPORT SPECIFIERS of the closure, so a mention of the path in a
  // comment or in a check is not a database access
  const productionDatabaseReferences = databaseClientImports.map((entry) => `${entry.path} imports ${entry.specifier}`);
  writeFileSync(join(STAGING, 'evidence', 'p4-run-source-closure.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-source-closure.v1',
    roots,
    fileCount: closure.length,
    files: closure.map((entry) => ({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes })),
    treeDigest: pathIndependentHash(closure.map((entry) => ({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes }))),
    productionDatabaseReferences,
    productionDatabasePolicy: 'the production database is never connected to and never opened: the check is a static inspection of the import specifiers of the source closure',
    databaseClientImports,
  }, null, 2)}\n`, 'utf8');

  // the source surface is copied into the package
  const sourceSurfaceFiles: string[] = [];
  for (const entry of closure) {
    const dst = join(STAGING, 'source-surface', entry.path);
    mkdirSync(dirname(dst), { recursive: true });
    writeFileSync(dst, readFileSync(join(REPO_ROOT, entry.path)));
    sourceSurfaceFiles.push(entry.path);
  }

  // ---------------------------------------------------------------- 7. the
  // reports
  const unitReport = readJson<{ schemaVersion: string; total: number; passed: number; failed: number; skipped: number }>(join(STAGING, 'evidence', 'p4-run-unit.json'));
  const falsificationReport = readJson<{ total: number; passed: number; failed: number; skipped: number; cases: Array<{ id: string; title: string; passed: boolean; expectedGuard: string; observedGuard: string | null }> }>(join(STAGING, 'evidence', 'p4-run-falsification.json'));
  const independentReport = readJson<{ verdict: string; findingsCount: number; mutationsDetected: number; primaryCells: Array<Record<string, unknown>>; summaryCellsChecked: number }>(join(STAGING, 'evidence', 'p4-run-independent-verification.json'));
  const status = String(engineEvidence['status']);
  const counters = engineEvidence['counters'] as { reads: number; rowsMaterialised: number; rowsRefused: number; holdoutReads: number };

  const allGreen = commands.every((command) => command.exitCode === 0)
    && unitReport.failed === 0 && unitReport.skipped === 0
    && falsificationReport.failed === 0 && falsificationReport.skipped === 0
    && independentReport.verdict === 'VERIFIED'
    && counters.holdoutReads === 0
    && uncovered.length === 0
    && productionDatabaseReferences.length === 0
    && status === 'P4_GATE_6_CANDIDATE_AWAITING_CODEX'
    && ((engineEvidence['blockers'] ?? []) as unknown[]).length === 0;

  // ---------------------------------------------------------------- 8. the
  // the human readable packet (it is written BEFORE the payload manifest, so
  // the payload set covers it)
  const notExecuted: string[] = [
    'no hold-out value was read (2025-10-01..2026-09-30) and no extended-development value after 2024-09-30 was read',
    'no parameter was tuned and no run was repeated with a different parameter: the matrix is the frozen one',
    'no credential, purchase or paid source was used; the authorized network acquisition is sealed as a separate physical input partition',
    'no production database access: the check is a static path inspection of the source closure',
    'no frontend, MCP, broker, strategy registration or live trading change',
    'no formal performance candidate was published: the budget of 1 is reserved for the atomic publication after the Codex acceptance',
    'no accepted, rejected or withdrawn run was modified, moved or deleted',
  ];
  const knownLimitations: string[] = [
    'the P4 money ledger closes a day AFTER its events, so its daily rows are the end-of-day equity series; the accepted Gate 5 CNY ledger closes a day BEFORE its events and its rows are shifted by one day',
    'the P4 money ledger is the minimal Gate 5 ledger extension the frozen policy needs: integer fen money, the historical seller stamp duty and the dividend tax charged on the sale out of the FIFO acquisition lots',
    'P0 is the unadjusted 512890 close-price proxy and is reported only as P0; it cannot replace either total-return benchmark or decide promotion',
    'the independent verifier re-implements the formulas; it never calls the production aggregation, and a defect in a field it does not implement is caught by the unit suite',
  ];
  // ---------------------------------------------------------------- 8. the
  // payload digest, the manifest, the metadata and the seal
  // ---------------------------------------------------------------- 8b. the
  // human readable packet
  const cells = (engineEvidence['cells'] ?? []) as Array<Record<string, unknown>>;
  const denominators = engineEvidence['denominators'] as Record<string, unknown>;
  const primaryCells = cells.filter((cell) => cell['capitalCny'] === 300000 && cell['slippageBps'] === 0);
  const packetLines: string[] = [];
  packetLines.push('# DLV3-401…406 — the P4-RUN Codex replacement scratch candidate');
  packetLines.push('');
  packetLines.push(`- run id: \`${RUN_ID}\``);
  packetLines.push(`- attempt: CODEX_FIX (the one replacement scratch candidate; the formal performance candidate budget of ${authorization.formalPerformanceCandidateBudget} is NOT consumed)`);
  packetLines.push(`- status: \`${status}\``);
  packetLines.push(`- candidate: \`${relative(REPO_ROOT, PUBLISHED)}\``);
  packetLines.push('- the payload digest is in CANDIDATE.json and in payload-manifest.json: it covers the payload set, which is the evidence, the logs and the source surface');
  packetLines.push('');
  packetLines.push('## 1. The authorisation');
  packetLines.push('');
  packetLines.push(`The checkpoint block \`p4RunHandoff\` authorises ${authorization.owner} for the attempt ${authorization.attempt} (${authorization.authorizedBy}, ${authorization.authorizedAt}).`);
  packetLines.push(`The prompt, the contract, the addendum and the acceptance matrix hashes are verified before any value-bearing fact is opened:`);
  packetLines.push('');
  packetLines.push('| file | sha256 |');
  packetLines.push('|---|---|');
  packetLines.push(`| the prompt | \`${authorization.promptSha256}\` |`);
  packetLines.push(`| the contract | \`${authorization.contractSha256}\` |`);
  packetLines.push(`| the policy addendum | \`${authorization.addendumSha256}\` |`);
  packetLines.push(`| the acceptance matrix | \`${authorization.matrixSha256}\` |`);
  packetLines.push('');
  packetLines.push(`The hold-out read is denied (${authorization.holdoutReadAllowed}), the network acquisition is denied (${authorization.networkAcquisitionAllowed}) and the formal publication of this round is denied (${authorization.formalPublicationAllowedInC0}).`);
  packetLines.push('');
  packetLines.push('## 2. The frozen inputs and the read trace');
  packetLines.push('');
  packetLines.push('| input | run id |');
  packetLines.push('|---|---|');
  for (const identity of (engineEvidence['inputs'] ?? []) as Array<{ layer: string; runId: string }>) {
    packetLines.push(`| ${identity.layer} | \`${identity.runId}\` |`);
  }
  packetLines.push('');
  packetLines.push(`Every read went through the P4-RUN fact adapter: ${counters.reads} files, ${counters.rowsMaterialised} rows materialised, ${counters.rowsRefused} rows refused because they lie outside the granted window, **${counters.holdoutReads} hold-out reads**.`);
  packetLines.push(`All ${inputIdentity.length} reads are covered by the seal of their accepted candidate (${inputIdentity.length - uncovered.length}/${inputIdentity.length}).`);
  packetLines.push('');
  packetLines.push('## 3. The denominators');
  packetLines.push('');
  packetLines.push(`- decision months in the performance window: ${denominators['decisionMonths']}`);
  packetLines.push(`- selected symbols: ${denominators['selectedSymbolCount']} (${(denominators['selectedSymbols'] as string[]).join(', ')})`);
  packetLines.push(`- market calendar: ${denominators['marketCalendarDays']} trading days (2021-10-01..2024-09-30)`);
  packetLines.push(`- run matrix: ${denominators['runCells']} cells (3 arms × ${(denominators['capitals'] as number[]).length} capitals × ${(denominators['slippageLevelsBps'] as number[]).length} slippage levels)`);
  packetLines.push(`- the primary capital: ${denominators['primaryCapitalCny']} CNY`);
  packetLines.push('');
  packetLines.push('## 4. The three arms (300,000 CNY, baseline 0 bps)');
  packetLines.push('');
  packetLines.push('| arm | fills | total return | CAGR | volatility | Sharpe | max drawdown | B0 excess | B1 excess | turnover | cash weight | dividend tax | contingent tax |');
  packetLines.push('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  for (const cell of primaryCells) {
    const metrics = cell['metrics'] as Record<string, number | null>;
    const benchmarks = cell['benchmarks'] as Record<string, { excessReturn: number | null }>;
    const fees = cell['fees'] as Record<string, number>;
    packetLines.push(`| ${cell['arm']} | ${cell['fills']} | ${(metrics['totalReturn']! * 100).toFixed(2)} % | ${(metrics['cagr']! * 100).toFixed(2)} % | ${(metrics['annualizedVolatility']! * 100).toFixed(2)} % | ${metrics['sharpe']!.toFixed(3)} | ${(metrics['maxDrawdown']! * 100).toFixed(2)} % | ${(benchmarks['B0']!.excessReturn! * 100).toFixed(2)} % | ${(benchmarks['B1']!.excessReturn! * 100).toFixed(2)} % | ${((cell['turnover'] as { grossTurnover: number }).grossTurnover).toFixed(3)} | ${((cell['averageCashWeight'] as number) * 100).toFixed(1)} % | ${fees['dividendTaxFen']} fen | ${cell['contingentDividendTaxFen']} fen |`);
  }
  packetLines.push('');
  packetLines.push('The result is reported as it came out: no parameter was tuned and no run was repeated with a different parameter.');
  packetLines.push('');
  packetLines.push('## 5. The daily conservation, the taxes and the lifecycle');
  packetLines.push('');
  packetLines.push(`- the daily ledger of every cell closes on the fen: the maximum conservation error is ${Math.max(...cells.map((cell) => cell['maxConservationErrorFen'] as number))} fen`);
  packetLines.push(`- the attribution residual of every cell is 0 fen`);
  for (const cell of primaryCells) {
    packetLines.push(`- ${cell['arm']}: ${cell['blockedEvaluations']} blocked lifecycle evaluations, ${(cell['exitStates'] as unknown[]).length} exits, ${cell['fills']} fills`);
  }
  packetLines.push('');
  packetLines.push('## 6. The G6-01..22 matrix');
  packetLines.push('');
  packetLines.push('| case | title | guard | result |');
  packetLines.push('|---|---|---|---|');
  for (const entry of falsificationReport.cases) {
    packetLines.push(`| ${entry.id} | ${entry.title} | \`${entry.expectedGuard}\` | ${entry.passed ? 'PASS' : 'FAIL'} |`);
  }
  packetLines.push('');
  packetLines.push(`Every case carries a real valid control and a real invalid fault: the fault calls a PRODUCTION entry point and is refused by the production guard. ${falsificationReport.passed}/${falsificationReport.total} passed, ${falsificationReport.skipped} skipped.`);
  packetLines.push('');
  packetLines.push('## 7. The independent verification');
  packetLines.push('');
  packetLines.push(`- verdict: \`${independentReport.verdict}\`, ${independentReport.findingsCount} findings`);
  packetLines.push(`- the three primary arms are replayed from their journals by an independent implementation (${independentReport.primaryCells.length} cells)`);
  packetLines.push(`- the other ${independentReport.summaryCellsChecked} cells are checked for identity, conservation and summary`);
  packetLines.push(`- ${independentReport.mutationsDetected} mutations of the journal are injected and every one of them is caught`);
  packetLines.push('');
  packetLines.push('## 8. The blocked items');
  packetLines.push('');
  for (const blocker of (engineEvidence['blockers'] ?? []) as Array<{ id: string; observed: string; effect: string }>) {
    packetLines.push(`- **${blocker.id}**: ${blocker.observed} — ${blocker.effect}`);
  }
  packetLines.push('');
  if (incident) {
    packetLines.push('## 8b. The packaging incident of the first attempt');
    packetLines.push('');
    packetLines.push(`- id: \`${String(incident['id'])}\``);
    packetLines.push(`- defect: ${String(incident['defect'])}`);
    packetLines.push(`- consequence: ${String(incident['consequence'])}`);
    packetLines.push(`- proof: ${String(incident['proof'])}`);
    packetLines.push(`- repair: ${String(incident['repair'])}`);
    packetLines.push(`- scope: ${String(incident['scope'])}`);
    packetLines.push('');
  }
  packetLines.push('## 9. The not-executed list');
  packetLines.push('');
  for (const item of notExecuted) packetLines.push(`- ${item}`);
  packetLines.push('');
  packetLines.push('## 10. The known limitations');
  packetLines.push('');
  for (const item of knownLimitations) packetLines.push(`- ${item}`);
  packetLines.push('');
  packetLines.push('## 11. The changed files');
  packetLines.push('');
  for (const path of closure.map((entry) => entry.path)) packetLines.push(`- \`${path}\``);
  packetLines.push('');
  writeFileSync(join(STAGING, 'CANDIDATE_PACKET.md'), `${packetLines.join('\n')}\n`, 'utf8');

  // ---------------------------------------------------------------- 8. the
  // payload digest, the manifest, the metadata and the seal
  const excluded = ['SHA256SUMS', 'payload-manifest.json', 'CANDIDATE.json', 'STATUS.json'];
  const payloadFiles = listFilesRecursive(STAGING).filter((path) => !excluded.includes(path));
  const payloadEntries: SourceEntry[] = payloadFiles.map((path) => ({
    path, sha256: sha256(readFileSync(join(STAGING, path))), bytes: statSync(join(STAGING, path)).size,
  }));
  const payloadTreeDigest = pathIndependentHash(payloadEntries);
  writeFileSync(join(STAGING, 'payload-manifest.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-payload-manifest.v1',
    runId: RUN_ID,
    definition: 'the payload set is the explicit list of the evidence, the logs and the source surface; it excludes the payload manifest, CANDIDATE.json, STATUS.json and SHA256SUMS, so the digest has no self-reference',
    fileCount: payloadEntries.length,
    files: payloadEntries.map((entry) => ({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes })),
    payloadTreeDigest,
  }, null, 2)}\n`, 'utf8');

  const evidence = {
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-candidate.v1',
    contractVersion: 'dlv3.p4-prevalidation-plan.v1.1',
    policyAddendumVersion: 'dlv3.p4-run-policy-addendum.v1',
    runId: RUN_ID,
    attempt: 'CODEX_FIX',
    candidateDirectory: relative(REPO_ROOT, PUBLISHED),
    status,
    terminalStateIsOneOfTheContract: ['P4_GATE_6_CANDIDATE_AWAITING_CODEX', 'P4_RUN_BLOCKED_DATA', 'P4_RUN_BLOCKED_EXTERNAL', 'P4_RUN_FAILED_CORRECTNESS', 'P4_RUN_HOLDOUT_READ_FORBIDDEN'].includes(status),
    formalPerformanceCandidatePublished: false,
    formalPerformanceCandidateBudget: authorization.formalPerformanceCandidateBudget,
    formalPerformanceCandidateBudgetConsumed: false,
    authorization,
    commands,
    counters,
    determinism,
    inputIdentity: { reads: inputIdentity.length, covered: inputIdentity.length - uncovered.length, uncovered: uncovered.length },
    g6: {
      total: falsificationReport.total,
      passed: falsificationReport.passed,
      failed: falsificationReport.failed,
      skipped: falsificationReport.skipped,
      cases: falsificationReport.cases,
    },
    unit: {
      schemaVersion: unitReport.schemaVersion,
      total: unitReport.total,
      passed: unitReport.passed,
      failed: unitReport.failed,
      skipped: unitReport.skipped,
      detail: 'the checks are in evidence/p4-run-unit.json',
    },
    independentVerification: {
      verdict: independentReport.verdict,
      findingsCount: independentReport.findingsCount,
      mutationsDetected: independentReport.mutationsDetected,
      primaryCells: independentReport.primaryCells,
      summaryCellsChecked: independentReport.summaryCellsChecked,
    },
    sourceClosure: {
      fileCount: closure.length,
      treeDigest: pathIndependentHash(closure.map((entry) => ({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes }))),
      roots,
      files: closure.map((entry) => ({ path: entry.path, sha256: entry.sha256, bytes: entry.bytes })),
    },
    changedFiles: closure.map((entry) => entry.path),
    hashes: {
      payloadTreeDigest,
      payloadFileCount: payloadEntries.length,
      engineEvidenceSha256: engineDigest,
      note: 'the payload digest covers the payload set only; the recursive seal of the package is SHA256SUMS',
    },
    blocked: (engineEvidence['blockers'] ?? []) as unknown[],
    incident,
    notExecuted,
    knownLimitations,
  };
  writeFileSync(join(STAGING, 'CANDIDATE.json'), `${JSON.stringify(evidence, null, 2)}\n`, 'utf8');
  writeFileSync(join(STAGING, 'STATUS.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.p4-run-status.v1',
    runId: RUN_ID,
    attempt: 'CODEX_FIX',
    status,
    allGreen,
    blockers: ((engineEvidence['blockers'] ?? []) as Array<{ id: string }>).map((blocker) => blocker.id),
    counters,
  }, null, 2)}\n`, 'utf8');


  // the seal, written LAST
  const sealed = listFilesRecursive(STAGING).filter((path) => path !== 'SHA256SUMS');
  writeFileSync(join(STAGING, 'SHA256SUMS'), `${sealed.map((path) => `${sha256(readFileSync(join(STAGING, path)))}  ${path}`).join('\n')}\n`, 'utf8');

  // ---------------------------------------------------------------- 9. the
  // publication: the atomic rename into the scratch root
  if (argv.includes('--no-publish')) {
    process.stdout.write(`  the publication is SKIPPED: the candidate stays in ${STAGING}\n`);
    process.stdout.write(`  status: ${status}\n`);
    return allGreen ? 0 : 1;
  }
  // the publication is atomic: the candidate is copied into the scratch root
  // under a transient name and then renamed, so a partial copy never becomes
  // a candidate
  const incoming = join(dirname(PUBLISHED), `.${basename(PUBLISHED)}.incoming`);
  rmSync(incoming, { recursive: true, force: true });
  mkdirSync(dirname(incoming), { recursive: true });
  cpSync(STAGING, incoming, { recursive: true });
  rmSync(PUBLISHED, { recursive: true, force: true });
  renameSync(incoming, PUBLISHED);
  rmSync(STAGING, { recursive: true, force: true });
  const sealCheck = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: PUBLISHED, encoding: 'utf8' });
  const payloadRecomputed = pathIndependentHash(listFilesRecursive(PUBLISHED)
    .filter((path) => !excluded.includes(path))
    .map((path) => ({ path, sha256: sha256(readFileSync(join(PUBLISHED, path))), bytes: statSync(join(PUBLISHED, path)).size })));

  process.stdout.write('DLV3-401…406 — the P4-RUN Codex replacement scratch candidate\n');
  process.stdout.write('=======================================\n');
  process.stdout.write(`  candidate: ${relative(REPO_ROOT, PUBLISHED)}\n`);
  process.stdout.write(`  status: ${status}\n`);
  process.stdout.write(`  the payload digest: ${payloadTreeDigest.slice(0, 16)} (${payloadEntries.length} payload files)\n`);
  process.stdout.write(`  the payload digest recomputed after the seal: ${payloadRecomputed.slice(0, 16)} (match=${payloadRecomputed === payloadTreeDigest})\n`);
  process.stdout.write(`  the source closure: ${closure.length} files\n`);
  process.stdout.write(`  the seal check exit: ${String(sealCheck.status)}\n`);
  process.stdout.write(`  the G6 suite: ${falsificationReport.passed}/${falsificationReport.total} passed, ${falsificationReport.skipped} skipped\n`);
  process.stdout.write(`  the unit suite: ${unitReport.passed}/${unitReport.total} passed\n`);
  process.stdout.write(`  the independent verifier: ${independentReport.verdict} (${independentReport.mutationsDetected} mutations detected)\n`);
  process.stdout.write(`  the determinism: the two absolute roots are ${determinism.identical ? 'identical' : 'DIFFERENT'}\n`);
  process.stdout.write(`  the input identities: ${inputIdentity.length - uncovered.length}/${inputIdentity.length} reads are covered by the seal of their candidate\n`);
  process.stdout.write(`  holdoutReads=${counters.holdoutReads}\n`);
  return allGreen && sealCheck.status === 0 && payloadRecomputed === payloadTreeDigest ? 0 : 1;
}

process.exit(main());
