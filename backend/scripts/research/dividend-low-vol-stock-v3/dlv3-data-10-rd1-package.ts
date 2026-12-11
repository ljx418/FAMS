#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (name: string): string => { const index = args.indexOf(`--${name}`); if (index < 0 || !args[index + 1]) throw new Error(`missing --${name}`); return args[index + 1]!; };
const root = resolve(arg('root'));
const repo = resolve(arg('repo'));
if (basename(root) !== 'DLV3-STAGE10-RD1-CODEX-FIX-20261028T150000Z') throw new Error('RD1_FIX_PACKAGE_ROOT_MISMATCH');
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => Array.isArray(value) ? `[${value.map(canonical).join(',')}]`
  : value !== null && typeof value === 'object'
    ? `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`
    : JSON.stringify(value === undefined ? null : value);
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${canonical(value)}\n`, 'utf8');
const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name); return entry.isDirectory() ? walk(path) : [path];
}).sort();
const summary = JSON.parse(readFileSync(join(root, 'result', 'diagnostic-summary.json'), 'utf8')) as { cells: Array<Record<string, unknown>> };
const verification = JSON.parse(readFileSync(join(root, 'result', 'independent-verification.json'), 'utf8')) as { verdict: string; findingCount: number };
if (verification.verdict !== 'VERIFIED_EXPOSED_DIAGNOSTIC' || verification.findingCount !== 0) throw new Error('RD1_VERIFICATION_NOT_CLEAN');

const observations = summary.cells.map((cell) => {
  const metrics = cell['metrics'] as { totalReturn: number; sharpe: number | null; sortino: number | null; maxDrawdown: number };
  const benchmarks = cell['benchmarks'] as Record<string, { excessReturn: number }>;
  const thresholdComparisonOnly = metrics.totalReturn > 0 && (metrics.sharpe ?? Number.NEGATIVE_INFINITY) >= 0.5 && metrics.maxDrawdown <= 0.10
    ? (metrics.sharpe ?? 0) >= 0.8 && metrics.maxDrawdown <= 0.08 && benchmarks['B0']!.excessReturn >= 0 ? 'RESEARCH_TARGET_MET' : 'MINIMUM_VIABLE'
    : 'RESEARCH_REJECTED';
  return {
    arm: cell['arm'], totalReturn: metrics.totalReturn, sharpe: metrics.sharpe, sortino: metrics.sortino, maxDrawdown: metrics.maxDrawdown,
    excessB0: benchmarks['B0']!.excessReturn, excessB1: benchmarks['B1']!.excessReturn,
    averageCashWeight: cell['averageCashWeight'], cashDragVsB1Fen: cell['cashDragVsB1Fen'], orders: cell['orders'], fills: cell['fills'],
    thresholdComparisonOnly, promotionEligible: false,
  };
});
writeJson(join(root, 'result', 'investment-diagnostic.json'), {
  schemaVersion: 'dlv3.stage10-rd1.investment-diagnostic.v1',
  epistemicStatus: 'EXPOSED_DIAGNOSTIC_NOT_HOLDOUT_ELIGIBLE',
  eligibilityLabels: ['NOT_HOLDOUT_ELIGIBLE', 'NOT_PRODUCTION_ELIGIBLE'],
  horizon: '2025-10-09..2026-09-30 (241 sessions / 364 calendar days)',
  confidence: 'medium_on_mechanics_low_on_generalization',
  observations,
  balancedInterpretation: {
    bullCase: 'All arms preserved capital, beat B0 and kept maximum drawdown below 1.5%.',
    bearCase: 'All arms lagged B1/P0 by more than four percentage points; 91%..96% average cash exposure created material opportunity cost.',
    thesisBreaker: 'The exposed year does not support a claim that the sparse selection captures the dividend-low-vol benchmark upside.',
    noPostRevealTuning: true,
  },
});

const sourcePaths = [
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-engine.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-trade-state.py',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-codex-fix-warmup.py',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-codex-fix-evidence.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-codex-fix-determinism.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-run.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-rd1-package.ts',
];
mkdirSync(join(root, 'source-surface'), { recursive: true });
const sourceEntries = sourcePaths.map((sourcePath) => {
  const bytes = readFileSync(join(repo, sourcePath)); const artifactPath = join(root, 'source-surface', sourcePath.replaceAll('/', '__'));
  writeFileSync(artifactPath, bytes);
  return { path: sourcePath, sha256: sha(bytes), bytes: bytes.length, artifactPath: relative(root, artifactPath).replaceAll('\\', '/') };
});
writeJson(join(root, 'source-surface', 'SOURCE_MANIFEST.json'), { schemaVersion: 'dlv3.stage10-rd1.source-surface.v1', entries: sourceEntries });

const excluded = new Set(['PAYLOAD_MANIFEST.json', 'CANDIDATE.json', 'STATUS.json', 'SHA256SUMS']);
const payloadEntries = walk(root).map((path) => ({ path, relativePath: relative(root, path).replaceAll('\\', '/') }))
  .filter((entry) => !excluded.has(entry.relativePath))
  .map((entry) => ({ relativePath: entry.relativePath, sha256: sha(readFileSync(entry.path)), bytes: statSync(entry.path).size }));
const payloadTreeDigest = sha(canonical(payloadEntries));
writeJson(join(root, 'PAYLOAD_MANIFEST.json'), { schemaVersion: 'dlv3.stage10-rd1.payload-manifest.v1', exactSet: true, entryCount: payloadEntries.length, payloadTreeDigest, entries: payloadEntries });
writeJson(join(root, 'CANDIDATE.json'), {
  schemaVersion: 'dlv3.stage10-rd1.candidate.v1', runId: basename(root), releaseIdentity: '3.0.1-diagnostic', parentReleaseIdentity: '3.0.0-research',
  status: 'RD1_DIAGNOSTIC_AWAITING_HUMAN', contractSha256: 'b64959f873ff5535e4aff9cdee208eee4bc7f96e9b53a7d30c916cdd8696199a',
  codexFixAddendumSha256: 'a23aae0a754942d84581ff7a726258d0988cdb912b69be89e49d80dcf62cb606',
  payloadTreeDigest, independentVerification: verification, epistemicStatus: 'EXPOSED_DIAGNOSTIC_NOT_HOLDOUT_ELIGIBLE',
  eligibilityLabels: ['NOT_HOLDOUT_ELIGIBLE', 'NOT_PRODUCTION_ELIGIBLE'],
  promotionEligible: false, productionEligible: false, originalBaselinePreserved: true,
  stage10SealSha256: 'f3020067dfa62a074cbe069ec088931253e5fc34ccd7ab09001c890b1269142b',
  nextGate: 'RD1_DIAGNOSTIC_HUMAN_REVIEW',
});
writeJson(join(root, 'STATUS.json'), { status: 'RD1_DIAGNOSTIC_AWAITING_HUMAN', eligibilityLabels: ['NOT_HOLDOUT_ELIGIBLE', 'NOT_PRODUCTION_ELIGIBLE'], accepted: false, productionEligible: false, holdoutEligible: false });
const sealed = walk(root).map((path) => ({ path, relativePath: relative(root, path).replaceAll('\\', '/') })).filter((entry) => entry.relativePath !== 'SHA256SUMS');
writeFileSync(join(root, 'SHA256SUMS'), `${sealed.map((entry) => `${sha(readFileSync(entry.path))}  ${entry.relativePath}`).join('\n')}\n`, 'utf8');
console.log(JSON.stringify({ runId: basename(root), payloadTreeDigest, sealedEntries: sealed.length, observations }, null, 2));
