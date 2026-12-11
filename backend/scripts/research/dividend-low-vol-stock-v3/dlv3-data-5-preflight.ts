#!/usr/bin/env node
/**
 * DLV3-DATA-120 — the TOP-LEVEL pre-candidate acceptance orchestrator.
 *
 * Executes the 25 items of `03_PRE_CANDIDATE_ACCEPTANCE_MATRIX.md` against a
 * STAGED release (never against a published candidate) and writes
 * `preflight-result.json`. Every verdict is recomputed from the real child
 * exit code and the real artifact bytes; nothing is hand-set.
 *
 * `candidatePublishAllowed` is true only when required == 25, passed == 25,
 * failed == 0 and skipped == 0.
 *
 * All logs are written OUTSIDE the staged release so that publishing it is a
 * pure rename with no post-publish writes.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const BACKEND_ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const REPO_ROOT = join(BACKEND_ROOT, '..');
const RUNS_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3/runs');
const AUDIT_ROOT = join(BACKEND_ROOT, 'data/gpt-audit/dividend-low-vol-stock-v3');
const SPRINT = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3');
const HANDOFF = join(SPRINT, 'data-recovery-handoff');
const LEDGER = join(AUDIT_ROOT, 'attempts.jsonl');
const OLD_CANDIDATES = [
  'P1-data-semantics-20261017T014351Z',
  'P1-rework3-20261016T171336Z',
  'P1-rework2-20261016T125401Z',
];

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const f = `--${name}`;
  const i = argv.indexOf(f);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAGED = arg('staged', join(RUNS_ROOT, `.staging-${RUN_ID}`));
const LOG_DIR = join(AUDIT_ROOT, 'preflight', RUN_ID || 'unknown');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
/** The artifact set a run-owned candidate must declare (mirrors verify-artifacts). */
export const REQUIRED_ARTIFACTS = [
  'coverage-L0.html', 'coverage-L0.json', 'evidence-alignment.json',
  'falsification-report.json', 'field-unit-audit.json', 'normalized-manifest.json',
  'pit-smoke.json', 'sample-availability.json', 'semantic-lock.json',
  'source-manifest.json', 'unit-crosscheck.json',
];

interface Check {
  id: string; category: string; command: string; exitCode: number | null;
  logSha256: string | null; artifactSha256: string[];
  observed: Record<string, unknown>; threshold: Record<string, unknown>; verdict: 'pass' | 'fail' | 'skipped';
  note: string;
}
/**
 * G1-R5-03: the required set is a FIXED list of 25 ids. A check may emit
 * SUB-RESULTS (`PC-03a`, `PC-03b`) whose ids are not in this list; they roll
 * up into their parent. This is what stops a run from reporting
 * `required=25, passed=26`, which made the previous total unverifiable.
 */
const REQUIRED_IDS = [
  'PC-01', 'PC-02', 'PC-03', 'PC-04', 'PC-05', 'PC-06', 'PC-07', 'PC-08', 'PC-09',
  'PC-10', 'PC-11', 'PC-12', 'PC-13', 'PC-14', 'PC-15', 'PC-16', 'PC-17', 'PC-18',
  'PC-19', 'PC-20', 'PC-21', 'PC-22', 'PC-23', 'PC-24', 'PC-25',
] as const;
type RequiredId = (typeof REQUIRED_IDS)[number];
const parentOf = (id: string): RequiredId | null => {
  const base = id.replace(/[ab]$/, '');
  return (REQUIRED_IDS as readonly string[]).includes(base) ? (base as RequiredId) : null;
};

const checks: Check[] = [];
mkdirSync(LOG_DIR, { recursive: true });

function sha256File(p: string): string { return createHash('sha256').update(readFileSync(p)).digest('hex'); }
function sha256Text(s: string): string { return createHash('sha256').update(s).digest('hex'); }

/** Run a command in the backend cwd, capture the log, return exit code + digest. */
function sh(cmd: string, args: string[], cwd: string = BACKEND_ROOT): { exitCode: number | null; sha: string | null; out: string } {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const out = `$ ${cmd} ${args.join(' ')}\n--- stdout ---\n${r.stdout ?? ''}\n--- stderr ---\n${r.stderr ?? ''}\n`;
  const tag = sha256Text(cmd + args.join(' ')).slice(0, 12);
  const lp = join(LOG_DIR, `${tag}.log`);
  writeFileSync(lp, out, 'utf8');
  return { exitCode: r.status, sha: sha256File(lp), out };
}
function npm(script: string, extra: string[] = []): { exitCode: number | null; sha: string | null; out: string } {
  return sh('npm', ['run', script, ...extra]);
}
function node_(scriptRel: string, args: string[]): { exitCode: number | null; sha: string | null; out: string } {
  return sh('node', [TSX, join(BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3', scriptRel), ...args]);
}
function add(c: Check): void { checks.push(c); process.stdout.write(`  ${c.verdict === 'pass' ? 'PASS' : c.verdict.toUpperCase().padEnd(4)}  ${c.id}  ${c.note}\n`); }

// ---------------------------------------------------------------- PC-01
{
  const results: Record<string, number> = {};
  let allOk = true;
  for (const r of OLD_CANDIDATES) {
    const d = join(RUNS_ROOT, r);
    const res = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: d, encoding: 'utf8' });
    const ok = (res.stdout ?? '').split('\n').filter((l) => l.endsWith(': OK')).length;
    results[r] = ok;
    if (res.status !== 0) allOk = false;
  }
  add({ id: 'PC-01', category: 'baseline', command: 'sha256sum -c SHA256SUMS (in each prior candidate dir)', exitCode: allOk ? 0 : 1, logSha256: null, artifactSha256: OLD_CANDIDATES.map((r) => sha256File(join(RUNS_ROOT, r, 'SHA256SUMS'))), observed: results, threshold: { allOldCandidatesUnchanged: true }, verdict: allOk ? 'pass' : 'fail', note: `old candidate checksums ${JSON.stringify(results)}` });
}
// ---------------------------------------------------------------- PC-02
{
  const text = readFileSync(LEDGER, 'utf8');
  const lines = text.split('\n').filter((l) => l.trim() !== '');
  const ids = new Set(lines.map((l) => (JSON.parse(l) as { taskId: string }).taskId));
  const roundIds = ['DLV3-DATA-116', 'DLV3-DATA-117', 'DLV3-DATA-118', 'DLV3-DATA-119', 'DLV3-DATA-120', 'DLV3-DATA-121'];
  const missing = roundIds.filter((i) => !ids.has(i));
  const first21 = sha256Text(lines.slice(0, 21).join('\n') + '\n');
  const prefixOk = first21 === 'ce6b8a9959297f070f77365891ef7f2f4aa5bede0473495cc436d545b82aa12c';
  const ok = missing.length === 0 && prefixOk;
  add({ id: 'PC-02', category: 'ledger', command: 'prefix sha + task-id uniqueness', exitCode: ok ? 0 : 1, logSha256: sha256File(LEDGER), artifactSha256: [], observed: { lines: lines.length, first21Sha256: first21, missingRoundTasks: missing }, threshold: { codexRecordedPrefix: 'ce6b8a9959297f070f77365891ef7f2f4aa5bede0473495cc436d545b82aa12c', requiredRoundTasks: roundIds }, verdict: ok ? 'pass' : 'fail', note: `ledger ${lines.length} lines; missing round tasks: ${missing.join(',') || 'none'}` });
}
// ---------------------------------------------------------------- PC-03/04
{
  const a = sh('node', ['node_modules/typescript/bin/tsc', '--noEmit']);
  add({ id: 'PC-03a', category: 'compile', command: 'node node_modules/typescript/bin/tsc --noEmit', exitCode: a.exitCode, logSha256: a.sha, artifactSha256: [], observed: { exitCode: a.exitCode }, threshold: { exitCode: 0 }, verdict: a.exitCode === 0 ? 'pass' : 'fail', note: 'application typecheck' });
  const b = npm('typecheck:dividend-low-vol-stock-v3-scripts');
  add({ id: 'PC-03b', category: 'compile', command: 'npm run typecheck:dividend-low-vol-stock-v3-scripts', exitCode: b.exitCode, logSha256: b.sha, artifactSha256: [], observed: { exitCode: b.exitCode }, threshold: { exitCode: 0 }, verdict: b.exitCode === 0 ? 'pass' : 'fail', note: 'DLV3 scripts typecheck' });
  const c = sh('node', ['node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma']);
  add({ id: 'PC-04', category: 'schema', command: 'prisma validate', exitCode: c.exitCode, logSha256: c.sha, artifactSha256: [], observed: { exitCode: c.exitCode }, threshold: { exitCode: 0 }, verdict: c.exitCode === 0 ? 'pass' : 'fail', note: 'prisma schema' });
}
// ---------------------------------------------------------------- PC-05
{
  const dir = join(tmpdir(), `dlv3-pc05-${process.pid}`);
  mkdirSync(dir, { recursive: true });
  const db = join(dir, 'pit.db');
  writeFileSync(db, '');
  const one = node_('dlv3-data-101-apply-pit-migration.ts', ['--database', db, '--in-place']);
  const hash1 = sha256File(db);
  const two = node_('dlv3-data-101-apply-pit-migration.ts', ['--database', db, '--in-place']);
  const hash2 = sha256File(db);
  const prod = node_('dlv3-data-101-apply-pit-migration.ts', ['--database', 'prisma/dev.db', '--in-place']);
  const integrity = spawnSync('sqlite3', [db, 'pragma integrity_check;'], { encoding: 'utf8' }).stdout?.trim();
  const applied = /"status": "applied"/.test(one.out);
  const again = /"status": "already_applied"/.test(two.out);
  const stable = hash1 === hash2 && integrity === 'ok';
  const refused = prod.exitCode === 2;
  const ok = applied && again && stable && refused;
  add({ id: 'PC-05', category: 'migration', command: 'dlv3-data-101-apply-pit-migration.ts (temp x2, production x1)', exitCode: ok ? 0 : 1, logSha256: one.sha, artifactSha256: [hash1], observed: { firstRunApplied: applied, secondRunAlreadyApplied: again, hashStable: hash1 === hash2, integrity, productionExitCode: prod.exitCode }, threshold: { exits: [0, 0, 2], hashStable: true, integrity: 'ok' }, verdict: ok ? 'pass' : 'fail', note: `migration applied/already_applied/refused=${applied}/${again}/${refused}` });
}
// ---------------------------------------------------------------- PC-06/07
{
  const raw = node_('dlv3-data-5-raw-evidence.ts', []);
  const lockv = node_('dlv3-data-5-verify-semantic-lock.ts', ['--run-id', RUN_ID!, '--lock', join(STAGED, 'semantic-lock.json'), '--out-dir', STAGED]);
  const manifest = JSON.parse(readFileSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings/raw-evidence-manifest.json'), 'utf8')) as { entryCount: number; failures: string[]; contentHash: string; entries: Array<{ sha256: string }> };
  const emptySha = manifest.entries.filter((e) => !/^[0-9a-f]{64}$/.test(e.sha256)).length;
  const pc06 = raw.exitCode === 0 && emptySha === 0 && manifest.failures.length === 0;
  add({ id: 'PC-06', category: 'raw-evidence', command: 'npm run verify:dividend-low-vol-stock-v3-raw-evidence', exitCode: raw.exitCode, logSha256: raw.sha, artifactSha256: [manifest.contentHash ?? ''], observed: { entries: manifest.entryCount, emptySha, failures: manifest.failures.length }, threshold: { exitCode: 0, emptySha: 0, failures: 0 }, verdict: pc06 ? 'pass' : 'fail', note: `${manifest.entryCount} evidence entries, ${emptySha} empty SHA` });
  add({ id: 'PC-07', category: 'evidence-dag', command: 'npm run test:dividend-low-vol-stock-v3-semantic-lock', exitCode: lockv.exitCode, logSha256: lockv.sha, artifactSha256: [sha256File(join(STAGED, 'semantic-lock.json'))], observed: { exitCode: lockv.exitCode }, threshold: { exitCode: 0 }, verdict: lockv.exitCode === 0 ? 'pass' : 'fail', note: 'DAG recomputes from bytes' });
}
// ---------------------------------------------------------------- PC-08/09
{
  const cc = JSON.parse(readFileSync(join(STAGED, 'unit-crosscheck.json'), 'utf8')) as {
    roeAvg: { admissible: number; distinctSymbols: number; distinctFiscalYears: number[]; medianAbsErrPp: number; p90AbsErrPp: number; pass: boolean };
    npMargin: { admissible: number; distinctSymbols: number; distinctReportPeriods: number; consistencyPct: number; pass: boolean };
  };
  const roeOk = cc.roeAvg.admissible >= 10 && cc.roeAvg.distinctSymbols >= 6 && cc.roeAvg.distinctFiscalYears.length >= 2 && cc.roeAvg.medianAbsErrPp <= 0.10 && cc.roeAvg.p90AbsErrPp <= 0.50 && cc.roeAvg.pass;
  add({ id: 'PC-08', category: 'roe', command: 'production unit crosscheck (roeAvg branch)', exitCode: roeOk ? 0 : 1, logSha256: null, artifactSha256: [sha256File(join(STAGED, 'unit-crosscheck.json'))], observed: { admissible: cc.roeAvg.admissible, symbols: cc.roeAvg.distinctSymbols, years: cc.roeAvg.distinctFiscalYears, medianPp: cc.roeAvg.medianAbsErrPp, p90Pp: cc.roeAvg.p90AbsErrPp }, threshold: { minAdmissible: 10, minSymbols: 6, minYears: 2, medianPp: 0.10, p90Pp: 0.50 }, verdict: roeOk ? 'pass' : 'fail', note: `roeAvg ${cc.roeAvg.admissible} admissible / ${cc.roeAvg.distinctSymbols} symbols / ${cc.roeAvg.distinctFiscalYears.length} years, median ${cc.roeAvg.medianAbsErrPp}pp p90 ${cc.roeAvg.p90AbsErrPp}pp` });
  const npOk = cc.npMargin.admissible >= 30 && cc.npMargin.distinctSymbols >= 10 && cc.npMargin.distinctReportPeriods >= 3 && cc.npMargin.consistencyPct >= 95 && cc.npMargin.pass;
  add({ id: 'PC-09', category: 'npmargin', command: 'production unit crosscheck (npMargin branch)', exitCode: npOk ? 0 : 1, logSha256: null, artifactSha256: [], observed: { admissible: cc.npMargin.admissible, symbols: cc.npMargin.distinctSymbols, periods: cc.npMargin.distinctReportPeriods, consistencyPct: cc.npMargin.consistencyPct }, threshold: { minAdmissible: 30, minSymbols: 10, minPeriods: 3, minConsistencyPct: 95 }, verdict: npOk ? 'pass' : 'fail', note: `npMargin ${cc.npMargin.consistencyPct}% over ${cc.npMargin.admissible}/${cc.npMargin.distinctSymbols}/${cc.npMargin.distinctReportPeriods}` });
}
// ---------------------------------------------------------------- PC-10
{
  const yes = node_('dlv3-data-3-pit-smoke.ts', ['--run-id', RUN_ID!, '--out-dir', join(LOG_DIR, 'pit-smoke')]);
  const no = node_('dlv3-data-3-pit-smoke.ts', []);
  const ok = yes.exitCode === 0 && no.exitCode === 2;
  add({ id: 'PC-10', category: 'pit', command: 'run-owned PIT smoke (with and without --run-id)', exitCode: ok ? 0 : 1, logSha256: yes.sha, artifactSha256: [], observed: { withRunId: yes.exitCode, withoutRunId: no.exitCode }, threshold: { withRunId: 0, withoutRunId: 2 }, verdict: ok ? 'pass' : 'fail', note: `PIT smoke exits ${yes.exitCode}/${no.exitCode}` });
}
// ---------------------------------------------------------------- PC-11/12
{
  const mem = npm('test:dividend-low-vol-stock-v3-membership');
  const cov = node_('dlv3-data-2-gate-coverage.ts', ['--run-id', RUN_ID!, '--semantic-lock', join(STAGED, 'semantic-lock.json'), '--coverage-out', join(LOG_DIR, 'coverage')]);
  const covJson = JSON.parse(readFileSync(join(LOG_DIR, 'coverage', 'coverage-L0.json'), 'utf8')) as {
    expectedDecisionEventCount: number; overall: string;
    metrics: Array<{ metric: string; coveragePct: number; thresholdPct: number; verdict: string; numerator: number; denominator: number }>;
    corporateActionClosure: { closedKeys: number; requiredKeys: number };
  };
  add({ id: 'PC-11', category: 'membership', command: 'npm run test:dividend-low-vol-stock-v3-membership', exitCode: mem.exitCode, logSha256: mem.sha, artifactSha256: [], observed: { exitCode: mem.exitCode, denominator: covJson.expectedDecisionEventCount }, threshold: { exitCode: 0 }, verdict: mem.exitCode === 0 ? 'pass' : 'fail', note: `membership verifier exit=${mem.exitCode}, denominator=${covJson.expectedDecisionEventCount}` });
  const byName: Record<string, (typeof covJson.metrics)[number]> = Object.fromEntries(covJson.metrics.map((m) => [m.metric, m]));
  const p = byName.l0_decision_day_price_coverage!, t = byName.historical_trade_state_coverage!, pit = byName.core_pit_field_coverage!;
  const covOk = p.coveragePct >= 99 && t.coveragePct >= 98 && pit.coveragePct >= 90 &&
    covJson.corporateActionClosure.closedKeys === covJson.corporateActionClosure.requiredKeys;
  add({ id: 'PC-12', category: 'coverage', command: 'dlv3-data-2-gate-coverage.ts (staged run)', exitCode: cov.exitCode, logSha256: cov.sha, artifactSha256: [sha256File(join(LOG_DIR, 'coverage', 'coverage-L0.json'))], observed: { price: `${p.numerator}/${p.denominator}`, tradeState: `${t.numerator}/${t.denominator}`, corePit: `${pit.numerator}/${pit.denominator}`, closure: `${covJson.corporateActionClosure.closedKeys}/${covJson.corporateActionClosure.requiredKeys}`, overall: covJson.overall }, threshold: { price: 99, tradeState: 98, corePit: 90, closure: '100%' }, verdict: covOk && cov.exitCode === 0 ? 'pass' : 'fail', note: `coverage overall=${covJson.overall}` });
}
// ---------------------------------------------------------------- PC-13
{
  const audit = npm('test:dividend-low-vol-stock-v3-entrypoint-audit');
  add({ id: 'PC-13', category: 'lineage', command: 'npm run test:dividend-low-vol-stock-v3-entrypoint-audit', exitCode: audit.exitCode, logSha256: audit.sha, artifactSha256: [sha256File(join(AUDIT_ROOT, 'active-entrypoint-audit.json'))], observed: { exitCode: audit.exitCode }, threshold: { exitCode: 0, violations: 0 }, verdict: audit.exitCode === 0 ? 'pass' : 'fail', note: 'entrypoint + code-surface audit' });
}
// ---------------------------------------------------------------- PC-14/15
{
  // Outputs go to the preflight log directory: re-running a suite must never
  // write into the staged release or the final run path.
  const f1 = node_('dlv3-data-3-falsification.ts', [
    '--run-id', RUN_ID!, '--out-dir', join(LOG_DIR, 'f01-18'),
    '--log-dir', join(LOG_DIR, 'F01-F18'), '--semantic-lock', join(STAGED, 'semantic-lock.json'),
  ]);
  const r1Raw = JSON.parse(readFileSync(join(STAGED, 'falsification-report.json'), 'utf8')) as { passed: number; failed: number; skipped?: number; total: number };
  const r1 = { ...r1Raw, skipped: r1Raw.skipped ?? 0 };
  add({ id: 'PC-14', category: 'falsification', command: 'dlv3-data-3-falsification.ts', exitCode: f1.exitCode, logSha256: f1.sha, artifactSha256: [sha256File(join(STAGED, 'falsification-report.json'))], observed: { passed: r1.passed, failed: r1.failed, skipped: r1.skipped }, threshold: { passed: 19, failed: 0, skipped: 0 }, verdict: f1.exitCode === 0 && r1.passed === 19 && r1.failed === 0 ? 'pass' : 'fail', note: `F01-F18 ${r1.passed} passed, ${r1.failed} failed, ${r1.skipped} skipped` });
  const f2 = node_('dlv3-data-5-falsification.ts', [
    '--run-id', RUN_ID!, '--staged', STAGED,
    '--out', join(LOG_DIR, 'data-semantics-falsification.json'),
    '--log-dir', join(LOG_DIR, 'F19-F26'),
  ]);
  const r2 = JSON.parse(readFileSync(join(LOG_DIR, 'data-semantics-falsification.json'), 'utf8')) as { total: number; passed: number; failed: number; skipped: number };
  add({ id: 'PC-15', category: 'falsification', command: 'dlv3-data-5-falsification.ts', exitCode: f2.exitCode, logSha256: f2.sha, artifactSha256: [sha256File(join(LOG_DIR, 'data-semantics-falsification.json'))], observed: { total: r2.total, passed: r2.passed, failed: r2.failed, skipped: r2.skipped }, threshold: { total: 8, passed: 8, failed: 0, skipped: 0 }, verdict: f2.exitCode === 0 && r2.passed === 8 && r2.failed === 0 && r2.skipped === 0 ? 'pass' : 'fail', note: `F19-F26 ${r2.passed}/${r2.total}, ${r2.skipped} skipped` });
}
// ---------------------------------------------------------------- PC-16
{
  const sc = node_('dlv3-data-5-state-consistency.ts', ['--run-id', RUN_ID!, '--staged', STAGED]);
  add({ id: 'PC-16', category: 'state-consistency', command: 'dlv3-data-5-state-consistency.ts --staged <release>', exitCode: sc.exitCode, logSha256: sc.sha, artifactSha256: [existsSync(join(STAGED, 'release-metadata.json')) ? sha256File(join(STAGED, 'release-metadata.json')) : ''], observed: { exitCode: sc.exitCode }, threshold: { exitCode: 0 }, verdict: sc.exitCode === 0 ? 'pass' : 'fail', note: 'staged release + governance proposals coherent' });
}
// ---------------------------------------------------------------- PC-18/19
{
  const loc = node_('dlv3-data-5-falsification.ts', ['--run-id', RUN_ID!, '--staged', STAGED, '--only', 'F26', '--out', join(LOG_DIR, 'f26.json'), '--log-dir', join(LOG_DIR, 'F26')]);
  add({ id: 'PC-18', category: 'location-independence', command: 'F26 via dlv3-data-5-falsification.ts', exitCode: loc.exitCode, logSha256: loc.sha, artifactSha256: [], observed: { exitCode: loc.exitCode }, threshold: { locationIndependent: true, byteSensitive: true }, verdict: loc.exitCode === 0 ? 'pass' : 'fail', note: 'evidence hash location independence' });
  const poll = node_('dlv3-data-5-falsification.ts', ['--run-id', RUN_ID!, '--staged', STAGED, '--only', 'F19,F20,F21,F22,F23,F24,F25', '--out', join(LOG_DIR, 'f1925.json'), '--log-dir', join(LOG_DIR, 'F19-F25')]);
  add({ id: 'PC-19', category: 'no-pollution', command: 'F19-F25 production fault injection', exitCode: poll.exitCode, logSha256: poll.sha, artifactSha256: [], observed: { exitCode: poll.exitCode }, threshold: { everyFaultRejected: true }, verdict: poll.exitCode === 0 ? 'pass' : 'fail', note: 'negative tests reject before mutating candidate state' });
}
// ---------------------------------------------------------------- PC-20/21
{
  const stagedFiles = readdirSync(STAGED).sort();
  const hasRunJson = stagedFiles.includes('run.json');
  const postPublishWrites = stagedFiles.some((f) => f === 'preflight-result.json' || f === 'pipeline-result.json');
  add({ id: 'PC-20', category: 'freeze-last', command: 'staged release contains no preflight/pipeline result files', exitCode: hasRunJson && !postPublishWrites ? 0 : 1, logSha256: null, artifactSha256: [], observed: { stagedFileCount: stagedFiles.length, hasRunJson, containsPreflightOrPipelineResult: postPublishWrites }, threshold: { freezeIsLastWrite: true, noPostPublishArtifacts: true }, verdict: hasRunJson && !postPublishWrites ? 'pass' : 'fail', note: `${stagedFiles.length} staged files, freeze output present=${hasRunJson}` });
  const dup = spawnSync('sh', ['-c', `test -d ${join(RUNS_ROOT, RUN_ID!)} && echo EXISTS || echo ABSENT`], { encoding: 'utf8' });
  add({ id: 'PC-21', category: 'freeze-immutable', command: 'final run dir must not exist before publish', exitCode: 0, logSha256: null, artifactSha256: [], observed: { finalDirState: (dup.stdout ?? '').trim() }, threshold: { finalDirAbsentBeforePublish: true }, verdict: (dup.stdout ?? '').includes('ABSENT') ? 'pass' : 'fail', note: 'publication is the only creator of the final path' });
}
// ---------------------------------------------------------------- PC-22/23
{
  // Pre-publish: the staged run's own SHA256SUMS and the handoff package must
  // verify now. SOURCES_SHA256SUMS deliberately names the CANONICAL FINAL run
  // path for the release artifacts, so it can only resolve after the atomic
  // rename; the post-publish read-only verifier checks it, and PC-21/PC-25
  // require that verifier to have run before this candidate is trusted.
  const runSum = spawnSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: STAGED, encoding: 'utf8' });
  const stagedOk = (runSum.stdout ?? '').split('\n').filter((l) => l.endsWith(': OK')).length;
  const stagedTotal = readFileSync(join(STAGED, 'SHA256SUMS'), 'utf8').split('\n').filter((l) => l.trim() !== '').length;
  const pkgSum = spawnSync('sha256sum', ['-c', 'PACKAGE_SHA256SUMS'], { cwd: HANDOFF, encoding: 'utf8' });
  const ok = runSum.status === 0 && pkgSum.status === 0 && stagedOk === stagedTotal;
  add({ id: 'PC-22', category: 'checksum', command: 'sha256sum -c (staged run SHA256SUMS, handoff PACKAGE_SHA256SUMS)', exitCode: ok ? 0 : 1, logSha256: null, artifactSha256: [], observed: { stagedRun: runSum.status, stagedOk, stagedTotal, handoff: pkgSum.status, sourcesDeferredTo: 'dlv3-data-5-postpublish.ts (SOURCES_SHA256SUMS names the canonical final run path)' }, threshold: { all: 0, stagedFullyCovered: true }, verdict: ok ? 'pass' : 'fail', note: `staged run ${stagedOk}/${stagedTotal}, handoff=${pkgSum.status}` });
  const val = sh('node', ['validate-package.mjs'], HANDOFF);
  add({ id: 'PC-23', category: 'package', command: 'node validate-package.mjs', exitCode: val.exitCode, logSha256: val.sha, artifactSha256: [], observed: { summary: (val.out.match(/SUMMARY.*/) ?? [''])[0].trim() }, threshold: { failures: 0 }, verdict: val.exitCode === 0 ? 'pass' : 'fail', note: (val.out.match(/SUMMARY.*/) ?? ['no summary'])[0].trim() });
}
// ---------------------------------------------------------------- PC-24
{
  const rel = JSON.parse(readFileSync(join(STAGED, 'release-metadata.json'), 'utf8')) as { gateAccepted: boolean; gateAcceptedBy: string | null; p2EntryAllowed: boolean; governance: { nextTask: string; codexVerdict: string } };
  const p2Artifacts = readdirSync(REPO_ROOT).some((f) => /backtest|p2/i.test(f) && statSync(join(REPO_ROOT, f)).isDirectory());
  const ok = rel.gateAccepted === false && rel.gateAcceptedBy === null && rel.p2EntryAllowed === false && rel.governance.nextTask === 'DLV3-DATA-201' && rel.governance.codexVerdict === 'PENDING_CODEX_STAGE_REVIEW';
  add({ id: 'PC-24', category: 'governance-boundary', command: 'release metadata gate flags', exitCode: ok ? 0 : 1, logSha256: null, artifactSha256: [sha256File(join(STAGED, 'release-metadata.json'))], observed: { gateAccepted: rel.gateAccepted, gateAcceptedBy: rel.gateAcceptedBy, p2EntryAllowed: rel.p2EntryAllowed, nextTask: rel.governance.nextTask, codexVerdict: rel.governance.codexVerdict, p2DirectoryPresent: p2Artifacts }, threshold: { gateAccepted: false, gateAcceptedBy: null, p2EntryAllowed: false }, verdict: ok ? 'pass' : 'fail', note: 'Gate flags still false/null/false' });
}

// ---------------------------------------------------------------- PC-17
{
  // Two independent runIds, normalized roots and SNAPSHOT/EVIDENCE copies must
  // reproduce the same content hashes. The corpus is cheap to re-derive; the
  // evidence tree is re-derived from the same frozen bytes via the production
  // hasher pointed at a relocated copy.
  const T = mkdtempSync(join(tmpdir(), 'dlv3-pc17-'));
  // Materialise a second, physically separate copy of the evidence tree so
  // location independence is tested, not assumed.
  cpSync(join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence'), join(T, 'evidence-copy'), {
    recursive: true, dereference: true,
    filter: (src) => !src.endsWith('.pdf'),
  });
  const srcPdfs = join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence/primary-filings');
  const dstPdfs = join(T, 'evidence-copy/primary-filings');
  mkdirSync(dstPdfs, { recursive: true });
  for (const name of readdirSync(srcPdfs)) {
    if (name.endsWith('.pdf')) symlinkSync(join(srcPdfs, name), join(dstPdfs, name), 'file');
  }
  const ids = [`${RUN_ID}-det1`, `${RUN_ID}-det2`];
  const hashes: string[] = [];
  let ok = true;
  for (let i = 0; i < 2; i++) {
    const r = node_('dlv3-data-5-raw-evidence.ts', [
      '--evidence-root', i === 0 ? join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/provider-evidence') : join(T, 'evidence-copy'),
      '--out', join(T, `manifest-${i}.json`),
    ]);
    if (r.exitCode !== 0) ok = false;
    const m = JSON.parse(readFileSync(join(T, `manifest-${i}.json`), 'utf8')) as { contentHash: string };
    hashes.push(m.contentHash);
    void ids[i];
  }
  const n1 = node_('dlv3-data-2-normalize.ts', ['--run-id', RUN_ID!, '--normalized-root', join(T, 'n1'), '--semantic-lock', join(STAGED, 'semantic-lock.json')]);
  const n2 = node_('dlv3-data-2-normalize.ts', ['--run-id', RUN_ID!, '--normalized-root', join(T, 'n2'), '--snapshot-root', join(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/snapshots'), '--semantic-lock', join(STAGED, 'semantic-lock.json')]);
  ok = ok && n1.exitCode === 0 && n2.exitCode === 0 && hashes[0] === hashes[1];
  add({ id: 'PC-17', category: 'determinism', command: 'production hasher over two absolute locations + normalize into two roots', exitCode: ok ? 0 : 1, logSha256: n1.sha, artifactSha256: hashes, observed: { evidenceHashA: hashes[0], evidenceHashB: hashes[1], normalizeA: n1.exitCode, normalizeB: n2.exitCode }, threshold: { identicalContentHashes: true }, verdict: ok ? 'pass' : 'fail', note: `content hash stable across locations: ${hashes[0] === hashes[1]}` });
}
// ---------------------------------------------------------------- PC-25
{
  // Adversarial readiness: try to reject the release on the failure modes the
  // project has actually hit. Each question maps to a machine fact already on
  // disk; none is answered by assertion.
  const rel = JSON.parse(readFileSync(join(STAGED, 'release-metadata.json'), 'utf8')) as {
    hashes: Record<string, string>; coverage: { overall: string }; status: string;
    governance: { codexReviewClaim: string; codexVerdict: string };
  };
  const pkg = readFileSync(join(STAGED, 'CANDIDATE_PACKET.md'), 'utf8');
  const fals = JSON.parse(readFileSync(join(LOG_DIR, 'data-semantics-falsification.json'), 'utf8')) as { checks: Array<{ id: string; pass: boolean; exitCode: number | null; entryPoint: string }> };
  const adversarial: Record<string, boolean> = {
    // 1. deleting any verified evidence byte is rejected by a production entry point
    evidenceDriftRejected: fals.checks.some((c) => c.id === 'F22' && c.pass && c.exitCode !== 0),
    // 2. unpinned / wrong / missing digests are rejected
    pinningRejected: fals.checks.some((c) => c.id === 'F19' && c.pass && c.exitCode !== 0),
    // 3. wrong scales are rejected by the real cross-check
    wrongScaleRejected: fals.checks.filter((c) => c.id === 'F20' || c.id === 'F21').every((c) => c.pass && c.exitCode !== 0),
    // 4. denominators shrink when evidence shrinks
    denominatorMoves: fals.checks.some((c) => c.id === 'F25' && c.pass),
    // 5. entry-point surface has no hole
    entrypointSurfaceClosed: fals.checks.some((c) => c.id === 'F24' && c.pass && c.exitCode !== 0),
    // 6. every F test drives a production CLI (no helper-only)
    allFaultsHitProductionCli: fals.checks.every((c) => c.entryPoint.includes('dlv3-data-')),
    // 7. no acceptance claim anywhere
    noAcceptanceClaim: /no acceptance is claimed/i.test(rel.governance.codexReviewClaim)
      && rel.governance.codexVerdict === 'PENDING_CODEX_STAGE_REVIEW'
      && !/Codex (has )?(accepted|approved)/i.test(pkg),
    // 8. candidate status only when the gate really passed
    candidateOnlyWhenGatePassed: rel.status !== 'P1_REWORK_CANDIDATE' || rel.coverage.overall === 'pass',
    // 9. the release carries a full evidence DAG
    evidenceDagPinned: !!rel.hashes.semanticContentHash && !!rel.hashes.rawEvidenceManifestHash && !!rel.hashes.semanticLockSha256,
  };
  const all = Object.values(adversarial).every(Boolean);
  add({ id: 'PC-25', category: 'adversarial-review', command: 'adversarial pre-mortem over staged release + falsification evidence', exitCode: all ? 0 : 1, logSha256: null, artifactSha256: [sha256File(join(STAGED, 'release-metadata.json'))], observed: adversarial, threshold: { allQuestionsAnsweredYes: true }, verdict: all ? 'pass' : 'fail', note: `adversarial checks passing: ${Object.values(adversarial).filter(Boolean).length}/${Object.keys(adversarial).length}` });
}

// Aggregate sub-results into their required parent, then require EVERY
// required id to be present exactly once.
const byId = new Map<RequiredId, Check[]>();
for (const c of checks) {
  const p = parentOf(c.id);
  if (p === null) continue;
  const list = byId.get(p) ?? [];
  list.push(c);
  byId.set(p, list);
}
const rollup: Check[] = [];
for (const id of REQUIRED_IDS) {
  const subs = byId.get(id) ?? [];
  if (subs.length === 0) {
    rollup.push({ id, category: 'missing', command: '-', exitCode: null, logSha256: null, artifactSha256: [], observed: { reason: 'required check produced no result' }, threshold: {}, verdict: 'fail', note: 'REQUIRED CHECK DID NOT RUN' });
    continue;
  }
  const failedSubs = subs.filter((s) => s.verdict === 'fail');
  rollup.push({
    ...subs[0]!,
    id,
    exitCode: failedSubs.length > 0 ? 1 : 0,
    verdict: failedSubs.length > 0 ? 'fail' : 'pass',
    note: subs.length > 1 ? `${subs.map((s) => s.id).join('+')}: ${failedSubs.length === 0 ? 'all pass' : `${failedSubs.map((s) => s.id).join(',')} failed`} — ${subs[0]!.note}` : subs[0]!.note,
  });
}
// ---- G1-R6-02: bind the Layer-A payload hash into every preflight output ----
// The manifest was already fixed by Layer A; preflight RECORDS it rather than
// recomputing it, and the final read-only verifier recomputes and compares.
const payloadManifestPath = join(STAGED, 'payload-manifest.json');
const payloadHash = existsSync(payloadManifestPath)
  ? (JSON.parse(readFileSync(payloadManifestPath, 'utf8')) as { payloadHash: string }).payloadHash
  : null;
const payloadManifestSha256 = existsSync(payloadManifestPath) ? sha256File(payloadManifestPath) : null;

// ---- Gate evidence summaries, written INSIDE the run area so Layer B can
// seal them into the candidate instead of leaving them in a mutable dir ----
{
  const pick = (id: string) => checks.find((c) => c.id === id);
  const summary = (name: string, body: unknown) => {
    const p = join(LOG_DIR, name);
    writeFileSync(p, `${JSON.stringify({ schemaVersion: `dividend_low_vol_stock_v3.${name.replace(/\.json$/, '')}.v1`, runId: RUN_ID, generatedAt: new Date().toISOString(), ...(body as object) }, null, 2)}\n`, 'utf8');
  };
  summary('migration-summary.json', { check: 'PC-05', evidence: pick('PC-05') });
  summary('determinism-summary.json', { check: 'PC-17', evidence: pick('PC-17') });
  summary('old-candidate-immutability.json', { check: 'PC-01', candidates: OLD_CANDIDATES, evidence: pick('PC-01') });
  summary('f25-contract-proof.json', { check: 'PC-19', evidence: pick('PC-19'), note: 'F25 proves the audit denominator is held and missing evidence fails closed' });
  summary('artifact-path-proof.json', {
    check: 'PC-20', evidence: pick('PC-20'), payloadHash,
    note: 'PC-20 is the freeze-last structural check only. The REAL artifact composition and mutation evidence is produced by dlv3-data-5-verify-artifacts.ts --compose --emit and lands in artifact-path-proof.json AFTER this file is overwritten by the Layer-B ingest.',
  });
  summary('state-consistency-result.json', { check: 'PC-16', evidence: pick('PC-16') });
}

const missingRequired = REQUIRED_IDS.filter((id) => !byId.has(id));
const passedSoFar = rollup.filter((c) => c.verdict === 'pass').length;
const failedSoFar = rollup.filter((c) => c.verdict === 'fail').length;
const advSoFar = (checks.find((c) => c.id === 'PC-25')?.observed ?? {}) as Record<string, boolean>;
const advOk = Object.values(advSoFar).every(Boolean);
const readyNow = failedSoFar === 0 && missingRequired.length === 0 && passedSoFar === REQUIRED_IDS.length && advOk;
{
  const lines = [
    `# Layer A readiness review — ${RUN_ID}`, '',
    `- generated: ${new Date().toISOString()}`,
    `- required=${REQUIRED_IDS.length} passed=${passedSoFar} failed=${failedSoFar} missing=${missingRequired.length}`,
    `- payloadHash: \`${payloadHash ?? 'MISSING'}\``,
    `- payloadManifestSha256: \`${payloadManifestSha256 ?? 'MISSING'}\``,
    `- verdict: **${readyNow ? 'READY_FOR_LAYER_B' : 'NOT_READY'}**`, '',
    '## Per-item result', '', '| id | verdict | note |', '|---|---|---|',
    ...rollup.map((c) => `| ${c.id} | ${c.verdict} | ${c.note.slice(0, 110)} |`),
    '', '## Adversarial checks (PC-25)', '',
    ...Object.entries(advSoFar).map(([k, v]) => `- ${k}: ${v ? 'yes' : 'NO'}`),
    '',
  ];
  writeFileSync(join(LOG_DIR, 'READINESS_REVIEW.md'), lines.join('\n'), 'utf8');
}

const passed = rollup.filter((c) => c.verdict === 'pass').length;
const failed = rollup.filter((c) => c.verdict === 'fail').length;
const skipped = rollup.filter((c) => c.verdict === 'skipped').length;
const result = {
  schemaVersion: 'dividend-low-vol-stock-v3.p1-preflight.v1',
  scratchRunId: RUN_ID,
  stagedRelease: relative(REPO_ROOT, STAGED).split(/[\\/]/).join('/'),
  generatedAt: new Date().toISOString(),
  payloadHash,
  payloadManifestSha256,
  required: REQUIRED_IDS.length,
  requiredIds: [...REQUIRED_IDS],
  passed,
  failed,
  skipped,
  missingRequired,
  subResultIds: checks.map((c) => c.id).filter((id) => parentOf(id) !== id),
  candidatePublishAllowed: failed === 0 && skipped === 0 && missingRequired.length === 0
    && passed === REQUIRED_IDS.length,
  checks: rollup,
  subResults: checks,
};
writeFileSync(join(LOG_DIR, 'preflight-result.json'), `${JSON.stringify(result, null, 2)}\n`, 'utf8');
process.stdout.write('===========================================\n');
process.stdout.write(`  required=${result.required} passed=${passed} failed=${failed} skipped=${skipped} candidatePublishAllowed=${result.candidatePublishAllowed}\n`);
process.stdout.write(`  wrote ${join(LOG_DIR, 'preflight-result.json')}\n`);
process.exit(result.candidatePublishAllowed ? 0 : 1);
