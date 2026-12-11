#!/usr/bin/env node
/**
 * DLV3-310 — the Gate 5 fixed regression battery.
 *
 * Every command is run FOR REAL and its REAL exit code, its stdout/stderr
 * hash and its artefact path are recorded. A filtered pipeline exit code is
 * never accepted in place of the command's own, and a baseline failure is
 * never renamed as non-blocking: the only expected non-zero exit is the
 * explicit refusal of the PRODUCTION database.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readFileSync, readSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const STAGED = resolve(arg('staged'));
const GATE4 = resolve(arg('gate4'));
const GATE3 = resolve(arg('gate3'));
const RAW_OHLC_ROOT = resolve(arg('raw-ohlc-root'));
const PROTOCOL = resolve(arg('protocol', join(BACKEND_ROOT, 'src/research/dividend-low-vol-stock-v3/protocol/protocol.v1.json')));
const OUT = join(STAGED, 'logs');
mkdirSync(OUT, { recursive: true });

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const S = 'scripts/research/dividend-low-vol-stock-v3/';

interface Step {
  id: string;
  command: string;
  exitCode: number | null;
  stdoutSha256: string;
  stderrSha256: string;
  artefact: string;
  note: string;
  expected: 'zero' | 'non-zero';
}

function run(id: string, cmd: string[], args: string[], note: string, cwd: string = BACKEND_ROOT, expected: 'zero' | 'non-zero' = 'zero'): Step {
  const r = spawnSync(cmd[0]!, [...cmd.slice(1), ...args], { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const artefact = `${id}.log`;
  writeFileSync(join(OUT, artefact), `${r.stdout ?? ''}${r.stderr ?? ''}`, 'utf8');
  const step: Step = {
    id,
    command: [cmd, ...args].join(' '),
    exitCode: r.status ?? null,
    stdoutSha256: sha256Of(r.stdout ?? ''),
    stderrSha256: sha256Of(r.stderr ?? ''),
    artefact: `logs/${artefact}`,
    note,
    expected,
  };
  process.stdout.write(`  exit ${String(step.exitCode)}  ${id}  (${note})\n`);
  return step;
}

const steps: Step[] = [];

// 1. the typechecks and the schema
steps.push(run('tsc-backend', ['node', 'node_modules/typescript/bin/tsc', '--noEmit'], [], 'the whole backend typecheck'));
steps.push(run('tsc-v3-scripts', ['node', 'node_modules/typescript/bin/tsc', '-p', 'tsconfig.dlv3-scripts.json', '--noEmit'], [], 'the research script typecheck'));
steps.push(run('prisma-validate', ['node', 'node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma'], [], 'the schema validation'));

// 2. the protocol chain and the accepted upstream
steps.push(run('protocol-v1', ['npm', 'run', '--silent', 'test:dividend-low-vol-stock-v3-protocol'], [], 'the frozen protocol verifier'));
steps.push(run('protocol-chain', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-4-protocol-verify.ts'), '--candidate', GATE4], [], 'the protocol chain of the accepted Gate 4 candidate'));
steps.push(run('gate4-accepted-checksum', ['bash', '-c', `cd ${GATE4} && sha256sum -c --quiet SHA256SUMS`], [], 'the accepted Gate 4 candidate is byte-intact'));
steps.push(run('gate4-accepted-sources', ['bash', '-c', `cd ${REPO_ROOT} && sha256sum -c --quiet ${GATE4}/SOURCES_SHA256SUMS`], [], 'the sealed source surface of the accepted Gate 4 candidate', REPO_ROOT));
steps.push(run('gate3-accepted-checksum', ['bash', '-c', `cd ${GATE3} && sha256sum -c --quiet SHA256SUMS`], [], 'the accepted Gate 3 candidate is byte-intact'));

// 3. the Gate 5 tests
steps.push(run('gate5-unit', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-unit.ts'), '--run-id', RUN_ID, '--root', STAGED], [], 'the Gate 5 unit and property tests'));
steps.push(run('gate5-falsification', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-falsification.ts'), '--run-id', RUN_ID, '--root', STAGED], [], 'the Gate 5 falsification matrix'));
steps.push(run('gate5-independent-verifier', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-verify.ts'), '--run-id', RUN_ID, '--root', STAGED, '--gate4', GATE4, '--protocol', PROTOCOL], [], 'the Gate 5 independent verification and its mutation suite'));

// 4. the determinism of the stage: the SAME inputs in TWO DIFFERENT absolute
//    scratch roots give the same journal, ledger and state-machine hashes
{
  const rootA = mkdtempSync(join(tmpdir(), 'dlv3-gate5-root-a-'));
  const rootB = mkdtempSync(join(tmpdir(), 'dlv3-gate5-root-b-'));
  steps.push(run('gate5-stage-determinism-root-a', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-stage.ts'), '--run-id', `${RUN_ID}-A`, '--gate4', GATE4, '--gate3', GATE3, '--root', rootA, '--raw-ohlc-root', RAW_OHLC_ROOT], [], 'the stage runs in the first absolute scratch root'));
  steps.push(run('gate5-stage-determinism-root-b', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-gate5-stage.ts'), '--run-id', `${RUN_ID}-B`, '--gate4', GATE4, '--gate3', GATE3, '--root', rootB, '--raw-ohlc-root', RAW_OHLC_ROOT], [], 'the stage runs in the second absolute scratch root'));
  // the runId and the absolute path are EXCLUDED: only the content is
  // compared, so two different scratch roots must agree
  const digestOf = (root: string): Record<string, string> => {
    const journal = readJsonSafe(join(root, 'gold', 'gate5-journal.json')) as { fixtures?: Array<{ fixture: string; journalHash: string; eventCount: number }> } | undefined;
    const daily = readJsonSafe(join(root, 'gold', 'gate5-daily-ledger.json')) as { fixtures?: Array<{ fixture: string; rows: Array<Record<string, number | string>> }> } | undefined;
    const machines = readJsonSafe(join(root, 'gold', 'gate5-state-machines.json')) as { fixtures?: Array<Record<string, unknown>> } | undefined;
    return {
      journal: sha256Of(JSON.stringify((journal?.fixtures ?? []).map((f) => ({ fixture: f.fixture, journalHash: f.journalHash, eventCount: f.eventCount })))),
      daily: sha256Of(JSON.stringify((daily?.fixtures ?? []).map((f) => ({ fixture: f.fixture, rows: f.rows })))),
      stateMachines: sha256Of(JSON.stringify(machines?.fixtures ?? [])),
    };
  };
  const hashA = digestOf(rootA);
  const hashB = digestOf(rootB);
  const same = hashA.journal === hashB.journal && hashA.daily === hashB.daily && hashA.stateMachines === hashB.stateMachines;
  writeFileSync(join(OUT, 'gate5-stage-determinism.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-determinism.v1',
    runId: RUN_ID,
    rootA,
    rootB,
    identical: same,
    hashA,
    hashB,
    note: 'the runId and the absolute path are excluded from the comparison: the journal, the daily ledger and the state machines must be identical',
  }, null, 2)}\n`, 'utf8');
  steps.push({
    id: 'gate5-stage-determinism-comparison',
    command: 'compare the journal, the daily ledger and the state machines of the two absolute scratch roots',
    exitCode: same ? 0 : 1,
    stdoutSha256: '',
    stderrSha256: '',
    artefact: 'logs/gate5-stage-determinism.json',
    note: same ? 'the two absolute scratch roots give the same hashes' : 'the stage is not path independent',
    expected: 'zero',
  });
  rmSafe(rootA);
  rmSafe(rootB);
}

// 5. the database boundary: a temporary migration and the explicit refusal
{
  steps.push(run('migration-applied', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-101-apply-pit-migration.ts'), '--keep-temp'], [], 'the temporary database migration'));
  const log = readFileSync(join(OUT, 'migration-applied.log'), 'utf8');
  const m = /"databasePath": "([^"]+)"/.exec(log);
  if (m) {
    steps.push(run('migration-already-applied', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-101-apply-pit-migration.ts'), '--database', m[1]!, '--in-place', '--keep-temp'], [], 'the second application reports already_applied with stable hashes'));
  }
  const devdb = join(BACKEND_ROOT, 'prisma/dev.db');
  const hashFile = (p: string): string | null => {
    if (!existsSync(p)) return null;
    const h = createHash('sha256');
    const fd = openSync(p, 'r');
    try {
      const buf = Buffer.alloc(1 << 20);
      for (;;) {
        const n = readSync(fd, buf, 0, buf.length, null);
        if (n <= 0) break;
        h.update(buf.subarray(0, n));
      }
    } finally { closeSync(fd); }
    return h.digest('hex');
  };
  const before = hashFile(devdb);
  steps.push(run('migration-production-refused', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-101-apply-pit-migration.ts'), '--database', 'prisma/dev.db', '--in-place'], [], 'the production database is refused (a non-zero exit is the CORRECT outcome)', BACKEND_ROOT, 'non-zero'));
  const after = hashFile(devdb);
  writeFileSync(join(OUT, 'production-database-refusal.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.gate5-production-refusal.v1',
    runId: RUN_ID,
    target: 'backend/prisma/dev.db',
    sha256Before: before,
    sha256After: after,
    unchanged: before === after,
    note: 'the refusal is the expected outcome; the target file must be byte-identical',
  }, null, 2)}\n`, 'utf8');
  if (before !== after) {
    steps.push({
      id: 'production-database-unchanged',
      command: 'compare the sha256 of backend/prisma/dev.db before and after',
      exitCode: 1,
      stdoutSha256: '',
      stderrSha256: '',
      artefact: 'logs/production-database-refusal.json',
      note: 'the production database changed',
      expected: 'zero',
    });
  } else {
    steps.push({
      id: 'production-database-unchanged',
      command: 'compare the sha256 of backend/prisma/dev.db before and after',
      exitCode: 0,
      stdoutSha256: '',
      stderrSha256: '',
      artefact: 'logs/production-database-refusal.json',
      note: 'the production database is byte-identical',
      expected: 'zero',
    });
  }
}

// 6. the old candidates stay byte-intact
for (const name of ['P1-completion-20261018T111538Z', 'P2-D208-CODEX-20261019T074234Z', 'P2-G2-CODEX-20261019T042736Z', 'P3-L2-20261019T095409Z', 'P3-L2R2-CODEX-20261020T144952Z', 'P4-S1R2-CODEX-20261024T062500Z']) {
  steps.push(run(`old-candidate-${name}`, ['bash', '-c', `cd ${join(REPO_ROOT, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs', name)} && sha256sum -c --quiet SHA256SUMS`], [], 'the old candidate is byte-intact'));
}

const failures = steps.filter((s) => (s.expected === 'zero' ? s.exitCode !== 0 : s.exitCode === 0));
const summary = {
  schemaVersion: 'dividend_low_vol_stock_v3.gate5-regression.v1',
  runId: RUN_ID,
  total: steps.length,
  passed: steps.length - failures.length,
  failed: failures.length,
  expectedNonZero: steps.filter((s) => s.expected === 'non-zero').map((s) => s.id),
  failures: failures.map((f) => ({ id: f.id, exitCode: f.exitCode, expected: f.expected })),
  steps,
};
writeFileSync(join(OUT, 'regression-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
process.stdout.write(`regression: ${summary.passed}/${summary.total} passed\n`);
for (const f of failures) process.stdout.write(`  FAILED ${f.id} exit=${String(f.exitCode)} expected=${f.expected}\n`);
process.exit(failures.length === 0 ? 0 : 1);

function readJsonSafe(p: string): unknown {
  try { return JSON.parse(readFileSync(p, 'utf8')); } catch { return undefined; }
}
function rmSafe(p: string): void {
  try { rmSync(p, { recursive: true, force: true }); } catch { /* the staged tree is not a debug directory */ }
}
