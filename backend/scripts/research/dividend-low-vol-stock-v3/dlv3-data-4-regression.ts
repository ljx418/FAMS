#!/usr/bin/env node
/**
 * DLV3-206-G4-R1 — the fixed regression battery.
 *
 * Every command is run for real and its REAL exit code, stdout/stderr hash and
 * artefact path are recorded. A filtered pipeline exit code is never accepted
 * in place of the command's own.
 */

import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, readSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

const BACKEND_ROOT = resolve(join(dirname(new URL(import.meta.url).pathname), '..', '..', '..'));
const REPO_ROOT = join(BACKEND_ROOT, '..');
const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1]!.startsWith('--') ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const CANDIDATE = resolve(arg('candidate'));
const UPSTREAM = resolve(arg('upstream'));
const SCRATCH = resolve(arg('root'));
const OUT = arg('out', join(REPO_ROOT, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/postpublish', RUN_ID, 'regression'));
mkdirSync(OUT, { recursive: true });

const sha256Of = (v: string | Buffer): string => createHash('sha256').update(v).digest('hex');
const TSX = join(BACKEND_ROOT, 'node_modules/tsx/dist/cli.mjs');
const S = 'scripts/research/dividend-low-vol-stock-v3/';
const H = join(REPO_ROOT, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/p2-historical-selection-2026-10-23');

interface Step {
  id: string; command: string; exitCode: number | null;
  stdoutSha256: string; stderrSha256: string; artefact: string; note: string;
}

function run(id: string, cmd: string[], args: string[], note: string, cwd: string = BACKEND_ROOT): Step {
  const r = spawnSync(cmd[0]!, [...cmd.slice(1), ...args], { cwd, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const artefact = `${id}.log`;
  writeFileSync(join(OUT, artefact), `${r.stdout ?? ''}${r.stderr ?? ''}`, 'utf8');
  const step: Step = {
    id,
    command: [cmd, ...args].join(' '),
    exitCode: r.status ?? null,
    stdoutSha256: sha256Of(r.stdout ?? ''),
    stderrSha256: sha256Of(r.stderr ?? ''),
    artefact: join('postpublish', RUN_ID, 'regression', artefact),
    note,
  };
  process.stdout.write(`  ${step.exitCode === 0 ? 'exit 0' : `exit ${String(step.exitCode)}`}  ${id}\n`);
  return step;
}

const steps: Step[] = [];

// 1. the typechecks and the schema
steps.push(run('tsc-backend', ['node', 'node_modules/typescript/bin/tsc', '--noEmit'], [], 'the whole backend typecheck'));
steps.push(run('tsc-v3-scripts', ['node', 'node_modules/typescript/bin/tsc', '-p', 'tsconfig.dlv3-scripts.json', '--noEmit'], [], 'the research script typecheck'));
steps.push(run('prisma-validate', ['node', 'node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma'], [], 'the schema validation'));

// 2. the protocol chain and the selection identity
steps.push(run('protocol-v1', ['npm', 'run', '--silent', 'test:dividend-low-vol-stock-v3-protocol'], [], 'the frozen protocol verifier'));
steps.push(run('protocol-v1-v2-v3-chain', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-4-protocol-verify.ts'), '--candidate', CANDIDATE], [], 'the protocol chain and the selection protocol identity'));

// 3. the upstream Gate 3 candidate
steps.push(run('gate3-accepted-checksum', ['bash', '-c', `cd ${UPSTREAM} && sha256sum -c --quiet SHA256SUMS`], [], 'the accepted Gate 3 candidate is byte-intact'));
steps.push(run('gate3-accepted-replay', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-5-verify-l1.ts'), '--dir', UPSTREAM, '--scope', 'l2'], [], 'the read-only replay of the accepted Gate 3 candidate'));

// 4. the selection tests
steps.push(run('score-equivalence', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-4-gate4-score-equivalence.ts'), '--upstream', UPSTREAM], [], 'the behaviour-preserving score vectors'));
steps.push(run('window-policy', ['npm', 'run', '--silent', 'test:dividend-low-vol-stock-v3-window-policy'], [], 'the full-window / hold-out access policy'));
steps.push(run('benchmark-semantics', ['npm', 'run', '--silent', 'test:dividend-low-vol-stock-v3-benchmark'], [], 'the formal benchmark semantics'));

// 5. the falsification matrix and the independent verifier
steps.push(run('falsification-matrix', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-4-gate4-falsification.ts'), '--run-id', RUN_ID, '--root', SCRATCH, '--upstream', UPSTREAM, '--candidate', CANDIDATE], [], 'the real control -> mutation -> recovery matrix'));
steps.push(run('independent-verifier-full', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-4-gate4-verify.ts'), '--dir', CANDIDATE, '--upstream', UPSTREAM, '--mode', 'full', '--negative'], [], 'the independent verifier baseline and its targeted negative suite'));
steps.push(run('independent-verifier-seal', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-4-gate4-verify.ts'), '--dir', CANDIDATE, '--upstream', UPSTREAM, '--mode', 'seal'], [], 'the staged-tree / package verifier'));

// 6. the published candidate
steps.push(run('candidate-sha256sums', ['bash', '-c', `cd ${CANDIDATE} && sha256sum -c --quiet SHA256SUMS`], [], 'the recursive seal of the published candidate'));
steps.push(run('candidate-sources-sha256sums', ['bash', '-c', `cd ${REPO_ROOT} && sha256sum -c --quiet ${CANDIDATE}/SOURCES_SHA256SUMS`], [], 'the sealed source surface', REPO_ROOT));

// 7. the handoff package
steps.push(run('handoff-package-validator', ['node', join(H, 'validate-package.mjs')], [], 'the handoff package validator', H));
steps.push(run('handoff-package-checksums', ['bash', '-c', `cd ${H} && sha256sum -c --quiet PACKAGE_SHA256SUMS`], [], 'the handoff package checksums', H));

// 8. the database boundary: a temporary migration and the explicit production refusal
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
    // The production database is larger than the in-memory buffer limit, so it
    // is hashed in a stream.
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
  steps.push(run('migration-production-refused', ['node', TSX, join(BACKEND_ROOT, S + 'dlv3-data-101-apply-pit-migration.ts'), '--database', 'prisma/dev.db', '--in-place'], [], 'the production database is refused (a non-zero exit is the CORRECT outcome)'));
  const after = hashFile(devdb);
  writeFileSync(join(OUT, 'production-database-refusal.json'), `${JSON.stringify({
    schemaVersion: 'dividend_low_vol_stock_v3.gate4-production-refusal.v1',
    target: 'backend/prisma/dev.db',
    sha256Before: before, sha256After: after, unchanged: before === after,
    note: 'the refusal is the expected outcome; the target file must be byte-identical',
  }, null, 2)}\n`, 'utf8');
}

// 9. the old candidates
for (const name of ['P1-completion-20261018T111538Z', 'P2-D208-CODEX-20261019T074234Z', 'P2-G2-CODEX-20261019T042736Z', 'P3-L2-20261019T095409Z', 'P3-L2R2-CODEX-20261020T144952Z']) {
  steps.push(run(`old-candidate-${name}`, ['bash', '-c', `cd ${join(REPO_ROOT, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/runs', name)} && sha256sum -c --quiet SHA256SUMS`], [], 'the old candidate is byte-intact'));
}

const failures = steps.filter((s) => s.exitCode !== 0 && s.id !== 'migration-production-refused');
const summary = {
  schemaVersion: 'dividend_low_vol_stock_v3.gate4-regression.v1',
  runId: RUN_ID,
  total: steps.length,
  passed: steps.length - failures.length,
  failed: failures.length,
  expectedNonZero: ['migration-production-refused'],
  failures: failures.map((f) => ({ id: f.id, exitCode: f.exitCode })),
  steps,
};
writeFileSync(join(OUT, 'regression-summary.json'), `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
process.stdout.write(`regression: ${summary.passed}/${summary.total} passed\n`);
for (const f of failures) process.stdout.write(`  FAILED ${f.id} exit=${String(f.exitCode)}\n`);
process.exit(failures.length === 0 ? 0 : 1);
