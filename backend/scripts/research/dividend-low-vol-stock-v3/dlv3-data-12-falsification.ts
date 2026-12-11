#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const argv = process.argv.slice(2);
const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return resolve(argv[index + 1]!); };
const inputs = { denominator: arg('denominator'), earlyManifest: arg('early-manifest'), earlyRoot: arg('early-root'), actions: arg('actions'), receipt: arg('action-receipt'), replay: arg('replay') };
const outputPath = arg('output'); const broad = resolve(import.meta.dirname, 'dlv3-data-12-broad-search.ts');
const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
type Json = Record<string, any>;
const originals = { denominator: JSON.parse(readFileSync(inputs.denominator, 'utf8')) as Json, actions: JSON.parse(readFileSync(inputs.actions, 'utf8')) as Json, receipt: JSON.parse(readFileSync(inputs.receipt, 'utf8')) as Json, replay: JSON.parse(readFileSync(inputs.replay, 'utf8')) as Json };
originals.receipt.payloadSha256 = sha(`${JSON.stringify(originals.actions, null, 2)}\n`);
type FaultOverlay = { maximumFactDate: string; missingPriceDate?: string; allocationFault?: 'per_name' | 'industry' | 'cash'; costBps?: number[] };
type Case = { id: string; expectedGuard?: string; expectChanged?: boolean; overlay?: FaultOverlay; mutate: (files: typeof originals) => void };
const cases: Case[] = [
  { id: 'F12-01-duplicate-action', expectedGuard: 'STAGE12_ACTION_DUPLICATE_IDENTITY', mutate: (files) => { files.actions.rows.push(structuredClone(files.actions.rows[0])); files.receipt.payloadSha256 = sha(`${JSON.stringify(files.actions, null, 2)}\n`); } },
  { id: 'F12-02-future-action-date', expectedGuard: 'STAGE12_ACTION_DATE_BOUNDARY', mutate: (files) => { files.actions.rows[0].noticeDate = '2025-10-01'; files.receipt.payloadSha256 = sha(`${JSON.stringify(files.actions, null, 2)}\n`); } },
  { id: 'F12-03-action-hash-drift', expectedGuard: 'STAGE12_INPUT_HASH_MISMATCH', mutate: (files) => { files.actions.rows[0].cashDividendPerShare += 0.000001; } },
  { id: 'F12-04-unbounded-action-payload', expectedGuard: 'STAGE12_ACTION_PAYLOAD_INVALID', mutate: (files) => { files.actions.serverBounded = false; files.receipt.payloadSha256 = sha(`${JSON.stringify(files.actions, null, 2)}\n`); } },
  { id: 'F12-05-invalid-action-ceiling', expectedGuard: 'STAGE12_ACTION_PAYLOAD_INVALID', mutate: (files) => { files.actions.ceiling = '2025-09-30'; files.receipt.payloadSha256 = sha(`${JSON.stringify(files.actions, null, 2)}\n`); } },
  { id: 'F12-06-denominator-shrink', expectedGuard: 'STAGE12_DENOMINATOR_INVALID', mutate: (files) => { files.denominator.trials.pop(); } },
  { id: 'F12-07-denominator-relabel', expectedGuard: 'STAGE12_DENOMINATOR_INVALID', mutate: (files) => { files.denominator.expectedTrials = 767; } },
  { id: 'F12-08-e17-unverified-excluded', expectChanged: true, mutate: (files) => { for (const row of files.replay.classificationRows) for (const evaluation of row.evaluations) if (evaluation.identity.fieldId === 'E17') evaluation.evidenceState = 'unverified'; } },
  { id: 'F12-09-missing-price', expectChanged: true, overlay: { maximumFactDate: '2021-11-01', missingPriceDate: '2021-11-01' }, mutate: () => {} },
  { id: 'F12-10-per-name-cap', expectedGuard: 'STAGE12_PER_NAME_CAP', overlay: { maximumFactDate: '2024-09-30', allocationFault: 'per_name' }, mutate: () => {} },
  { id: 'F12-11-industry-cap', expectedGuard: 'STAGE12_INDUSTRY_CAP', overlay: { maximumFactDate: '2024-09-30', allocationFault: 'industry' }, mutate: () => {} },
  { id: 'F12-12-weight-cash-conservation', expectedGuard: 'STAGE12_WEIGHT_CASH_CONSERVATION', overlay: { maximumFactDate: '2024-09-30', allocationFault: 'cash' }, mutate: () => {} },
  { id: 'F12-13-cost-direction', expectedGuard: 'STAGE12_COST_DIRECTION_INVALID', overlay: { maximumFactDate: '2024-09-30', costBps: [0, -5, 10] }, mutate: () => {} },
];
const root = mkdtempSync(resolve(tmpdir(), 'dlv3-stage12-input-falsification-'));
const materialize = (dir: string, files: typeof originals): Record<string, string> => { mkdirSync(dir, { recursive: true }); const paths: Record<string, string> = {}; for (const key of ['denominator', 'actions', 'receipt', 'replay'] as const) { paths[key] = resolve(dir, `${key}.json`); writeFileSync(paths[key]!, `${JSON.stringify(files[key], null, 2)}\n`); } return paths; };
const run = (dir: string, files: typeof originals, overlay?: FaultOverlay): { code: number | null; output: Buffer; semanticSha256: string | null; stderr: string } => { const paths = materialize(dir, files); const output = resolve(dir, 'result.json'); const args = ['--import', 'tsx', broad, '--denominator', paths.denominator!, '--early-manifest', inputs.earlyManifest, '--early-root', inputs.earlyRoot, '--actions', paths.actions!, '--action-receipt', paths.receipt!, '--replay', paths.replay!, '--limit', '1', '--output', output]; if (overlay) { const overlayPath = resolve(dir, 'fault-overlay.json'); writeFileSync(overlayPath, `${JSON.stringify(overlay, null, 2)}\n`); args.push('--fault-overlay', overlayPath); } const child = spawnSync(process.execPath, args, { encoding: 'utf8', env: { ...process.env, DLV3_STAGE12_FAULT_INJECTION: overlay ? '1' : '0' } }); const outputBytes = child.status === 0 ? readFileSync(output) : Buffer.alloc(0); let semanticSha256: string | null = null; if (child.status === 0) { const parsed = JSON.parse(outputBytes.toString('utf8')) as Json; semanticSha256 = sha(JSON.stringify({ results: parsed.results, candidateDetail: parsed.candidateDetail })); } return { code: child.status, output: outputBytes, semanticSha256, stderr: `${child.stderr}\n${child.stdout}` }; };
const results: Array<Record<string, unknown>> = [];
try {
  const work = resolve(root, 'work'); const control = run(work, structuredClone(originals));
  for (const item of cases) {
    const faultFiles = structuredClone(originals); item.mutate(faultFiles); const fault = run(work, faultFiles, item.overlay);
    const guardMatched = item.expectedGuard ? fault.code !== 0 && fault.stderr.includes(item.expectedGuard) : fault.code === 0;
    const stateChanged = item.expectChanged ? fault.semanticSha256 !== control.semanticSha256 : fault.code !== control.code;
    results.push({ id: item.id, expectedGuard: item.expectedGuard ?? 'E17_INPUT_EXCLUDED_FROM_ELIGIBILITY', controlExit: control.code, faultExit: fault.code, guardMatched, stateChanged });
  }
  const recovery = run(work, structuredClone(originals)); const recoveryIdentical = recovery.code === 0 && recovery.output.equals(control.output);
  for (const result of results) { result['recoveryExit'] = recovery.code; result['recoveryIdentical'] = recoveryIdentical; result['pass'] = control.code === 0 && result['guardMatched'] === true && result['stateChanged'] === true && recoveryIdentical; }
} finally { rmSync(root, { recursive: true, force: true }); }
const failed = results.filter((row) => !row['pass']); const report = { schemaVersion: 'dlv3.stage12-input-falsification.v2', total: results.length, passed: results.length - failed.length, failed: failed.length, skipped: 0, inputLayerMutations: results.length, results };
writeFileSync(outputPath, `${JSON.stringify(report, null, 2)}\n`); process.stdout.write(`${JSON.stringify({ total: report.total, passed: report.passed, failed: report.failed, skipped: 0 })}\n`); if (failed.length > 0) process.exitCode = 1;
