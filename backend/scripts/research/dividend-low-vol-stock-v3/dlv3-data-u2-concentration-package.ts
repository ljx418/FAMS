#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const workspace = resolve(import.meta.dirname, '../../../..');
const backend = resolve(workspace, 'backend');
const runArgument = process.argv.find((value) => value.startsWith('--run-id='));
const reuseArgument = process.argv.find((value) => value.startsWith('--reuse-result-from='));
if (!runArgument) throw new Error('U2_CONCENTRATION_RUN_ID_REQUIRED');
const runId = runArgument.slice('--run-id='.length);
if (!/^DLV3-U2-CONCENTRATION-(?:C0|R1)-CODEX-\d{8}T\d{6}Z$/u.test(runId)) throw new Error('U2_CONCENTRATION_RUN_ID_INVALID');
const scratch = resolve(backend, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch');
const finalRoot = resolve(scratch, runId);
const staging = resolve(scratch, `.staging-${runId}`);
if (existsSync(finalRoot) || existsSync(staging)) throw new Error('U2_CONCENTRATION_CANDIDATE_EXISTS');
mkdirSync(staging, { recursive: false });

const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const runTsx = (script: string, args: string[]): void => {
  const result = spawnSync(process.execPath, [resolve(backend, 'node_modules/tsx/dist/cli.mjs'), resolve(backend, script), ...args], { cwd: backend, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (result.status !== 0) throw new Error(`U2_CONCENTRATION_SUBPROCESS_FAILED:${script}:${result.status}:${result.stderr}`);
  process.stdout.write(result.stdout);
};
const workspaceRelative = (path: string): string => relative(workspace, path).replaceAll('\\', '/');
const resultPath = resolve(staging, 'result.json');
if (reuseArgument) {
  const source = resolve(workspace, reuseArgument.slice('--reuse-result-from='.length), 'result.json');
  if (!source.startsWith(resolve(scratch, 'DLV3-U2-CONCENTRATION-C0-CODEX-')) || !existsSync(source)) throw new Error('U2_CONCENTRATION_REUSE_SOURCE_INVALID');
  copyFileSync(source, resultPath);
} else {
  runTsx('scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-run.ts', [`--output=${workspaceRelative(resultPath)}`]);
}
const verificationPath = resolve(staging, 'independent-verification.json');
runTsx('scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-verify.ts', [`--candidate=${workspaceRelative(staging)}`, `--output=${workspaceRelative(verificationPath)}`]);

const sources = [
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-run.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-package.ts',
  'backend/src/research/dividend-low-vol-stock-v3/tail-risk/engine.ts',
  'backend/src/research/dividend-low-vol-stock-v3/tail-risk/overlays.ts',
  'backend/src/research/dividend-low-vol-stock-v3/tail-risk/contracts.ts',
  'backend/tsconfig.dlv3-scripts.json',
];
for (const source of sources) { const target = resolve(staging, 'source-surface', source); mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(workspace, source), target); }
const frozenDocs = [
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/103_U2_CONCENTRATION_CHALLENGER_CONTRACT.md',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md',
  'docs/workflows/REGISTRY.md',
];
for (const source of frozenDocs) { const target = resolve(staging, 'frozen', source); mkdirSync(dirname(target), { recursive: true }); copyFileSync(resolve(workspace, source), target); }

const listFiles = (root: string): string[] => readdirSync(root, { withFileTypes: true }).flatMap((entry) => { const path = resolve(root, entry.name); return entry.isDirectory() ? listFiles(path) : [path]; }).sort();
const payloadEntries = listFiles(staging).map((path) => ({ path: relative(staging, path).replaceAll('\\', '/'), bytes: statSync(path).size, sha256: sha(readFileSync(path)) }));
const payloadManifest = { schemaVersion: 'dlv3.u2-concentration-payload-manifest.v1', exactSet: true, entries: payloadEntries, payloadTreeDigest: sha(JSON.stringify(payloadEntries)) };
writeFileSync(resolve(staging, 'payload-manifest.json'), `${JSON.stringify(payloadManifest)}\n`);
const result = JSON.parse(readFileSync(resultPath, 'utf8')) as { status: string; inputIdentity: Record<string, string>; decisions: Record<string, unknown>; trialLedger: Record<string, unknown> };
const verification = JSON.parse(readFileSync(verificationPath, 'utf8')) as { status: string; findings: string[]; counts: Record<string, number> };
if (verification.status !== 'VERIFIED' || verification.findings.length) throw new Error('U2_CONCENTRATION_INDEPENDENT_VERIFICATION_FAILED');
const candidate = {
  schemaVersion: 'dlv3.u2-concentration-candidate.v1', runId, status: result.status,
  contractVersion: 'dlv3.u2-concentration-challenger.v2.1',
  contractSha256: '1c9947c5068176204d5c8030dcb4ac939465679072c827f41cad1bb2e7a5343d',
  attempt: runId.includes('-R1-') ? 'R1' : 'C0', implementationOwner: 'Codex', readOnlyReviewer: 'independent_verifier_script',
  economicResultReusedFrom: reuseArgument ? reuseArgument.slice('--reuse-result-from='.length) : null,
  changedFiles: [
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-run.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-verify.ts',
    'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-u2-concentration-package.ts',
    'backend/tsconfig.dlv3-scripts.json',
    'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/103_U2_CONCENTRATION_CHALLENGER_CONTRACT.md',
    'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/CURRENT_STAGE_CHECKPOINT.md',
    'docs/workflows/REGISTRY.md',
  ],
  inputIdentity: result.inputIdentity, decisions: result.decisions, trialLedger: result.trialLedger,
  hashes: { resultSha256: sha(readFileSync(resultPath)), verificationSha256: sha(readFileSync(verificationPath)), payloadTreeDigest: payloadManifest.payloadTreeDigest },
  forbiddenActions: { productionDatabaseOpens: 0, productionServiceRestarts: 0, networkRequests: 0, holdoutRelabels: 0, schedulerMcpBrokerOrderCapitalActions: 0 },
  terminalGate: 'HUMAN_U2_CONCENTRATION_CHALLENGER_REVIEW', formalRelease: false,
};
writeFileSync(resolve(staging, 'CANDIDATE.json'), `${JSON.stringify(candidate)}\n`);
const sealEntries = listFiles(staging).map((path) => ({ path: relative(staging, path).replaceAll('\\', '/'), sha256: sha(readFileSync(path)) }));
writeFileSync(resolve(staging, 'SHA256SUMS'), `${sealEntries.map((row) => `${row.sha256}  ${row.path}`).join('\n')}\n`);
renameSync(staging, finalRoot);
process.stdout.write(`${JSON.stringify({ candidate: workspaceRelative(finalRoot), files: sealEntries.length + 1, sealSha256: sha(readFileSync(resolve(finalRoot, 'SHA256SUMS'))), payloadTreeDigest: payloadManifest.payloadTreeDigest, decisions: result.decisions })}\n`);

