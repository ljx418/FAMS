#!/usr/bin/env node
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { BACKEND, parseArg, sha256 } from './dlv3-data-13-common.js';

const denominatorA = parseArg('denominator-a'); const resultsA = parseArg('results-a'); const denominatorB = parseArg('denominator-b'); const resultsB = parseArg('results-b'); const determinismOutput = parseArg('determinism-output'); const regressionOutput = parseArg('regression-output');
const identities = { denominatorA: sha256(readFileSync(denominatorA)), denominatorB: sha256(readFileSync(denominatorB)), resultsA: sha256(readFileSync(resultsA)), resultsB: sha256(readFileSync(resultsB)) }; const identical = identities.denominatorA === identities.denominatorB && identities.resultsA === identities.resultsB; writeFileSync(determinismOutput, `${JSON.stringify({ schemaVersion: 'dlv3.stage13-determinism.v1', rootsDifferent: resolve(denominatorA, '..') !== resolve(denominatorB, '..'), identical, identities }, null, 2)}\n`);
const commands = [
  { id: 'tsc-backend', command: process.execPath, args: ['node_modules/typescript/bin/tsc', '--noEmit'] },
  { id: 'tsc-v3-scripts', command: process.execPath, args: ['node_modules/typescript/bin/tsc', '-p', 'tsconfig.dlv3-scripts.json', '--noEmit'] },
  { id: 'prisma-validate', command: process.execPath, args: ['node_modules/prisma/build/index.js', 'validate', '--schema', 'prisma/schema.prisma'] },
  { id: 'stage13-unit', command: process.execPath, args: ['--import', 'tsx', 'scripts/research/dividend-low-vol-stock-v3/dlv3-data-13-unit.ts'] }
];
const rows = commands.map((row) => { const child = spawnSync(row.command, row.args, { cwd: BACKEND, encoding: 'utf8' }); return { id: row.id, exitCode: child.status, stdoutSha256: sha256(child.stdout ?? ''), stderrSha256: sha256(child.stderr ?? '') }; }); const failed = rows.filter((row) => row.exitCode !== 0); writeFileSync(regressionOutput, `${JSON.stringify({ schemaVersion: 'dlv3.stage13-regression.v1', rows, passed: rows.length - failed.length, failed: failed.length }, null, 2)}\n`); process.stdout.write(`${JSON.stringify({ identical, regressionPassed: rows.length - failed.length, regressionFailed: failed.length })}\n`); if (!identical || failed.length) process.exitCode = 1;
