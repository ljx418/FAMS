#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

const argv = process.argv.slice(2);
const arg = (name: string): string => { const i = argv.indexOf(`--${name}`); if (i < 0 || !argv[i + 1]) throw new Error(`missing --${name}`); return argv[i + 1]!; };
const root = resolve(arg('root'));
if (!/^DLV3-STAGE7B-C0-\d{8}T\d{6}Z-[A-Z0-9]+$/u.test(basename(root))) throw new Error(`STAGE7B_VERIFY_PATH_UNSAFE: ${root}`);
const status = JSON.parse(readFileSync(join(root, 'STATUS.json'), 'utf8')) as Record<string, unknown>;
const runId = String(status['runId']);
const generation = String(status['artifactGeneration']);
const out = join(root, 'studies', runId, generation);
const read = <T>(name: string): T => JSON.parse(readFileSync(join(out, name), 'utf8')) as T;
const findings: string[] = [];
const expect = (condition: boolean, message: string): void => { if (!condition) findings.push(message); };

const study = read<{ status: string; artifactGeneration: string; parentArtifactHash: string }>('study.json');
const denominator = read<{ calendar: { count: number; first: string; last: string }; families: Array<{ family: string; expectedCount: number; identitiesSha256: string }> }>('denominator.json');
const parameters = read<{ status: string; results: Array<{ identity: string; arm: string; status: string; parameters: Record<string, unknown>; result: { ledgerHash: string; fills: number; metrics: { totalReturn: number } } }> }>('parameter-neighborhood.json');
const stress = read<{ status: string; results: Array<{ identity: string; status: string; result: { ledgerHash: string; fills: number } }> }>('execution-stress.json');
const rolling = read<{ allResults: Array<{ identity: string; status: string; metrics: Record<string, unknown> | null }> }>('rolling-metrics.json');
const coverage = read<{ holdoutReads: number; rawOhlcSymbols: number; replayIdentities: number; parameterCells: number; stressCells: number; structureCells: number; counters: { stage7a: { opens: number }; stage7a1: { opens: number }; gate6: { opens: number } } }>('data-coverage.json');
const performance = read<Array<{ arm: string; center: { metrics: { totalReturn: number }; fills: number } }>>('performance.json');
const concentration = read<{ structures: Array<{ identity: string; status: string }> }>('concentration-and-attribution.json');
const inputSnapshot = read<{ openTrace: Array<{ path: string; minDate: string; maxDate: string; purpose: string }> }>('input-snapshot.json');
const csv = readFileSync(join(out, 'daily-equity.csv'), 'utf8').trim().split(/\r?\n/u).map((line) => line.split(','));

expect(status['status'] === 'DLV3_STAGE7_GATE7_CANDIDATE_AWAITING_CODEX', 'status is not the closed Gate 7 candidate terminal');
expect(generation === 'generation-0002' && study.artifactGeneration === generation, 'artifact generation drifted');
expect(study.parentArtifactHash === 'c97868aa5a79815f2cffabdb1c969b5f3adf36efe5c3fcb304f21e151583fede', 'generation-0001 parent artifact is not pinned');
expect(coverage.holdoutReads === 0 && status['holdoutReads'] === 0, 'hold-out read counter is non-zero');
expect(denominator.calendar.count === 726 && denominator.calendar.first === '2021-10-08' && denominator.calendar.last === '2024-09-30', 'research calendar drifted');
const counts = Object.fromEntries(denominator.families.map((row) => [row.family, row.expectedCount]));
expect(counts['weekly'] === 456 && counts['rolling'] === 324 && counts['calendar'] === 48 && counts['boundary_shift'] === 42 && counts['execution_delay'] === 9 && counts['parameter'] === 99 && counts['stress'] === 57, 'denominator counts drifted');
expect(denominator.families.every((row) => /^[a-f0-9]{64}$/u.test(row.identitiesSha256)), 'a denominator identity hash is absent');
expect(rolling.allResults.length === 879 && new Set(rolling.allResults.map((row) => row.identity)).size === 879, 'time-window exact identity set is not 879 unique rows');
expect(parameters.status === 'computed' && parameters.results.length === 99 && parameters.results.every((row) => row.status === 'computed'), 'the 99 parameter cells are incomplete');
expect(stress.status === 'computed' && stress.results.length === 57 && stress.results.every((row) => row.status === 'computed'), 'the 57 stress cells are incomplete');
expect(new Set(parameters.results.map((row) => row.identity)).size === 99 && new Set(stress.results.map((row) => row.identity)).size === 57, 'parameter or stress identities are duplicated');
expect(new Set(parameters.results.filter((row) => row.arm === 'R2').map((row) => row.result.ledgerHash)).size > 9, 'R2 core/satellite parameters do not change the replay');
expect(performance.every((row) => row.center.fills > 0 && Number.isFinite(row.center.metrics.totalReturn)), 'a center arm has no real fills or return');
expect(concentration.structures.length === coverage.structureCells && concentration.structures.every((row) => row.status === 'computed'), 'structure stability denominator is incomplete');
expect(coverage.rawOhlcSymbols === 508 && coverage.replayIdentities === 10800 && coverage.parameterCells === 99 && coverage.stressCells === 57, 'accepted input counts drifted');
expect(coverage.counters.gate6.opens === 9 && coverage.counters.stage7a1.opens >= 511, 'the nine G6 oracles or supplemental input trace is incomplete');
expect(inputSnapshot.openTrace.length === coverage.counters.stage7a.opens + coverage.counters.stage7a1.opens + coverage.counters.gate6.opens, 'open trace count does not conserve adapter counters');
expect(inputSnapshot.openTrace.every((entry) => entry.maxDate <= '2024-09-30' && entry.minDate < '2025-10-01'), 'the open trace contains a forbidden date range');

expect(csv[0]!.join(',') === 'date,R0,R1,R2' && csv.length === 727, 'daily-equity exact shape drifted');
for (let column = 1; column <= 3; column += 1) {
  const first = Number(csv[1]![column]); const last = Number(csv.at(-1)![column]); const observed = last / first - 1;
  const reported = performance.find((row) => row.arm === csv[0]![column])?.center.metrics.totalReturn;
  expect(reported !== undefined && Math.abs(observed - reported) < 1e-12, `${csv[0]![column]} total return is not independently reproduced`);
}

function inspect(value: unknown, path: string): void {
  if (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(value) && value > '2024-09-30') findings.push(`${path} carries a date after the cutoff: ${value}`);
  else if (Array.isArray(value)) value.forEach((item, index) => inspect(item, `${path}[${index}]`));
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value as Record<string, unknown>)) inspect(item, `${path}.${key}`);
}
for (const name of ['study.json', 'denominator.json', 'input-snapshot.json', 'data-coverage.json', 'performance.json', 'rolling-metrics.json', 'start-date-sensitivity.json', 'parameter-neighborhood.json', 'regime-stability.json', 'execution-stress.json', 'concentration-and-attribution.json', 'failed-windows.json']) inspect(read(name), name);

const report = { schemaVersion: 'dlv3.stage7b-independent-verification.v2', runId, generation, verdict: findings.length === 0 ? 'VERIFIED' : 'FAILED', findings, checks: 23, sha256: createHash('sha256').update(JSON.stringify(findings)).digest('hex') };
const outputIndex = process.argv.indexOf('--output');
if (outputIndex >= 0 && process.argv[outputIndex + 1]) writeFileSync(process.argv[outputIndex + 1]!, `${JSON.stringify(report, null, 2)}\n`);
process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
process.exitCode = findings.length === 0 ? 0 : 1;
