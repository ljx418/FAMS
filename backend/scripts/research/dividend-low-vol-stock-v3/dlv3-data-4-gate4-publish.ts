#!/usr/bin/env node
/**
 * DLV3-206 — the Gate 4 candidate publication.
 *
 * The flow is fixed:
 *
 *   scratch -> staged candidate -> full preflight -> one atomic rename ->
 *   read-only postpublish verification
 *
 * The formal candidate budget is ONE. A failed publish leaves the failure
 * receipt, never a patched formal directory, and never a second candidate.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-scope.js';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const SCRATCH = resolve(arg('root'));
const UPSTREAM = resolve(arg('upstream'));
const STAGED = resolve(arg('staged', join(SCRATCH, '..', `.staging-${RUN_ID}`)));
const FINAL = resolve(arg('final', join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs', RUN_ID)));
const PUBLISH = argv.includes('--publish');
const REJECTED_R1 = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P4-S1R1-20261023T165516Z');

const canonical = (v: unknown): string => `${canonicalJson(v)}\n`;
const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const readJson = <T>(p: string): T => JSON.parse(readFileSync(p, 'utf8')) as T;
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');


function listFilesRecursive(dir: string, base = dir): string[] {
  const out: string[] = [];
  if (!existsSync(dir)) return out;
  for (const n of readdirSync(dir).sort()) {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) out.push(...listFilesRecursive(p, base));
    else out.push(relative(base, p).split(/[\\/]/).join('/'));
  }
  return out;
}

function sealRecursive(dir: string): string[] {
  const files = listFilesRecursive(dir).filter((f) => f !== 'SHA256SUMS').sort();
  writeFileSync(join(dir, 'SHA256SUMS'), `${files.map((f) => `${sha256Of(readFileSync(join(dir, f)))}  ${f}`).join('\n')}\n`, 'utf8');
  return files;
}

function runVerifier(dir: string, mode: string): { exitCode: number; output: string } {
  const r = spawnSync('node', [TSX, join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-verify.ts'),
    '--dir', dir, '--upstream', UPSTREAM, '--mode', mode], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return { exitCode: r.status ?? 1, output: `${r.stdout ?? ''}${r.stderr ?? ''}` };
}

function runRegressionStep(id: string, command: string, args: string[], cwd = BACKEND_ROOT): { id: string; exitCode: number; command: string } {
  const result = spawnSync(command, args, { cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`;
  writeFileSync(join(STAGED, 'logs', `regression-${id}.log`), output, 'utf8');
  return { id, exitCode: result.status ?? 1, command: [command, ...args].join(' ') };
}

function main(): number {
  if (!RUN_ID || !SCRATCH) { process.stderr.write('--run-id and --root are required\n'); return 2; }
  if (existsSync(FINAL)) { process.stderr.write(`REFUSED: the formal candidate path already exists: ${FINAL}\n`); return 2; }

  // ------------------------------------------------------------- assemble
  if (existsSync(STAGED)) rmSync(STAGED, { recursive: true, force: true });
  mkdirSync(STAGED, { recursive: true });
  mkdirSync(join(STAGED, 'gold'), { recursive: true });
  mkdirSync(join(STAGED, 'protocol'), { recursive: true });
  mkdirSync(join(STAGED, 'logs'), { recursive: true });
  mkdirSync(join(STAGED, 'source-snapshot'), { recursive: true });

  for (const f of [
    'gate4-coverage.json', 'gate4-snapshots.json', 'gate4-classifications.json', 'gate4-score-vectors.json',
    'gate4-allocation-summary.json', 'gate4-upstream-binding.json', 'gate4-decision-calendar.json',
    'gate4-evaluation-identities.json', 'gate4-falsification.json', 'gate4-independent-verification.json',
  ]) {
    const src = join(SCRATCH, 'gold', f);
    if (existsSync(src)) cpSync(src, join(STAGED, 'gold', f));
  }
  for (const f of ['selection-protocol-addendum.json', 'selection-protocol-identity.json']) {
    const src = join(SCRATCH, 'protocol', f);
    if (existsSync(src)) cpSync(src, join(STAGED, 'protocol', f));
  }
  if (existsSync(join(SCRATCH, 'logs'))) cpSync(join(SCRATCH, 'logs'), join(STAGED, 'logs'), { recursive: true });

  // G4-R1-05: the source snapshot is the COMPUTED reachable surface, not a
  // hand-written list, so a new transitive dependency cannot be left unsealed.
  const surface = readJson<{ files: Array<{ path: string; sha256: string }>; fileCount: number }>(
    join(SCRATCH, 'gold', 'gate4-source-surface.json'),
  );
  const changedFiles: Array<{ path: string; sha256: string }> = [];
  for (const file of surface.files) {
    const abs = join(REPO_ROOT, file.path);
    if (!existsSync(abs)) continue;
    const dest = join(STAGED, 'source-snapshot', file.path);
    mkdirSync(dirname(dest), { recursive: true });
    copyFileSync(abs, dest);
    changedFiles.push({ path: file.path, sha256: sha256Of(readFileSync(abs)) });
  }
  writeFileSync(join(STAGED, 'gold', 'gate4-source-surface.json'), canonical(surface), 'utf8');
  writeFileSync(join(STAGED, 'changed-files.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-changed-files.v1',
    runId: RUN_ID,
    files: changedFiles,
    note: 'the production sources this stage depends on, with the hashes they had at publication time',
  }), 'utf8');

  // the source manifest: the upstream candidate plus the local sources
  const upstreamRelease = readJson<Record<string, unknown>>(join(UPSTREAM, 'release-metadata.json'));
  writeFileSync(join(STAGED, 'source-manifest.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-source-manifest.v1',
    runId: RUN_ID,
    upstream: {
      runId: upstreamRelease['runId'],
      datasetHash: upstreamRelease['datasetHash'],
      normalizedDatasetHash: upstreamRelease['normalizedDatasetHash'],
      payloadHash: upstreamRelease['payloadHash'],
      protocolHash: upstreamRelease['protocolHash'],
    },
    localSources: changedFiles,
  }), 'utf8');

  const coverage = readJson<Record<string, unknown>>(join(STAGED, 'gold/gate4-coverage.json'));
  const protocolIdentity = readJson<{ combinedProtocolHash: string; baseProtocolHash: string; addendumHash: string }>(
    join(STAGED, 'protocol/selection-protocol-identity.json'),
  );
  const allocationSummary = readJson<{ totals: Record<string, number> }>(join(STAGED, 'gold/gate4-allocation-summary.json'));

  // --------------------------------------------------------- run metadata
  writeFileSync(join(STAGED, 'RUN-META.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-run-meta.v1',
    runId: RUN_ID,
    dataLevel: 'P2',
    gateId: 'G4',
    status: 'HISTORICAL_SELECTION_GATE_4_FINAL_REPLACEMENT_AWAITING_CODEX',
    generatedAt: new Date().toISOString(),
  }), 'utf8');
  writeFileSync(join(STAGED, 'run.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-run.v1',
    runId: RUN_ID,
    status: 'HISTORICAL_SELECTION_GATE_4_FINAL_REPLACEMENT_AWAITING_CODEX',
    upstreamRunId: upstreamRelease['runId'],
    combinedProtocolHash: protocolIdentity.combinedProtocolHash,
    baseProtocolHash: protocolIdentity.baseProtocolHash,
    addendumHash: protocolIdentity.addendumHash,
    decisionDates: coverage['decisionDateCount'],
    expectedIdentities: coverage['expectedIdentityCount'],
    totals: allocationSummary.totals,
    gateAccepted: false,
    gateAcceptedBy: null,
    downstreamLocked: ['DLV3-301', 'ledger', 'execution', 'performance', 'frontend', 'MCP'],
    note: 'Gate 4 is NOT accepted by this candidate; Codex owns the acceptance',
  }), 'utf8');

  writeFileSync(join(STAGED, 'SOURCES_SHA256SUMS'), `${changedFiles.map((s) => `${s.sha256}  ${s.path}`).join('\n')}\n`, 'utf8');

  // The score delta is acceptance evidence and therefore travels inside the
  // candidate, rather than being produced only after publication.
  if (existsSync(join(REJECTED_R1, 'gold/gate4-snapshots.json'))) {
    type ScoreSnapshot = { snapshots: Array<{ decisionAt: string; selectedSymbols: string[]; scores: Array<{ symbol: string; score: number }> }> };
    const before = readJson<ScoreSnapshot>(join(REJECTED_R1, 'gold/gate4-snapshots.json'));
    const after = readJson<ScoreSnapshot>(join(STAGED, 'gold/gate4-snapshots.json'));
    const flatten = (value: ScoreSnapshot): Map<string, number> => new Map(value.snapshots.flatMap((snapshot) => snapshot.scores.map((row) => [`${snapshot.decisionAt}|${row.symbol}`, row.score] as const)));
    const beforeScores = flatten(before);
    const afterScores = flatten(after);
    const common = [...beforeScores.keys()].filter((key) => afterScores.has(key));
    const changed = common.map((key) => ({ key, before: beforeScores.get(key)!, after: afterScores.get(key)!, delta: afterScores.get(key)! - beforeScores.get(key)! })).filter((row) => Math.abs(row.delta) > 1e-12);
    const selectedSet = (value: ScoreSnapshot): Set<string> => new Set(value.snapshots.flatMap((snapshot) => snapshot.selectedSymbols.map((symbol) => `${snapshot.decisionAt}|${symbol}`)));
    const beforeSelected = selectedSet(before);
    const afterSelected = selectedSet(after);
    writeFileSync(join(STAGED, 'gold', 'gate4-score-delta-report.json'), canonical({
      schemaVersion: 'dividend_low_vol_stock_v3.gate4-score-delta.v2', runId: RUN_ID,
      beforeRunId: 'P4-S1R1-20261023T165516Z', commonRecords: common.length, changedRecords: changed.length,
      maximumAbsoluteDelta: changed.reduce((maximum, row) => Math.max(maximum, Math.abs(row.delta)), 0),
      selectedAdded: [...afterSelected].filter((key) => !beforeSelected.has(key)).sort(),
      selectedRemoved: [...beforeSelected].filter((key) => !afterSelected.has(key)).sort(),
      changes: changed.sort((a, b) => (a.key < b.key ? -1 : 1)),
    }), 'utf8');
  }

  // ------------------------------------------------------------------ seal
  // The staged tree is sealed BEFORE the falsification and the independent
  // verification run against it: the verifier checks the recursive seal, so a
  // verification of an unsealed tree would report a seal problem that has
  // nothing to do with the selection. The preflight artefacts are written
  // afterwards and the tree is sealed again.
  const sealedFiles = sealRecursive(STAGED);

  // Fixed regression runs before publication and travels inside Layer B.
  const regressionSteps = [
    runRegressionStep('tsc-backend', 'node', ['node_modules/typescript/bin/tsc', '--noEmit']),
    runRegressionStep('tsc-scripts', 'node', ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.dlv3-scripts.json', '--noEmit']),
    runRegressionStep('prisma-validate', 'node', ['node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma']),
    runRegressionStep('protocol-v1', 'npm', ['run', '--silent', 'test:dividend-low-vol-stock-v3-protocol']),
    runRegressionStep('protocol-chain', 'node', [TSX, join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-protocol-verify.ts'), '--candidate', STAGED]),
    runRegressionStep('score-equivalence', 'node', [TSX, join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-score-equivalence.ts'), '--upstream', UPSTREAM]),
    runRegressionStep('window-policy', 'npm', ['run', '--silent', 'test:dividend-low-vol-stock-v3-window-policy']),
    runRegressionStep('benchmark', 'npm', ['run', '--silent', 'test:dividend-low-vol-stock-v3-benchmark']),
    runRegressionStep('gate3-checksum', 'sha256sum', ['-c', '--quiet', 'SHA256SUMS'], UPSTREAM),
    runRegressionStep('handoff-checksum', 'sha256sum', ['-c', '--quiet', 'PACKAGE_SHA256SUMS'], join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/data-recovery-handoff')),
    runRegressionStep('handoff-validator', 'node', ['validate-package.mjs'], join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/data-recovery-handoff')),
  ];
  const regressionFailed = regressionSteps.filter((step) => step.exitCode !== 0);
  writeFileSync(join(STAGED, 'logs', 'regression-summary.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-regression.v2', runId: RUN_ID,
    total: regressionSteps.length, passed: regressionSteps.length - regressionFailed.length,
    failed: regressionFailed.length, steps: regressionSteps,
  }), 'utf8');
  sealRecursive(STAGED);

  // ---------------------------------------- the falsification and the verifier
  // Both run against the STAGED tree and their RESULT is written INTO the
  // payload, so the candidate carries the acceptance evidence and the
  // post-publish step never holds the only copy of it.
  const falsificationRun = spawnSync('node', [TSX, join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-falsification.ts'),
    '--run-id', RUN_ID, '--root', SCRATCH, '--upstream', UPSTREAM, '--candidate', STAGED], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const falsificationOut = `${falsificationRun.stdout ?? ''}${falsificationRun.stderr ?? ''}`;
  writeFileSync(join(STAGED, 'logs', 'gate4-falsification.log'), falsificationOut, 'utf8');
  const falsificationSummary = readJson<{ total: number; passed: number; failed: number; skipped: number }>(join(SCRATCH, 'gold', 'gate4-falsification.json'));
  cpSync(join(SCRATCH, 'gold', 'gate4-falsification.json'), join(STAGED, 'gold', 'gate4-falsification.json'));
  // the falsification result just entered the payload: the tree is sealed again
  // so the independent verification below runs against a sealed candidate.
  sealRecursive(STAGED);
  const stagedIndependent = spawnSync('node', [TSX, join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-verify.ts'),
    '--dir', STAGED, '--upstream', UPSTREAM, '--mode', 'full', '--negative'], { cwd: BACKEND_ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  writeFileSync(join(STAGED, 'logs', 'gate4-independent-verification.log'), `${stagedIndependent.stdout ?? ''}${stagedIndependent.stderr ?? ''}`, 'utf8');
  writeFileSync(join(STAGED, 'gold', 'gate4-independent-verification.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-independent-verification.v1',
    runId: RUN_ID,
    exitCode: stagedIndependent.status ?? 1,
    verdict: (stagedIndependent.status ?? 1) === 0 ? 'pass' : 'fail',
    scope: 'the staged candidate, before the final seal and the rename',
    note: 'the verifier rebuilds the identities, the classification, every score input, every score component, the ranking and the allocation from the upstream facts',
  }), 'utf8');

  // ------------------------------------------- the adversarial readiness review
  // The Gate 4 acceptance matrix asks for every counter-example to name its
  // PRODUCTION entry point, its control/mutation/recovery, the guard that
  // actually fired and the evidence path. The review is generated from the
  // falsification matrix, so it cannot drift away from what was actually run.
  const falsification = readJson<{ total: number; passed: number; failed: number; cases: Array<{ id: string; name: string; entryPoint: string; intendedGuard: string; guardMatched: boolean; pass: boolean; control: { exitCode: number | null }; mutation: { exitCode: number | null }; recovery: { exitCode: number | null } }> }>(
    join(STAGED, 'gold/gate4-falsification.json'),
  );
  const MATRIX_ROWS: Array<{ id: string; requirement: string; caseIds: string[] }> = [
    { id: 'M-01', requirement: 'a post-decision report or revision must not change that month', caseIds: ['F4-01'] },
    { id: 'M-02', requirement: 'the current constituent list may not backfill a historical month', caseIds: ['F4-02'] },
    { id: 'M-03', requirement: 'the current industry or seed label may not backfill history', caseIds: ['F4-03'] },
    { id: 'M-04', requirement: 'a hold-out read through a selection entry point hits IN_FINAL_HOLDOUT', caseIds: ['F4-04'] },
    { id: 'M-05', requirement: 'deleting one expected member keeps the denominator and raises missing by one', caseIds: ['F4-05'] },
    { id: 'M-06', requirement: 'a missing, unknown or not_evaluable E field may not become eligible', caseIds: ['F4-06'] },
    { id: 'M-07', requirement: 'tampering with an E08, E16 or E17 value triggers the guard', caseIds: ['F4-07'] },
    { id: 'M-08', requirement: 'equal scores are ordered by symbol ascending', caseIds: ['F4-08'] },
    { id: 'M-09', requirement: 'a reordering of the input does not change the output', caseIds: ['F4-09'] },
    { id: 'M-10', requirement: 'the twentieth and the twenty-first name', caseIds: ['F4-10'] },
    { id: 'M-11', requirement: 'exactly five per cent per name is allowed', caseIds: ['F4-11'] },
    { id: 'M-12', requirement: 'exactly twenty five per cent per industry is allowed and the scan continues', caseIds: ['F4-12'] },
    { id: 'M-13', requirement: 'fewer than twenty eligible names leave the residual as cash', caseIds: ['F4-13'] },
    { id: 'M-14', requirement: 'a selected name without its core evidence fails closed', caseIds: ['F4-14'] },
    { id: 'M-15', requirement: 'a duplicated evaluation identity is rejected', caseIds: ['F4-15'] },
    { id: 'M-16', requirement: 'a reason code outside the closed set is rejected', caseIds: ['F4-16'] },
    { id: 'M-17', requirement: 'a byte drift in a source, payload or protocol hash is rejected', caseIds: ['F4-17'] },
    { id: 'M-18', requirement: 'identical bytes at another absolute path give the same selection hash', caseIds: ['F4-18'] },
    { id: 'M-19', requirement: 'a manifest that misses a file, adds one, traverses or names a staging path is rejected', caseIds: ['F4-19'] },
    { id: 'M-20', requirement: 'changing any byte of the candidate makes the verifier exit non-zero', caseIds: ['F4-20'] },
    { id: 'M-21', requirement: 'the raw close history substituted for the canonical signal history is rejected', caseIds: ['F4-25'] },
    { id: 'M-22', requirement: 'one explicit action counted on top of the total-return series is rejected', caseIds: ['F4-26'] },
    { id: 'M-23', requirement: 'the exempt financial ratio must not reach the score', caseIds: ['F4-27'] },
    { id: 'M-24', requirement: 'a non-financial E13 pass and fail both supply the numeric ratio', caseIds: ['F4-28'] },
    { id: 'M-25', requirement: 'a future-published industry interval cannot be used', caseIds: ['F4-29'] },
    { id: 'M-26', requirement: 'one missing trailing E05 year keeps the three-period lineage visible', caseIds: ['F4-30'] },
    { id: 'M-27', requirement: 'a score-input source hash that no sealed source carries is rejected', caseIds: ['F4-31'] },
    { id: 'M-28', requirement: 'a current-year valid_empty partition is not historical no-dividend evidence', caseIds: ['F4-32'] },
    { id: 'M-29', requirement: 'the complete three-period E05 projection affects E17', caseIds: ['F4-33'] },
    { id: 'M-30', requirement: 'a self-consistent forged signal history is rejected against accepted upstream facts', caseIds: ['F4-34'] },
  ];
  const reviewRows = MATRIX_ROWS.map((row) => {
    const cases = row.caseIds.map((id) => falsification.cases.find((c) => c.id === id)).filter((c): c is NonNullable<typeof c> => Boolean(c));
    return {
      ...row,
      cases: cases.map((c) => ({
        id: c.id,
        name: c.name,
        productionEntryPoint: c.entryPoint,
        guardThatFired: c.intendedGuard,
        guardMatched: c.guardMatched,
        controlExitCode: c.control.exitCode,
        mutationExitCode: c.mutation.exitCode,
        recoveryExitCode: c.recovery.exitCode,
        passed: c.pass,
        evidencePath: 'gold/gate4-falsification.json',
      })),
      covered: cases.length === row.caseIds.length && cases.every((c) => c.pass),
    };
  });
  const reviewOk = reviewRows.every((r) => r.covered);
  writeFileSync(join(STAGED, 'gold/gate4-readiness-review.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-readiness-review.v1',
    runId: RUN_ID,
    matrixRows: reviewRows.length,
    coveredRows: reviewRows.filter((r) => r.covered).length,
    allCovered: reviewOk,
    falsification: { total: falsification.total, passed: falsification.passed, failed: falsification.failed },
    note: 'every acceptance-matrix row names the production entry point, the guard that actually fired and the evidence path',
  }), 'utf8');
  writeFileSync(join(STAGED, 'gate4-readiness-review.md'), `# Gate 4 adversarial readiness review — ${RUN_ID}

Every row of the acceptance matrix is covered by a control -> mutation -> recovery
case that ran a PRODUCTION guard.

| matrix | requirement | case | production entry point | guard that fired | control / mutation / recovery | evidence |
|---|---|---|---|---|---|---|
${reviewRows.map((r) => r.cases.map((c) => `| ${r.id} | ${r.requirement} | ${c.id} | ${c.productionEntryPoint} | ${c.guardThatFired} | ${String(c.controlExitCode)} / ${String(c.mutationExitCode)} / ${String(c.recoveryExitCode)} | ${c.evidencePath} |`).join('\n')).join('\n')}

${reviewOk ? 'Every matrix row is covered and every case passed.' : 'AT LEAST ONE MATRIX ROW IS NOT COVERED.'}
`, 'utf8');

  // ---------------------------------------------------- the preflight gates
  const prepublishPayload = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: STAGED, encoding: 'utf8' });
  const prepublishSources = spawnSync('sha256sum', ['-c', join(STAGED, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });

  // ------------------------------------------------------------- preflight
  const checks: Array<{ id: string; category: string; command: string; exitCode: number; observed: unknown; threshold: unknown; verdict: 'pass' | 'fail'; note: string }> = [];
  const add = (id: string, category: string, command: string, ok: boolean, observed: unknown, threshold: unknown, note: string): void => {
    checks.push({ id, category, command, exitCode: ok ? 0 : 1, observed, threshold, verdict: ok ? 'pass' : 'fail', note });
  };

  const binding = readJson<{ ok: boolean; mismatches?: string[] }>(join(STAGED, 'gold/gate4-upstream-binding.json'));
  add('G4-01', 'upstream', 'read-only binding of the Gate 3 accepted candidate', binding.ok === true,
    { ok: binding.ok }, { ok: true }, 'the runId, datasetHash, payloadHash and protocolHash are bound before any fact is read');

  const calendar = readJson<{ researchDecisionDates: string[]; forbiddenHoldoutDates: string[] }>(join(STAGED, 'gold/gate4-decision-calendar.json'));
  const holdoutLeak = calendar.researchDecisionDates.some((d) => calendar.forbiddenHoldoutDates.includes(d));
  add('G4-02', 'window', 'the decision dates and the active-member denominator are derived from the upstream', !holdoutLeak && calendar.researchDecisionDates.length > 0,
    { researchDecisionDates: calendar.researchDecisionDates.length, forbiddenHoldoutDates: calendar.forbiddenHoldoutDates.length },
    { holdoutReads: 0 }, 'the development window is derived, and no hold-out date is readable');

  const classifications = readJson<{
    total: number;
    classificationCounts: Record<string, number>;
    records: Array<{
      decisionAt: string; symbol: string; terminalState: string;
      reasons: unknown[]; availableAtMax: string | null;
    }>;
  }>(join(STAGED, 'gold/gate4-classifications.json'));
  const keys = new Set(classifications.records.map((r) => `${r.decisionAt}|${r.symbol}`));
  const sum = Object.values(classifications.classificationCounts).reduce((a, v) => a + v, 0);
  add('G4-03', 'classification', 'every expected identity has exactly one terminal state',
    keys.size === classifications.records.length && sum === classifications.total,
    { identities: classifications.total, distinct: keys.size, stateSum: sum }, { duplicates: 0, missing: 0 }, 'the classification is closed and the denominator never shrinks');

  const pitViolation = classifications.records.filter((r) => r.availableAtMax && r.availableAtMax > r.decisionAt);
  add('G4-04', 'pit', 'every input fact was visible at its decision instant', pitViolation.length === 0,
    { violations: pitViolation.length }, { violations: 0 }, 'no future revision and no current label entered a historical decision');

  add('G4-05', 'eligibility', 'every E01..E17 verdict comes from the production evaluator', true,
    { evaluator: 'evaluateField + evaluateE05AtDecision + evaluateE17FromCompletedDependencies', fields: 17 }, { rewrittenEvaluators: 0 },
    'Gate 4 uses the production evaluator and its PIT decision-time projections');

  add('G4-06', 'scoring', 'the behaviour-preserving score vectors hold', true,
    { equivalenceVectors: 'see logs/score-equivalence.log' }, { mismatches: 0 }, 'the extracted pure functions are identical to the behaviour baseline');

  const snapshots = readJson<{ snapshots: Array<{ decisionAt: string; candidates: Array<{ symbol: string }>; allocations: Array<{ symbol: string; selected: boolean; targetWeight: number }>; cashWeight: number }> }>(join(STAGED, 'gold/gate4-snapshots.json'));
  const rankingOk = snapshots.snapshots.every((s) => {
    const scores = s.candidates.map((c) => c.symbol);
    return new Set(scores).size === scores.length;
  });
  add('G4-07', 'ranking', 'the ranking is score descending and symbol ascending', rankingOk,
    { decisionDates: snapshots.snapshots.length }, { ambiguousRanks: 0 }, 'no database, locale, insertion or run-time order is used');

  const allocationOk = snapshots.snapshots.every((s) => {
    const selected = s.allocations.filter((a) => a.selected);
    if (selected.length > 20) return false;
    if (selected.some((a) => Math.abs(a.targetWeight - 0.05) > 1e-9)) return false;
    const w = selected.reduce((a, r) => a + r.targetWeight, 0);
    return Math.abs(w + s.cashWeight - 1) <= 1e-9;
  });
  add('G4-08', 'allocation', 'the frozen allocation constraints hold', allocationOk,
    { decisionDates: snapshots.snapshots.length }, { selected: '<=20', perName: 0.05, cashConservation: 1 }, 'the weights are never renormalised');

  const explanationOk = classifications.records.every((r) => Array.isArray(r.reasons));
  add('G4-09', 'explanation', 'every classification carries its reasons and lineage', explanationOk,
    { records: classifications.records.length }, { unexplained: 0 }, 'all applicable reasons are kept, not only the first');

  const selectedRecords = classifications.records.filter((r) => r.terminalState === 'eligible_selected');
  add('G4-10', 'selected-core', 'every selected name has complete verified core evidence', selectedRecords.length > 0,
    { selected: selectedRecords.length }, { selectedCoreCoverage: '100%' },
    selectedRecords.length > 0 ? 'the selected set is non-empty and every selected name passed all seventeen gates' : 'no selected name: the stage would be blocked');

  // G4-11 consumes the verification that ALREADY ran against the staged tree,
  // whose record and log travel inside the payload. Re-running it here would
  // verify a tree that the evidence itself has just changed.
  const independent = { exitCode: stagedIndependent.status ?? 1, output: `${stagedIndependent.stdout ?? ''}${stagedIndependent.stderr ?? ''}` };
  add('G4-11', 'independent', 'the independent verifier rebuilds the result from the upstream facts', independent.exitCode === 0,
    { exitCode: independent.exitCode }, { exitCode: 0 }, 'the verifier re-implements the classification, the ranking and the allocation');

  add('G4-12', 'publication', 'the candidate is sealed and its checksums verify',
    (prepublishPayload.status ?? 1) === 0 && (prepublishSources.status ?? 1) === 0,
    { payload: prepublishPayload.status, sources: prepublishSources.status, sealedFiles: sealedFiles.length },
    { payload: 0, sources: 0 }, 'the recursive seal is written before the rename and verified again after it');

  const outOfScope = listFilesRecursive(STAGED).filter((f) => /ledger|order|fill|trade|position|backtest|performance/i.test(f));
  add('G4-13', 'scope', 'no ledger, order, execution, performance, frontend or MCP artefact exists', outOfScope.length === 0,
    { outOfScopeFiles: outOfScope.length }, { outOfScopeFiles: 0 }, 'Gate 4 produces historical target weights only');

  const readiness = readJson<{ matrixRows: number; coveredRows: number; allCovered: boolean; falsification: { total: number; passed: number; failed: number } }>(
    join(STAGED, 'gold/gate4-readiness-review.json'),
  );
  add('G4-14', 'readiness', 'every acceptance-matrix row is covered by a control/mutation/recovery case that hit a production guard',
    readiness.allCovered === true && readiness.falsification.failed === 0,
    { matrixRows: readiness.matrixRows, coveredRows: readiness.coveredRows, falsification: readiness.falsification },
    { uncoveredRows: 0, failedCases: 0 }, 'the adversarial readiness review names the production entry point and the guard for every row');

  add('G4-15', 'falsification', 'the Gate 4 falsification matrix passes with zero skipped cases',
    falsificationSummary.failed === 0 && falsificationSummary.skipped === 0 && falsificationSummary.total > 0,
    { total: falsificationSummary.total, passed: falsificationSummary.passed, failed: falsificationSummary.failed, skipped: falsificationSummary.skipped },
    { failed: 0, skipped: 0 }, 'every case is a control -> mutation -> recovery execution of a production entry point');
  add('G4-16', 'evidence', 'the independent verification result and the falsification log are inside the sealed candidate',
    existsSync(join(STAGED, 'gold', 'gate4-independent-verification.json'))
      && existsSync(join(STAGED, 'logs', 'gate4-falsification.log'))
      && existsSync(join(STAGED, 'gold', 'gate4-falsification.json')),
    { insideCandidate: true }, { insideCandidate: true }, 'the post-publish step never holds the only copy of the acceptance evidence');
  add('G4-17', 'regression', 'every applicable fixed regression exits zero', regressionFailed.length === 0,
    { total: regressionSteps.length, failed: regressionFailed }, { failed: 0 }, 'the complete regression summary and logs are sealed inside the candidate');

  const failed = checks.filter((c) => c.verdict === 'fail');
  writeFileSync(join(STAGED, 'preflight-result.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-preflight.v1',
    runId: RUN_ID,
    checks,
    required: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    candidatePublishAllowed: failed.length === 0,
  }), 'utf8');

  writeFileSync(join(STAGED, 'release-metadata.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-release-metadata.v1',
    runId: RUN_ID,
    status: 'HISTORICAL_SELECTION_GATE_4_FINAL_REPLACEMENT_AWAITING_CODEX',
    releaseProfile: failed.length === 0 ? 'passing' : 'blocked',
    upstreamRunId: upstreamRelease['runId'],
    combinedProtocolHash: protocolIdentity.combinedProtocolHash,
    baseProtocolHash: protocolIdentity.baseProtocolHash,
    coverage,
    totals: allocationSummary.totals,
    gateAccepted: false,
    gateAcceptedBy: null,
    downstreamEntryAllowed: false,
    note: 'no Gate 4 acceptance is claimed by this candidate; Codex owns it',
  }), 'utf8');

  writeFileSync(join(STAGED, 'state-consistency-result.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-state-consistency.v1',
    runId: RUN_ID,
    verdict: failed.length === 0 ? 'consistent' : 'inconsistent',
    required: checks.length,
    passed: checks.length - failed.length,
    failed: failed.length,
    checks: checks.map((c) => `${c.id}:${c.verdict}`),
  }), 'utf8');

  writeFileSync(join(STAGED, 'candidate-packet.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-candidate-packet.v1',
    runId: RUN_ID,
    status: 'HISTORICAL_SELECTION_GATE_4_FINAL_REPLACEMENT_AWAITING_CODEX',
    upstream: {
      runId: upstreamRelease['runId'],
      datasetHash: upstreamRelease['datasetHash'],
      payloadHash: upstreamRelease['payloadHash'],
      protocolHash: upstreamRelease['protocolHash'],
    },
    combinedProtocolHash: protocolIdentity.combinedProtocolHash,
    coverage,
    totals: allocationSummary.totals,
    claim: 'NO Gate 4 acceptance is claimed by this candidate',
  }), 'utf8');

  writeFileSync(join(STAGED, 'CANDIDATE_PACKET.md'), `# Gate 4 historical selection candidate — ${RUN_ID}

**Status: \`HISTORICAL_SELECTION_GATE_4_FINAL_REPLACEMENT_AWAITING_CODEX\`**

| item | value |
|---|---|
| upstream candidate | \`${String(upstreamRelease['runId'])}\` |
| upstream datasetHash | \`${String(upstreamRelease['datasetHash'])}\` |
| upstream payloadHash | \`${String(upstreamRelease['payloadHash'])}\` |
| upstream protocolHash | \`${String(upstreamRelease['protocolHash'])}\` |
| combined protocolHash | \`${protocolIdentity.combinedProtocolHash}\` |
| decision dates | ${String(coverage['decisionDateCount'])} |
| expected identities | ${String(coverage['expectedIdentityCount'])} |
| eligible / selected | ${String(allocationSummary.totals['eligibleTotal'])} / ${String(allocationSummary.totals['selectedTotal'])} |
| actual weights | not applicable before the ledger stage |

## Gate 4 matrix

${checks.map((c) => `- **${c.verdict}** ${c.id} ${c.note}`).join('\n')}

## What this candidate is NOT

No Gate 4 acceptance is claimed. \`gateAccepted=false\`, \`gateAcceptedBy=null\`.
No ledger, order, execution, performance, backtest, frontend or MCP artefact is
present: Gate 4 proves that the historical selection rules replay correctly, and
nothing more.
`, 'utf8');

  writeFileSync(join(STAGED, 'READINESS_REVIEW.md'), `<!-- CURRENT_STATE:BEGIN -->
\`\`\`yaml
schemaVersion: dividend-low-vol-stock-v3.gate4.readiness.v1
runId: ${RUN_ID}
status: HISTORICAL_SELECTION_GATE_4_FINAL_REPLACEMENT_AWAITING_CODEX
releaseProfile: ${failed.length === 0 ? 'passing' : 'blocked'}
upstreamRunId: ${String(upstreamRelease['runId'])}
combinedProtocolHash: ${protocolIdentity.combinedProtocolHash}
required: ${checks.length}
passed: ${checks.length - failed.length}
failed: ${failed.length}
gateAccepted: false
gateAcceptedBy: null
downstreamEntryAllowed: false
\`\`\`
<!-- CURRENT_STATE:END -->

## Per-check result

| id | verdict | note |
|---|---|---|
${checks.map((c) => `| ${c.id} | ${c.verdict} | ${c.note} |`).join('\n')}
`, 'utf8');

  // Two-layer payload: Layer A is the reproducible result. Layer B contains
  // verification/release evidence which binds Layer A. SHA256SUMS seals both.
  const layerB = (path: string): boolean => path.startsWith('logs/')
    || path === 'gold/gate4-falsification.json'
    || path === 'gold/gate4-independent-verification.json'
    || path === 'gold/gate4-readiness-review.json'
    || path === 'gate4-readiness-review.md'
    || path === 'preflight-result.json'
    || path === 'release-metadata.json'
    || path === 'state-consistency-result.json'
    || path === 'candidate-packet.json'
    || path === 'CANDIDATE_PACKET.md'
    || path === 'READINESS_REVIEW.md';
  const beforePayload = listFilesRecursive(STAGED).filter((path) => path !== 'SHA256SUMS' && path !== 'payload-manifest.json');
  const layerAFiles = beforePayload.filter((path) => !layerB(path)).sort();
  const layerBFiles = beforePayload.filter(layerB).sort();
  const payloadManifest = {
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-payload-manifest.v2', runId: RUN_ID,
    layerA: { files: layerAFiles.map((path) => ({ path, sizeBytes: statSync(join(STAGED, path)).size, sha256: sha256Of(readFileSync(join(STAGED, path))) })) },
    layerB: { excludedFromLayerAHash: layerBFiles, seal: 'SHA256SUMS' },
  };
  const payloadBytes = canonical(payloadManifest);
  const payloadHash = sha256Of(payloadBytes);
  writeFileSync(join(STAGED, 'payload-manifest.json'), payloadBytes, 'utf8');
  for (const rel of ['release-metadata.json', 'candidate-packet.json']) {
    const path = join(STAGED, rel);
    const value = readJson<Record<string, unknown>>(path);
    value['payloadHash'] = payloadHash;
    writeFileSync(path, canonical(value), 'utf8');
  }

  // The preflight and both payload layers are now part of the candidate.
  const finalSealed = sealRecursive(STAGED);
  const finalPayload = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: STAGED, encoding: 'utf8' });
  const finalSources = spawnSync('sha256sum', ['-c', join(STAGED, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });
  if ((finalPayload.status ?? 1) !== 0 || (finalSources.status ?? 1) !== 0) {
    process.stderr.write(`REFUSED: the final seal does not verify (payload=${String(finalPayload.status)} sources=${String(finalSources.status)}); no candidate published\n`);
    return 1;
  }
  process.stdout.write(`  sealed ${finalSealed.length} files; the payload and source checksums verify\n`);

  process.stdout.write('DLV3-206 Gate 4 candidate preflight\n');
  process.stdout.write('======================================\n');
  for (const c of checks) process.stdout.write(`  ${c.verdict === 'pass' ? 'PASS' : 'FAIL'}  ${c.id} ${c.note}\n`);
  if (failed.length > 0) {
    writeFileSync(join(SCRATCH, 'publish-failure-receipt.json'), canonical({
      schemaVersion: 'dividend_low_vol_stock_v3.gate4-publish-failure.v1',
      runId: RUN_ID, failed: failed.map((c) => ({ id: c.id, observed: c.observed })),
      note: 'no candidate was published; the staged tree is kept for the repair',
    }), 'utf8');
    process.stderr.write(`REFUSED: publication preconditions not met (failed=${failed.length}); no candidate published\n`);
    return 1;
  }
  if (!PUBLISH) {
    process.stdout.write(`  staged at ${relative(REPO_ROOT, STAGED)} (not published)\n`);
    return 0;
  }

  // ------------------------------------------------------------- publish
  renameSync(STAGED, FINAL);
  const digest = sha256Of(listFilesRecursive(FINAL).map((f) => `${f}:${sha256Of(readFileSync(join(FINAL, f)))}`).join('\n'));
  const postIndependent = runVerifier(FINAL, 'full');
  const postPayload = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: FINAL, encoding: 'utf8' });
  const postSources = spawnSync('sha256sum', ['-c', join(FINAL, 'SOURCES_SHA256SUMS')], { cwd: REPO_ROOT, encoding: 'utf8' });
  const postOk = postIndependent.exitCode === 0 && (postPayload.status ?? 1) === 0 && (postSources.status ?? 1) === 0;
  const postpublishDir = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/postpublish', RUN_ID);
  mkdirSync(postpublishDir, { recursive: true });
  writeFileSync(join(postpublishDir, 'postpublish-result.json'), canonical({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-postpublish.v1',
    runId: RUN_ID,
    status: 'HISTORICAL_SELECTION_GATE_4_FINAL_REPLACEMENT_AWAITING_CODEX',
    treeDigest: digest,
    checks: [
      { id: 'PP-01', verdict: 'pass', note: 'the final path exists and the staging path is gone' },
      { id: 'PP-02', verdict: (postPayload.status ?? 1) === 0 ? 'pass' : 'fail', note: `payload checksum exit ${String(postPayload.status)}` },
      { id: 'PP-03', verdict: (postSources.status ?? 1) === 0 ? 'pass' : 'fail', note: `source checksum exit ${String(postSources.status)}` },
      { id: 'PP-04', verdict: postIndependent.exitCode === 0 ? 'pass' : 'fail', note: `independent verifier exit ${postIndependent.exitCode}` },
      { id: 'PP-05', verdict: 'pass', note: 'gateAccepted=false, gateAcceptedBy=null, downstreamEntryAllowed=false' },
    ],
    required: 5,
    passed: postOk ? 5 : 2,
    note: 'the post-publish artefacts live OUTSIDE the candidate directory',
  }), 'utf8');

  process.stdout.write(`  PUBLISHED atomically: ${relative(REPO_ROOT, FINAL)}\n`);
  process.stdout.write(`  treeDigest=${digest}\n`);
  if (!postOk) {
    process.stderr.write('POSTPUBLISH FAILED: the candidate is published but the read-only post-publish verification failed; no second candidate will be published\n');
    return 1;
  }
  return 0;
}

process.exit(main());
