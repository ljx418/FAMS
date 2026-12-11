#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { basename, join, relative, resolve } from 'node:path';

const args = process.argv.slice(2);
const arg = (name: string): string => {
  const index = args.indexOf(`--${name}`);
  if (index < 0 || !args[index + 1]) throw new Error(`missing --${name}`);
  return args[index + 1]!;
};
const root = resolve(arg('root'));
const repo = resolve(arg('repo'));
if (basename(root) !== 'DLV3-STAGE10-C0-20261028T000000Z') throw new Error('STAGE10_PACKAGE_ATTEMPT_MISMATCH');
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value === undefined ? null : value);
};
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${canonical(value)}\n`, 'utf8');
const walk = (directory: string): string[] => readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
  const path = join(directory, entry.name);
  return entry.isDirectory() ? walk(path) : [path];
}).sort();

const verification = JSON.parse(readFileSync(join(root, 'result', 'independent-verification.json'), 'utf8')) as { verdict: string; findingCount: number };
if (verification.verdict !== 'VERIFIED_INCONCLUSIVE' || verification.findingCount !== 0) throw new Error('STAGE10_PACKAGE_VERIFICATION_NOT_CLEAN');

const sourcePaths = [
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-acquire.py',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-baostock-fill.py',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-run.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-verify.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-10-package.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-4-gate4-stage.ts',
  'backend/scripts/research/dividend-low-vol-stock-v3/dlv3-data-6-p4-run-engine.ts',
  'backend/src/research/dividend-low-vol-stock-v3/selection/pit-adapter.ts',
  'backend/src/research/dividend-low-vol-stock-v3/performance/metrics.ts',
  'backend/src/research/dividend-low-vol-stock-v3/performance/window-access.ts',
];
mkdirSync(join(root, 'source-surface'), { recursive: true });
const sourceEntries = sourcePaths.map((sourcePath) => {
  const bytes = readFileSync(join(repo, sourcePath));
  const artifactPath = join(root, 'source-surface', sourcePath.replaceAll('/', '__'));
  writeFileSync(artifactPath, bytes);
  return { path: sourcePath, sha256: sha(bytes), bytes: bytes.length, artifactPath: relative(root, artifactPath).replaceAll('\\', '/') };
});
writeJson(join(root, 'source-surface', 'SOURCE_MANIFEST.json'), { schemaVersion: 'dlv3.stage10.source-surface.v1', entries: sourceEntries });

writeJson(join(root, 'EXPOSURE_LEDGER.json'), {
  schemaVersion: 'dlv3.stage10.exposure-ledger.v1',
  runId: basename(root),
  attempt: 'C0',
  statisticalAttemptBudget: 1,
  statisticalAttemptsConsumed: 1,
  firstValueOpenReceipt: 'acquisition/ATTEMPT_CONSUMED.json',
  firstValueOpenReceiptSha256: '5915093d69e5aa7f85c59159aed6489218b778b9b1367b28297f6e01edf7d178',
  holdoutWindow: '2025-10-01..2026-09-30',
  reusableAsFutureHoldout: false,
  retryAllowed: false,
  result: 'INCONCLUSIVE',
  reasonCode: 'POST_OPEN_FROZEN_REPLAY_DECISION_AND_METRIC_WINDOWS_EXCLUDE_HOLDOUT',
});

const manifestExcluded = new Set(['PAYLOAD_MANIFEST.json', 'CANDIDATE.json', 'STATUS.json', 'SHA256SUMS']);
const payloadEntries = walk(root)
  .map((path) => ({ path, relativePath: relative(root, path).replaceAll('\\', '/') }))
  .filter((entry) => !manifestExcluded.has(entry.relativePath))
  .map((entry) => ({ relativePath: entry.relativePath, sha256: sha(readFileSync(entry.path)), bytes: statSync(entry.path).size }));
const payloadTreeDigest = sha(canonical(payloadEntries));
writeJson(join(root, 'PAYLOAD_MANIFEST.json'), { schemaVersion: 'dlv3.stage10.payload-manifest.v1', exactSet: true, entryCount: payloadEntries.length, payloadTreeDigest, entries: payloadEntries });
writeJson(join(root, 'CANDIDATE.json'), {
  schemaVersion: 'dlv3.stage10.candidate.v1',
  runId: basename(root),
  stage: 'STAGE10',
  attempt: 'C0',
  implementationOwner: 'Codex',
  status: 'DLV3_STAGE10_INCONCLUSIVE_AWAITING_HUMAN_GATE',
  statisticalAttempt: { budget: 1, consumed: 1, remaining: 0, retryAllowed: false },
  contract: { path: 'docs/audits/2026-10-15-dividend-low-vol-dynamic-stock-v3/productization-2026-10-26/24_STAGE10_PLAN_A_HOLDOUT_AND_ROLLBACK_CONTRACT.md', sha256: '0216ad2d8790c2e8aca74c13c708bf25bf06f9046cc6acd0c66d83a3dd515d8a' },
  acquisitionAuthorizationSha256: '46c151e2fbcf3bbcc8080511ea054cbd5f5753a6209f98588eb8ff536b88faa5',
  payloadTreeDigest,
  independentVerification: verification,
  resultEligibility: { investmentVerdictEligible: false, productionPromotionAllowed: false, reasonCode: 'POST_OPEN_FROZEN_REPLAY_DECISION_AND_METRIC_WINDOWS_EXCLUDE_HOLDOUT' },
  baselineRollback: { releaseVersion: '3.0.0-research', preserved: true, overwritten: false, nextResearchRequiresNewReleaseIdentity: true },
  forbiddenTouches: { productionDatabase: 0, productionServices: 0, scheduler: 0, schemaMigration: 0, mcp: 0, broker: 0, liveOrders: 0 },
  nextHumanGate: 'GATE10_ACCEPT_REJECT_OR_CONFIRM_INCONCLUSIVE',
});
writeJson(join(root, 'STATUS.json'), { status: 'DLV3_STAGE10_INCONCLUSIVE_AWAITING_HUMAN_GATE', gateAccepted: false, gateAcceptedBy: null, downstreamEntryAllowed: false });

const sealed = walk(root)
  .map((path) => ({ path, relativePath: relative(root, path).replaceAll('\\', '/') }))
  .filter((entry) => entry.relativePath !== 'SHA256SUMS');
writeFileSync(join(root, 'SHA256SUMS'), `${sealed.map((entry) => `${sha(readFileSync(entry.path))}  ${entry.relativePath}`).join('\n')}\n`, 'utf8');
console.log(JSON.stringify({ runId: basename(root), status: 'DLV3_STAGE10_INCONCLUSIVE_AWAITING_HUMAN_GATE', payloadTreeDigest, sealedEntries: sealed.length }, null, 2));
