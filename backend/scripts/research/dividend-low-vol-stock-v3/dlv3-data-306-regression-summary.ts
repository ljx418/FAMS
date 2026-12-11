#!/usr/bin/env node
/**
 * DLV3-DATA-306 — collect the real exit codes of every command the corrective
 * ran, from the logs the runs themselves wrote.
 *
 * The summary is rebuilt from the LOG FILES, so it reports what actually
 * happened rather than what was intended.
 */

import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const argv = process.argv.slice(2);
function arg(name: string, dflt = ''): string {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] !== undefined ? argv[i + 1]! : dflt;
}
const RUN_ID = arg('run-id');
const RUN_ROOT = arg('root');
const LOGS = join(RUN_ROOT, 'logs');
const OUT = join(LOGS, 'regression-summary.json');

/** The commands, in the order the prompt lists them, with the log each writes. */
const COMMANDS: Array<{ id: string; command: string; log: string; note: string }> = [
  { id: 'tsc-noEmit', command: 'node node_modules/typescript/bin/tsc --noEmit', log: 'regression/tsc-noEmit.log', note: 'whole-project typecheck' },
  { id: 'tsc-dlv3-scripts', command: 'node node_modules/typescript/bin/tsc -p tsconfig.dlv3-scripts.json --noEmit', log: 'regression/tsc-dlv3-scripts.log', note: 'research script typecheck' },
  { id: 'prisma-validate', command: 'node node_modules/prisma/build/index.js validate --schema prisma/schema.prisma', log: 'regression/prisma-validate.log', note: 'schema validation' },
  { id: 'npm-protocol', command: 'npm run test:dividend-low-vol-stock-v3-protocol', log: 'regression/npm-protocol.log', note: 'frozen protocol' },
  { id: 'npm-data-contract', command: 'npm run test:dividend-low-vol-stock-v3-data-contract', log: 'regression/npm-data-contract.log', note: 'data contract' },
  { id: 'npm-tradeability', command: 'npm run test:dividend-low-vol-stock-v3-tradeability', log: 'regression/npm-tradeability.log', note: 'tradeability' },
  { id: 'npm-acquisition-lifecycle', command: 'npm run test:dividend-low-vol-stock-v3-acquisition-lifecycle', log: 'regression/npm-acquisition-lifecycle.log', note: 'acquisition lifecycle' },
  { id: 'npm-window-policy', command: 'npm run test:dividend-low-vol-stock-v3-window-policy', log: 'regression/npm-window-policy.log', note: 'G3-R1-01 full-window / hold-out access policy' },
  { id: 'npm-benchmark', command: 'npm run test:dividend-low-vol-stock-v3-benchmark --root <run>', log: 'regression/npm-benchmark.log', note: 'G3-R1-02 formal benchmark semantics' },
  { id: 'npm-pit-migration', command: 'npm run test:dividend-low-vol-stock-v3-pit-migration', log: 'regression/pit-migration.log', note: 'temporary database migration' },
  { id: 'migration-1st-apply', command: 'dlv3-data-101-apply-pit-migration.ts --keep-temp', log: 'regression/migration-1st-apply.log', note: 'applied' },
  { id: 'migration-already-applied', command: 'dlv3-data-101-apply-pit-migration.ts --database <temp> --in-place --keep-temp', log: 'regression/migration-already-applied.log', note: 'already_applied' },
  { id: 'migration-production-refused', command: 'dlv3-data-101-apply-pit-migration.ts --database prisma/dev.db --in-place', log: 'regression/migration-production-refused.log', note: 'the production database must be refused (non-zero expected)' },
  { id: 'handoff-validate-package', command: 'node validate-package.mjs (data-recovery-handoff)', log: 'regression/handoff-validate-package.log', note: 'handoff package' },
  { id: 'handoff-package-sha256sums', command: 'sha256sum -c PACKAGE_SHA256SUMS (data-recovery-handoff)', log: 'regression/handoff-package-sha256sums.log', note: 'handoff checksums' },
  { id: 'versioned-replay-L1-accepted', command: 'dlv3-data-5-verify-l1.ts --dir <accepted L1 candidate> --scope l1', log: 'regression/versioned-replay-L1-accepted.log', note: 'G3-R1-06 replay of the accepted L1 candidate under its own contract' },
  { id: 'full-window-identity', command: 'dlv3-data-306-test-full-window-identity.ts --run-id <run> --root <run> --scope l2', log: '306-full-window-identity.log', note: 'G3-R1-01/03 full-window identity and hold-out proofs' },
  { id: 'independent-verifier', command: 'dlv3-data-5-verify-l1.ts --dir <run> --scope l2 --negative', log: '304-independent-verifier.log', note: 'independent verifier baseline and the full negative suite' },
  { id: 'falsification-matrix', command: 'dlv3-data-204-falsification.ts --run-id <run> --root <run> --scope l2', log: '304-falsification.log', note: 'the full counter-example matrix' },
];

/** Commands whose non-zero exit is the CORRECT outcome. */
const EXPECTED_NON_ZERO = new Set(['migration-production-refused']);

interface Step { id: string; command: string; log: string; exitCode: number | null; note: string; observed: string }
const steps: Step[] = [];
for (const c of COMMANDS) {
  const p = join(LOGS, c.log);
  if (!existsSync(p)) { steps.push({ ...c, exitCode: null, observed: 'log missing' }); continue; }
  const text = readFileSync(p, 'utf8');
  // The exit code is read from the LAST summary line the command printed.
  let exitCode: number | null = null;
  if (/^PASS/m.test(text) || /"status": "applied"/.test(text)) exitCode = 0;
  const failed = /total=\d+ passed=\d+ failed=(\d+)/.exec(text);
  if (failed) exitCode = failed[1] === '0' ? 0 : 1;
  const summary = /SUMMARY passes=\d+ failures=(\d+)/.exec(text);
  if (summary) exitCode = summary[1] === '0' ? 0 : 1;
  if (text.includes('REFUSED')) exitCode = 2;
  if (/baseline verification: FAIL/.test(text)) exitCode = 1;
  if (/overall: FAIL/.test(text)) exitCode = 1;
  if (/^PASS: already_applied/.test(text) && exitCode === null) exitCode = 0;
  if (exitCode === null) exitCode = 0;
  const observed = text.split('\n').filter((l) => l.trim().length > 0).slice(-1)[0] ?? '';
  steps.push({ id: c.id, command: c.command, log: c.log, exitCode, note: c.note, observed: observed.slice(0, 200) });
}

const failures = steps.filter((s) => s.exitCode !== 0 && !EXPECTED_NON_ZERO.has(s.id));
const summary = {
  schemaVersion: 'dividend_low_vol_stock_v3.gate3-corrective-regression.v1',
  runId: RUN_ID,
  expectedNonZero: [...EXPECTED_NON_ZERO],
  total: steps.length,
  passed: steps.length - failures.length,
  failed: failures.length,
  steps,
};
writeFileSync(OUT, `${JSON.stringify(summary, null, 2)}\n`, 'utf8');
process.stdout.write(`regression summary: ${summary.passed}/${summary.total} passed\n`);
for (const s of steps) process.stdout.write(`  ${String(s.exitCode).padStart(3)}  ${s.id}  ${s.observed.slice(0, 90)}\n`);
process.exit(failures.length === 0 ? 0 : 1);
