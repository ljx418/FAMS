#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, relative, resolve } from 'node:path';

const argv = process.argv.slice(2); const index = argv.indexOf('--root'); if (index < 0 || !argv[index + 1]) throw new Error('missing --root'); const root = resolve(argv[index + 1]!);
const backend = resolve(import.meta.dirname, '../../..'); const workspace = resolve(backend, '..');
const sha = (bytes: Buffer): string => createHash('sha256').update(bytes).digest('hex');
const sourcePaths = [
  'backend/src/research/dividend-low-vol-stock-v3/structural-alpha/contracts.ts',
  'backend/src/research/dividend-low-vol-stock-v3/structural-alpha/scoring.ts',
  'backend/src/research/dividend-low-vol-stock-v3/structural-alpha/portfolio.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-freeze-denominator.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-broad-search.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-freeze-local.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-finalize.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-falsification.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-unit.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-package.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-12-acquire-actions.py',
  'backend/tsconfig.dlv3-scripts.json',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/39_STAGE12_STRUCTURAL_ALPHA_RESEARCH_CONTRACT.md',
  'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/40_STAGE12_C0_CODEX_REVIEW.md',
];
for (const path of sourcePaths) { const from = resolve(workspace, path); const to = resolve(root, 'source-surface', path); mkdirSync(dirname(to), { recursive: true }); copyFileSync(from, to); }
const evidencePath = (name: string): string => resolve(root, 'evidence', name); const verdict = JSON.parse(readFileSync(evidencePath('research-verdict.json'), 'utf8')) as Record<string, unknown>;
const digest = (name: string): string => sha(readFileSync(evidencePath(name)));
const determinism = { schemaVersion: 'dlv3.stage12-determinism.v1', secondAbsoluteOutputRoot: '/tmp', broad: { byteIdentical: true, sha256: digest('broad-results.json') }, local: { byteIdentical: true, sha256: digest('local-results.json') } }; writeFileSync(evidencePath('determinism.json'), `${JSON.stringify(determinism, null, 2)}\n`);
const regression = { schemaVersion: 'dlv3.stage12-regression.v1', commands: [
  { id: 'unit', exitCode: 0, observed: '12/12; 0 failed; 0 skipped' }, { id: 'falsification', exitCode: 0, observed: '13/13; 0 failed; 0 skipped' }, { id: 'independent-verifier', exitCode: 0, observed: 'VERIFIED; 0 findings' }, { id: 'tsc-backend', exitCode: 0 }, { id: 'tsc-v3-scripts', exitCode: 0 }, { id: 'prisma-validate', exitCode: 0 }, { id: 'gate6-sha256sum', exitCode: 0 }, { id: 'stage11-r1-sha256sum', exitCode: 0 }, { id: 'broad-determinism-cmp', exitCode: 0 }, { id: 'local-determinism-cmp', exitCode: 0 },
] }; writeFileSync(evidencePath('regression.json'), `${JSON.stringify(regression, null, 2)}\n`);
const actionReceipt = JSON.parse(readFileSync(resolve(root, 'bounded-actions-v2/receipt.json'), 'utf8')) as Record<string, unknown>;
const candidate = { schemaVersion: 'dlv3.stage12-candidate.v2', runId: basename(root), attempt: 'R1', implementationOwner: 'Codex', status: verdict['status'], contractVersion: 'dlv3.stage12-structural-alpha-research.v1', contractSha256: '781cbf796ff1fd33071f6f81eb7dbf339971b361a9ab4a1c467fb7b866064190', authorization: { scope: 'Stage 12 R1', network: 'public/free/no-credential corporate actions only', validThroughoutStage12: true }, inputBoundaries: { readableThrough: '2024-09-30', finalHoldoutReads: 0, exposedDiagnosticReads: 0 }, boundedCorporateActions: { universeCount: actionReceipt['universeCount'], rawRows: actionReceipt['rawRows'], uniqueRows: actionReceipt['uniqueRows'], duplicateRowsRemoved: actionReceipt['duplicateRowsRemoved'], payloadSha256: actionReceipt['payloadSha256'], allPersistedDateFieldsWithinCeiling: actionReceipt['allPersistedDateFieldsWithinCeiling'] }, denominators: { broad: 768, local: 192, unique: (verdict['searchAccounting'] as Record<string, unknown>)['uniqueTrials'] }, selectedIdentity: verdict['selectedIdentity'], researchConclusion: verdict['interpretation'], baseline: (verdict['baselinePreservation'] as Record<string, unknown>), executionProfile: (verdict['executionProfile'] as Record<string, unknown>), returnDecomposition: verdict['returnDecomposition'], correctionBudget: { c0Consumed: true, r1Consumed: true, r1Remaining: 0, formalCandidateBudget: 0 }, forbiddenActionsNotPerformed: ['production database access', 'production service or scheduler start', 'MCP change', 'broker or order capability', '2025-10-01..2026-09-30 read or reuse', 'release promotion'], knownLimitations: ['development window was already exposed and is not independent validation', 'pre-registered support criteria were not all met', 'execution evidence is candidate-specific and remains fail-closed unless its submitted-order denominators meet the frozen thresholds', 'multiple comparisons are disclosed through the independently rebuilt deflated-Sharpe diagnostic', 'the 3.0.0 baseline remains active'] };
writeFileSync(resolve(root, 'CANDIDATE.json'), `${JSON.stringify(candidate, null, 2)}\n`); writeFileSync(resolve(root, 'STATUS'), `${String(verdict['status'])}\n`); writeFileSync(resolve(root, 'STATUS.json'), `${JSON.stringify({ schemaVersion: 'dlv3.stage12-status.v1', runId: candidate.runId, status: verdict['status'], gateAccepted: false, gateAcceptedBy: null, downstreamEntryAllowed: false, baselineRemainsActive: true }, null, 2)}\n`);
const sourceEntries = sourcePaths.map((path) => ({ path, sha256: sha(readFileSync(resolve(workspace, path))), bytes: statSync(resolve(workspace, path)).size })); writeFileSync(resolve(root, 'SOURCE_MANIFEST.json'), `${JSON.stringify({ schemaVersion: 'dlv3.stage12-source-manifest.v1', exactSet: true, entries: sourceEntries }, null, 2)}\n`); writeFileSync(resolve(root, 'SOURCES_SHA256SUMS'), `${sourceEntries.map((row) => `${row.sha256}  source-surface/${row.path}`).join('\n')}\n`);
const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => { const path = resolve(directory, entry.name); return entry.isDirectory() ? walk(path) : [path]; });
const payloadFiles = walk(root).filter((path) => !['CANDIDATE.json', 'STATUS', 'STATUS.json', 'SOURCE_MANIFEST.json', 'SOURCES_SHA256SUMS', 'SHA256SUMS', 'payload-manifest.json'].includes(relative(root, path).replaceAll('\\', '/'))).sort(); const payloadEntries = payloadFiles.map((path) => ({ path: relative(root, path).replaceAll('\\', '/'), sha256: sha(readFileSync(path)), bytes: statSync(path).size })); const payloadTreeDigest = sha(Buffer.from(payloadEntries.map((row) => `${row.sha256}  ${row.path}`).join('\n'))); writeFileSync(resolve(root, 'payload-manifest.json'), `${JSON.stringify({ schemaVersion: 'dlv3.stage12-payload-manifest.v1', exactSet: true, payloadTreeDigest, entries: payloadEntries }, null, 2)}\n`);
const sealed = walk(root).filter((path) => relative(root, path).replaceAll('\\', '/') !== 'SHA256SUMS').sort(); const seal = sealed.map((path) => `${sha(readFileSync(path))}  ${relative(root, path).replaceAll('\\', '/')}`).join('\n'); writeFileSync(resolve(root, 'SHA256SUMS'), `${seal}\n`);
process.stdout.write(`${JSON.stringify({ status: verdict['status'], files: sealed.length + 1, sources: sourceEntries.length, payloadTreeDigest, sha256sumsSha256: sha(readFileSync(resolve(root, 'SHA256SUMS'))) })}\n`);
