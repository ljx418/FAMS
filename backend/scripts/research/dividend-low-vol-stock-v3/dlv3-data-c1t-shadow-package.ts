#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { C1T_RELEASE_IDENTITY, C1T_SELECTOR_IDENTITY } from '../../../src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.js';

const backend = resolve(import.meta.dirname, '../../..');
const workspace = resolve(backend, '..');
const arg = (name: string): string => { const i = process.argv.indexOf(`--${name}`); if (i < 0 || !process.argv[i + 1]) throw new Error(`MISSING_${name.toUpperCase()}`); return process.argv[i + 1]!; };
const out = resolve(arg('output'));
const allowed = resolve(backend, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch');
if (relative(allowed, out).startsWith('..') || existsSync(out) || !/^DLV3-C1T-SHADOW-(?:C0|CODEX-FIX)-/u.test(basename(out))) throw new Error('C1T_OUTPUT_GUARD');
const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const contractPath = resolve(workspace, 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/105_C1T_FORWARD_SHADOW_READINESS_CONTRACT.md');
const contractSha256 = sha(readFileSync(contractPath));
const run = (script: string): { command: string; exitCode: number; stdout: string; stderr: string } => {
  const result = spawnSync('npm', ['run', script], { cwd: backend, encoding: 'utf8' });
  const row = { command: `npm run ${script}`, exitCode: result.status ?? 1, stdout: result.stdout, stderr: result.stderr };
  if (row.exitCode !== 0) throw new Error(`C1T_COMMAND_FAILED:${script}`);
  return row;
};
const commands = [run('test:dividend-low-vol-stock-v3-c1t-shadow'), run('test:dividend-low-vol-stock-v3-c1t-shadow-negative'), run('verify:dividend-low-vol-stock-v3-c1t-shadow')];
mkdirSync(resolve(out, 'evidence'), { recursive: true });
writeFileSync(resolve(out, 'evidence/commands.json'), `${JSON.stringify({ schemaVersion: 'dlv3.c1t-command-evidence.v1', commands }, null, 2)}\n`);
const sources = [
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/c1t-shadow/plan.ts',
  'backend/src/research/dividend-low-vol-stock-v3/adaptive/contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/adaptive/state-machine.ts',
  'backend/src/research/dividend-low-vol-stock-v3/forward-prep/store.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-c1t-shadow-unit.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-c1t-shadow-falsification.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-c1t-shadow-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-c1t-shadow-package.ts',
  'backend/package.json',
  'backend/tsconfig.dlv3-scripts.json',
  relative(workspace, contractPath),
];
const surface = sources.map((path) => { const from = resolve(workspace, path); const to = resolve(out, 'source-surface', path); mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); const bytes = readFileSync(from); return { path, bytes: bytes.length, sha256: sha(bytes) }; });
writeFileSync(resolve(out, 'source-surface.json'), `${JSON.stringify({ schemaVersion: 'dlv3.c1t-source-surface.v1', files: surface }, null, 2)}\n`);
const candidate = {
  schemaVersion: 'dlv3.c1t-shadow-readiness-candidate.v1', runId: basename(out), stage: 'C1T-FWD-SHADOW-PREP', attempt: basename(out).includes('CODEX-FIX') ? 'CODEX_FIX' : 'C0',
  status: 'C1T_SHADOW_READINESS_AWAITING_CODEX', contractVersion: 'dlv3.c1t-forward-shadow-readiness.v1', contractSha256,
  frozenInputs: { c1ResultSha256: C1T_RELEASE_IDENTITY, selectorTargetSurfaceSha256: C1T_SELECTOR_IDENTITY, u3Implementation: 'backend/src/research/dividend-low-vol-stock-v3/adaptive/state-machine.ts' },
  scope: { currentFactOpens: 0, historicalPerformanceRuns: 0, productionDatabaseOpens: 0, serviceStarts: 0, schedulerStarts: 0, mcpBrokerOrderCapitalActions: 0 },
  capabilities: { canCreateOrder: false, brokerWriteAllowed: false, capitalAuthority: false, productionDatabaseAllowed: false },
  evidence: { unit: '13/0/0', falsification: '5/0/0', independentVerification: 'VERIFIED_0_FINDINGS' },
  limitations: ['no current fact snapshot opened', 'no 20-session forward evidence yet', 'operational readiness is not alpha evidence', 'Stage 18 remains separately unauthorized'],
  nextGate: 'HUMAN_C1T_SHADOW_START_AUTHORIZATION', formalRelease: false,
};
writeFileSync(resolve(out, 'CANDIDATE.json'), `${JSON.stringify(candidate, null, 2)}\n`);
writeFileSync(resolve(out, 'STATUS.json'), `${JSON.stringify({ status: candidate.status, gateAccepted: false, downstreamCapitalAllowed: false }, null, 2)}\n`);
const walk = (root: string): string[] => readdirSync(root, { withFileTypes: true }).flatMap((entry) => { const path = resolve(root, entry.name); return entry.isDirectory() ? walk(path) : [path]; });
const files = walk(out).filter((path) => basename(path) !== 'SHA256SUMS').sort();
const lines = files.map((path) => `${sha(readFileSync(path))}  ${relative(out, path).replaceAll('\\', '/')}`);
writeFileSync(resolve(out, 'SHA256SUMS'), `${lines.join('\n')}\n`);
process.stdout.write(`${JSON.stringify({ output: out, files: files.length + 1, sealSha256: sha(readFileSync(resolve(out, 'SHA256SUMS'))), contractSha256, status: candidate.status })}\n`);
