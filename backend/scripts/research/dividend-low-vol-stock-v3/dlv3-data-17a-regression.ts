#!/usr/bin/env node
import { execFileSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '../../..');
const argument = (name: string): string => {
  const index = process.argv.indexOf(`--${name}`);
  if (index < 0 || !process.argv[index + 1]) throw new Error(`ARGUMENT_MISSING:${name}`);
  return resolve(process.argv[index + 1]!);
};
const output = argument('output');
const cases = [
  ['tsc-backend', process.execPath, ['node_modules/typescript/bin/tsc', '--noEmit']],
  ['tsc-v3-scripts', process.execPath, ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.dlv3-scripts.json', '--noEmit']],
  ['prisma-validate', process.execPath, ['node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma']],
  ['stage17a-unit', process.execPath, ['--import', 'tsx', 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-unit.ts']],
  ['stage17a-falsification', process.execPath, ['--import', 'tsx', 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-falsification.ts']],
  ['first-open-idempotence', process.execPath, ['--import', 'tsx', 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-17a-first-open.ts']],
] as const;
const results: Array<{ id: string; exitCode: number; stdout: string }> = [];
for (const [id, command, args] of cases) {
  try {
    const stdout = execFileSync(command, [...args], { cwd: BACKEND, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
    results.push({ id, exitCode: 0, stdout: stdout.trim().slice(-2000) });
  } catch (error: any) {
    results.push({ id, exitCode: error.status ?? 1, stdout: `${error.stdout ?? ''}\n${error.stderr ?? ''}`.trim().slice(-2000) });
  }
}
const report = { schemaVersion: 'dlv3.stage17a-regression.v1', status: results.every((row) => row.exitCode === 0) ? 'PASS' : 'FAIL', results };
writeFileSync(output, `${JSON.stringify(report, null, 2)}\n`, { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ status: report.status, cases: results.map(({ id, exitCode }) => ({ id, exitCode })) })}\n`);
if (report.status !== 'PASS') process.exitCode = 1;
