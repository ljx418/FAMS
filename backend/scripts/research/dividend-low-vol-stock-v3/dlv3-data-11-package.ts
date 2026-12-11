#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, relative, resolve, sep } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '../../..');
const WORKSPACE = resolve(BACKEND, '..');
const argv = process.argv.slice(2);
const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const root = resolve(arg('root'));
const allowedRoots = new Map([
  [resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE11-C0-CODEX-20261028T160000Z'), { runId: 'DLV3-STAGE11-C0-CODEX-20261028T160000Z', attempt: 'C0' }],
  [resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE11-R1-CODEX-20261028T180000Z'), { runId: 'DLV3-STAGE11-R1-CODEX-20261028T180000Z', attempt: 'R1' }],
]);
const identity = allowedRoots.get(root);
if (!identity || !root.startsWith(`${resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch')}${sep}`)) throw new Error('STAGE11_PACKAGE_ROOT_REFUSED');
const sha = (bytes: Buffer | string): string => createHash('sha256').update(bytes).digest('hex');
const hashFile = (path: string): string => sha(readFileSync(path));
const evidence = resolve(root, 'evidence');
const requiredEvidence = [
  'early-ohlc-acquisition-plan.json', 'early-ohlc-verification.json', 'early-ohlc-input-manifest.json',
  'broad-search-denominator.json', 'broad-search-results-enhanced-v2.json', 'variable-importance.json',
  'local-search-denominator.json', 'local-search-results.json', 'selection-receipt.json',
  'locked-candidate-denominator.json', 'locked-validation-result.json', 'research-verdict.json',
];
for (const name of requiredEvidence) if (!existsSync(resolve(evidence, name))) throw new Error(`STAGE11_REQUIRED_EVIDENCE_MISSING:${name}`);
if (identity.attempt === 'R1') for (const name of ['locked-validation-evidence-replay.json', 'r1-independent-verification.json', 'determinism-receipt.json']) if (!existsSync(resolve(evidence, name))) throw new Error(`STAGE11_R1_REQUIRED_EVIDENCE_MISSING:${name}`);

const sources = [
  'backend/src/research/dividend-low-vol-stock-v3/selection/allocator.ts',
  'backend/src/research/dividend-low-vol-stock-v3/training/contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/training/search-space.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-acquire-early-ohlc.py',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-baseline-audit.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-broad-search.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-early-ohlc-plan.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-early-ohlc-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-finalize.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-freeze-denominator.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-freeze-early-ohlc.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-freeze-local-denominator.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-package.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-r1-independent-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-select-candidate.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-unit.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-variable-importance.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-11-verify.ts',
  'backend/tsconfig.dlv3-scripts.json',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/34_STAGE11_TRAINING_RESEARCH_CONTRACT.md',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/36_STAGE11_INPUT_ENHANCEMENT_AUTHORIZATION.json',
];
const sourceSurface = resolve(root, 'source-surface');
if (existsSync(sourceSurface)) throw new Error('STAGE11_SOURCE_SURFACE_ALREADY_EXISTS');
mkdirSync(sourceSurface, { recursive: true });
const sourceEntries = sources.map((path) => {
  const absolute = resolve(WORKSPACE, path);
  const target = resolve(sourceSurface, path);
  mkdirSync(dirname(target), { recursive: true });
  copyFileSync(absolute, target);
  return { path, sha256: hashFile(absolute), bytes: statSync(absolute).size };
});
const sourceManifest = { schemaVersion: 'dlv3.stage11-source-closure.v1', exactSet: true, entries: sourceEntries, treeDigest: sha(sourceEntries.map((entry) => `${entry.sha256}  ${entry.path}\n`).join('')) };
writeFileSync(resolve(root, 'SOURCE_MANIFEST.json'), `${JSON.stringify(sourceManifest, null, 2)}\n`);
writeFileSync(resolve(root, 'SOURCES_SHA256SUMS'), sourceEntries.map((entry) => `${entry.sha256}  source-surface/${entry.path}`).join('\n') + '\n');

const verdict = JSON.parse(readFileSync(resolve(evidence, 'research-verdict.json'), 'utf8')) as Record<string, unknown>;
const early = JSON.parse(readFileSync(resolve(evidence, 'early-ohlc-input-manifest.json'), 'utf8')) as { counts: Record<string, number> };
const candidate = {
  schemaVersion: 'dlv3.stage11-research-candidate.v1', runId: identity.runId, attempt: identity.attempt, implementationOwner: 'Codex',
  status: verdict['status'], contractVersion: 'dlv3.stage11-training-research.v1', contractSha256: '48dccecace65e001144c7ac487e911287de77dce2417c61b3d142f6410f84f8f',
  authorizationSha256: 'ad2bbbc3c0e2e43dda89c713173f72dc867477f679dbc46951001e0fa26d05e5',
  inputEnhancement: { symbols: 508, partitions: early.counts['partitions'], rows: early.counts['rows'], range: ['2018-01-01', '2020-09-30'] },
  search: { broadTrials: 2048, localTrials: 351, lockedValidationScorings: 1, exposedDiagnosticScorings: 0 },
  verdictSha256: hashFile(resolve(evidence, 'research-verdict.json')), validationSha256: hashFile(resolve(evidence, 'locked-validation-result.json')),
  correctiveEvidence: identity.attempt === 'R1' ? { evidenceReplaySha256: hashFile(resolve(evidence, 'locked-validation-evidence-replay.json')), independentVerificationSha256: hashFile(resolve(evidence, 'r1-independent-verification.json')), determinismReceiptSha256: hashFile(resolve(evidence, 'determinism-receipt.json')) } : null,
  baseline: { version: '3.0.0-research', preserved: true, active: true },
  boundaries: { finalHoldoutReads: 0, productionDatabaseAccesses: 0, serviceStarts: 0, schedulerStarts: 0, mcpChanges: 0, brokerOrOrderCapabilities: 0 },
  nextGate: 'Stage 11 human research review', sourceClosure: { entries: sourceEntries.length, treeDigest: sourceManifest.treeDigest },
};
writeFileSync(resolve(root, 'CANDIDATE.json'), `${JSON.stringify(candidate, null, 2)}\n`);
writeFileSync(resolve(root, 'STATUS'), `${String(verdict['status'])}\n`);

const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const absolute = resolve(directory, entry.name);
  return entry.isDirectory() ? walk(absolute) : [absolute];
});
const files = walk(root).filter((path) => relative(root, path) !== 'SHA256SUMS').sort((a, b) => relative(root, a).localeCompare(relative(root, b)));
const lines = files.map((path) => `${hashFile(path)}  ${relative(root, path).split(sep).join('/')}`);
writeFileSync(resolve(root, 'SHA256SUMS'), `${lines.join('\n')}\n`);
const treeDigest = sha(`${lines.join('\n')}\n`);
process.stdout.write(`${JSON.stringify({ status: verdict['status'], files: files.length + 1, sealedEntries: lines.length, sourceEntries: sourceEntries.length, treeDigest, sha256sumsSha256: hashFile(resolve(root, 'SHA256SUMS')) })}\n`);
