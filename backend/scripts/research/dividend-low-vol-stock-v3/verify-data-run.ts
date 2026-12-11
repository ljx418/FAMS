#!/usr/bin/env node
/**
 * Verifies the frozen P1 rework candidate run directory.
 *
 * Checks:
 *   - every required artifact exists;
 *   - every sha256 in SHA256SUMS matches the file;
 *   - every sha256 in SOURCES_SHA256SUMS matches the file;
 *   - run.json states P1_REWORK_CANDIDATE and gateAccepted=false;
 *   - coverage-L0 numbers agree with coverage-L0.json;
 *   - the falsification report has 0 failures.
 *
 * Exits 0 only when all of the above hold.
 */

import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = dirname(fileURLToPath(import.meta.url));
const BACKEND_ROOT = resolve(HERE, '..', '..', '..');
const REPO_ROOT = resolve(BACKEND_ROOT, '..');

const args = process.argv.slice(2);
const runDirArg = (() => {
  const i = args.indexOf('--run-dir');
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1]! : null;
})();
const RUN_DIR = runDirArg && runDirArg.startsWith('/')
  ? runDirArg
  : resolve(process.cwd(), runDirArg ?? 'data/gpt-audit/dividend-low-vol-stock-v3/runs/P1-rework-20260716T000000Z');

let failures = 0;
function check(label: string, cond: boolean, detail?: string): void {
  if (cond) {
    process.stdout.write(`  PASS  ${label}\n`);
  } else {
    failures += 1;
    process.stdout.write(`  FAIL  ${label}${detail ? `  ${detail}` : ''}\n`);
  }
}
function sha256(p: string): string {
  return createHash('sha256').update(readFileSync(p)).digest('hex');
}

process.stdout.write('DLV3 P1 rework candidate run verification\n');
process.stdout.write(`  runDir=${RUN_DIR}\n`);
process.stdout.write('============================================\n');

check('run directory exists', existsSync(RUN_DIR) && statSync(RUN_DIR).isDirectory());
if (!existsSync(RUN_DIR)) process.exit(1);

const REQUIRED = [
  'baseline-inventory.json',
  'l0-sample.json',
  'source-capability-matrix.json',
  'blocked-data-items.json',
  'coverage-L0.json',
  'coverage-L0.html',
  'normalization-stats.json',
  'falsification-results.json',
  'run.json',
  'SHA256SUMS',
  'SOURCES_SHA256SUMS',
];
for (const f of REQUIRED) {
  check(`required artifact present: ${f}`, existsSync(join(RUN_DIR, f)));
}

// SHA256SUMS
const sumsPath = join(RUN_DIR, 'SHA256SUMS');
if (existsSync(sumsPath)) {
  const lines = readFileSync(sumsPath, 'utf-8').split('\n').filter((l) => l.trim().length > 0);
  let ok = true;
  for (const line of lines) {
    const m = /^([0-9a-f]{64})\s+(.+)$/.exec(line);
    if (!m) { ok = false; continue; }
    const p = join(RUN_DIR, m[2]!);
    if (!existsSync(p) || sha256(p) !== m[1]) ok = false;
  }
  check(`SHA256SUMS verifies (${lines.length} entries)`, ok);
}

// SOURCES_SHA256SUMS
const srcSums = join(RUN_DIR, 'SOURCES_SHA256SUMS');
if (existsSync(srcSums)) {
  const lines = readFileSync(srcSums, 'utf-8').split('\n').filter((l) => l.trim().length > 0);
  let ok = true;
  for (const line of lines) {
    const m = /^([0-9a-f]{64})\s+(.+)$/.exec(line);
    if (!m) { ok = false; continue; }
    const p = resolve(REPO_ROOT, m[2]!);
    if (!existsSync(p) || sha256(p) !== m[1]) ok = false;
  }
  check(`SOURCES_SHA256SUMS verifies (${lines.length} entries)`, ok);
}

// run.json semantics
const runPath = join(RUN_DIR, 'run.json');
if (existsSync(runPath)) {
  const run = JSON.parse(readFileSync(runPath, 'utf-8')) as {
    status: string; gateAccepted: boolean; gateAcceptedBy: unknown;
    p2EntryAllowed: boolean; falsification: { passed: number; failed: number };
    protocolHash: string; blockers: { blockingCount: number };
  };
  check('run status is P1_REWORK_CANDIDATE', run.status === 'P1_REWORK_CANDIDATE', run.status);
  check('gateAccepted is false', run.gateAccepted === false);
  check('gateAcceptedBy is null (only Codex may accept)', run.gateAcceptedBy === null);
  check('p2EntryAllowed is false', run.p2EntryAllowed === false);
  check('falsification has zero failures', run.falsification.failed === 0);
  check('blocking items are recorded', run.blockers.blockingCount > 0, String(run.blockers.blockingCount));
  check('protocol hash is the frozen one',
    run.protocolHash === 'dae923d2d33119a8f8919c08a38a81c352d8d4746acca3cadeb8d35ab8552821');
}

// coverage consistency
const covPath = join(RUN_DIR, 'coverage-L0.json');
if (existsSync(covPath)) {
  const cov = JSON.parse(readFileSync(covPath, 'utf-8')) as {
    domains: Array<{ domain: string; numerator: number; denominator: number; coveragePct: number }>;
    p2EntryAllowed: boolean;
    falsification: { failed: number };
    tradeability: { aggregateEqualsRawOnly: boolean; aggregateNotEqualToRawPlusQfq: boolean };
  };
  let consistent = true;
  for (const d of cov.domains) {
    const expected = d.denominator === 0 ? 0 : Math.round((d.numerator / d.denominator) * 10000) / 100;
    if (Math.abs(expected - d.coveragePct) > 0.011) consistent = false;
    if (d.numerator > d.denominator) consistent = false;
  }
  check('every coverage percentage is consistent with its own numerator/denominator', consistent);
  check('coverage marks P2 entry as not allowed', cov.p2EntryAllowed === false);
  check('coverage reports zero falsification failures', cov.falsification.failed === 0);
  check('coverage asserts the raw-only tradeability invariant',
    cov.tradeability.aggregateEqualsRawOnly === true && cov.tradeability.aggregateNotEqualToRawPlusQfq === true);
}

// falsification detail
const falPath = join(RUN_DIR, 'falsification-results.json');
if (existsSync(falPath)) {
  const fal = JSON.parse(readFileSync(falPath, 'utf-8')) as {
    total: number; passed: number; failed: number;
    requiredIds: string[]; results: Array<{ id: string; pass: boolean }>;
  };
  const present = new Set(fal.results.map((r) => r.id));
  check('every required F01..F18 id is present',
    fal.requiredIds.every((id) => present.has(id)),
    fal.requiredIds.filter((id) => !present.has(id)).join(','));
  check('falsification has zero failures', fal.failed === 0, String(fal.failed));
}

// external re-verification from inside the run directory
try {
  const out = execFileSync('sha256sum', ['-c', 'SHA256SUMS'], { cwd: RUN_DIR, encoding: 'utf-8' });
  const expectedLines = readFileSync(join(RUN_DIR, 'SHA256SUMS'), 'utf-8')
    .split('\n').filter((l) => l.trim().length > 0).length;
  const okLines = out.split('\n').filter((l) => l.includes(': OK')).length;
  check('external `sha256sum -c SHA256SUMS` from inside the run dir passes',
    okLines === expectedLines,
    `${okLines} OK of ${expectedLines} expected`);
} catch (e) {
  check('external `sha256sum -c SHA256SUMS` from inside the run dir passes', false,
    String((e as { stderr?: string }).stderr ?? '').slice(0, 200));
}

process.stdout.write('============================================\n');
process.stdout.write(failures === 0 ? 'PASS: candidate run verified\n' : `FAIL: ${failures} run check(s)\n`);
process.exit(failures === 0 ? 0 : 1);
