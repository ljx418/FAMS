// Pure helpers shared by the S-F native workflow-freshness tooling.
// No side effects, no application imports: the module is loaded on the host
// (prepare) and inside the isolated job (runner) and by the pure controls.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const WORKFLOW_FRESHNESS_MODE = 'workflow-freshness';
export const WORKFLOW_FRESHNESS_MANIFEST_SCHEMA = 'fams.workflow-native-source-inputs.v1';
export const WORKFLOW_FRESHNESS_MANIFEST_SHA256 = 'f50d7f1cb662fa8593f0b5c55b2da7bb26a3235d5875f0ed1304fc0c7119f4c9';
export const WORKFLOW_FRESHNESS_SOURCE_ROOT = '/mnt/c/workspace/financial-asset-manager';
export const WORKFLOW_FRESHNESS_MANIFEST_RELATIVE = 'docs/audits/platform-productization-2026-11-21/SF_WORKFLOW_SOURCE_INPUTS_20261202.json';
export const WORKFLOW_FRESHNESS_FILE_COUNT = 22;
export const WORKFLOW_FRESHNESS_TOTAL_BYTES = 517289;
export const WORKFLOW_FRESHNESS_SOURCE_ACCEPTANCE = 'SOURCE_RETURNED_VALIDATION_PENDING';
export const WORKFLOW_FRESHNESS_INPUT_KIND = 'product_source_and_synthetic_engineering_tests_only';
export const WORKFLOW_FRESHNESS_STAGE = 'S-F';
export const WORKFLOW_FRESHNESS_MODEL_COUNT = 99;

// The exact frozen overlay set. Nothing else may enter the private source snapshot.
export const WORKFLOW_FRESHNESS_OVERLAY_PATHS = [
  'backend/config/asset-strategies/cn-market-closures.json',
  'backend/src/routes/alipayComparisonPartial.test.ts',
  'backend/src/routes/alipayComparisonReadiness.test.ts',
  'backend/src/routes/portfolioBacktest.ts',
  'backend/src/services/allocation/portfolioAllocationPlanService.ts',
  'backend/src/services/allocation/portfolioDecisionSnapshotService.ts',
  'backend/src/services/market-data/assetTrendFundIsolationDb.test.ts',
  'backend/src/services/market-data/assetTrendService.ts',
  'backend/src/services/market-data/completedSessionFreshness.test.ts',
  'backend/src/services/market-data/completedSessionFreshness.ts',
  'backend/src/services/market-data/holdingsHistoryPreheatService.test.ts',
  'backend/src/services/market-data/holdingsHistoryPreheatService.ts',
  'backend/src/services/portfolio-backtest/alipayPortfolioComparisonHtml.test.ts',
  'backend/src/services/portfolio-backtest/alipayPortfolioComparisonHtml.ts',
  'backend/src/services/review/alipayOneClickRetryFreshness.test.ts',
  'backend/src/services/review/alipayOneClickReviewService.ts',
  'backend/src/services/review/alipayResearchWorkflowHistoryOnly.test.ts',
  'backend/src/services/review/alipayResearchWorkflowService.ts',
  'backend/src/services/relative-rotation/portfolioRelativeRotationFreshness.test.ts',
  'backend/src/services/relative-rotation/portfolioRelativeRotationService.ts',
  'backend/src/services/relative-rotation/relativeRotationRequestEvidence.test.ts',
  'backend/src/services/relative-rotation/relativeRotationService.ts',
];

// Serial, per-file affected test list. Backend-root relative, fixed order.
export const WORKFLOW_FRESHNESS_TEST_FILES = [
  'src/services/market-data/completedSessionFreshness.test.ts',
  'src/services/market-data/holdingsHistoryPreheatService.test.ts',
  'src/services/relative-rotation/portfolioRelativeRotationFreshness.test.ts',
  'src/services/relative-rotation/relativeRotationRequestEvidence.test.ts',
  'src/routes/alipayComparisonReadiness.test.ts',
  'src/services/market-data/assetTrendFundIsolationDb.test.ts',
  'src/services/review/alipayOneClickRetryFreshness.test.ts',
];

export const WORKFLOW_FRESHNESS_DATABASE_PATH = '/work/candidate/workflow-freshness.db';
export const WORKFLOW_FRESHNESS_DATABASE_URL = 'file:' + WORKFLOW_FRESHNESS_DATABASE_PATH;

// The two database tests of the fixed list guard the disposable database URL with their own
// patterns. One URL must satisfy both, and its path must equal FAMS_SQLITE_DATABASE_PATH.
export const WORKFLOW_FRESHNESS_TEST_DATABASE_URL_PATTERNS = [
  { source: 'backend/src/services/review/alipayOneClickRetryFreshness.test.ts:47', pattern: /^file:\/work\/[\w./-]+\.db$/ },
  { source: 'backend/src/services/market-data/assetTrendFundIsolationDb.test.ts:11', pattern: /^file:\/work\/candidate\/[\w-]+\.db$/ },
];

// Reuse the exact catalog configuration already admitted by the native software baseline.
// Historical metadata is present, but cannot be used as this job's research/qualification evidence.
export const WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES = [
  {
    path: 'backend/config/asset-strategies/c4-overheat-only-stock-ablation.json',
    bytes: 5973,
    sha256: 'ca95de3cabc8535c52396d4b43afbeb57834b754d56464466a1b13a8978503db',
    readBy: [
      'backend/src/services/strategy/assetStrategyCatalog.ts:109',
      'backend/src/services/strategy/assetStrategyCatalog.ts:112',
    ],
    requiredByTests: [
      'src/routes/alipayComparisonReadiness.test.ts',
      'src/services/review/alipayOneClickRetryFreshness.test.ts',
    ],
    importedChains: [
      'src/routes/alipayComparisonReadiness.test.ts -> src/routes/portfolioBacktest.ts -> src/services/portfolio-backtest/lookthroughLongHorizonService.ts -> src/services/strategy/managedStrategyConfigService.ts -> src/services/strategy/assetStrategyCatalog.ts',
      'src/services/review/alipayOneClickRetryFreshness.test.ts -> src/services/review/alipayOneClickReviewService.ts -> src/services/review/alipayResearchWorkflowService.ts -> src/services/allocation/portfolioStrategyAdviceService.ts -> src/services/strategy/managedStrategyConfigService.ts -> src/services/strategy/assetStrategyCatalog.ts',
    ],
    admitted: true,
    purpose: 'software_catalog_module_loading_only',
    containsHistoricalResearchMetadata: true,
    performanceAssertionsAllowed: false,
    reason: 'L0 reuses the existing legacyC4Root, exact size/hash and catalog source pin; no market/account fixture or research execution is admitted',
  },
];

export const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');

const reject = reason => { throw Error('WORKFLOW_SOURCE_INPUTS_REJECTED:' + reason); };
const overlayPathShape = relative =>
  typeof relative === 'string' && relative.length > 0 && !path.posix.isAbsolute(relative)
  && !relative.includes('\\') && !relative.split('/').some(part => !part || part === '.' || part === '..')
  && (/^backend\/src\/.+\.ts$/.test(relative) || /^backend\/config\/asset-strategies\/[A-Za-z0-9._-]+\.json$/.test(relative));

export function overlayPathToBackendRelative(relative) {
  return relative.startsWith('backend/') ? relative.slice('backend/'.length) : relative;
}

// Validates the manifest document shape. Throws with a fixed reason on any deviation.
// The frozen identity (SHA-256 of the manifest bytes) is checked separately.
export function validateWorkflowFreshnessManifestShape(document) {
  if (!document || typeof document !== 'object' || Array.isArray(document)) reject('MANIFEST_SHAPE_INVALID');
  if (document.schemaVersion !== WORKFLOW_FRESHNESS_MANIFEST_SCHEMA) reject('MANIFEST_SCHEMA_MISMATCH');
  if (document.stage !== WORKFLOW_FRESHNESS_STAGE) reject('MANIFEST_STAGE_MISMATCH');
  if (document.sourceRoot !== WORKFLOW_FRESHNESS_SOURCE_ROOT) reject('MANIFEST_SOURCE_ROOT_MISMATCH');
  if (document.sourceAcceptance !== WORKFLOW_FRESHNESS_SOURCE_ACCEPTANCE) reject('MANIFEST_ACCEPTANCE_MISMATCH');
  if (document.inputKind !== WORKFLOW_FRESHNESS_INPUT_KIND) reject('MANIFEST_INPUT_KIND_MISMATCH');
  if (!Array.isArray(document.realInputs) || document.realInputs.length !== 0) reject('MANIFEST_REAL_INPUTS_NOT_EMPTY');
  for (const flag of ['productionActions', 'financialMutationAllowed', 'researchExecutionAllowed', 'publicationAllowed'])
    if (document[flag] !== false) reject('MANIFEST_PERMISSION_FLAG:' + flag);
  if (!Array.isArray(document.files) || document.files.length !== WORKFLOW_FRESHNESS_FILE_COUNT) reject('MANIFEST_FILE_COUNT_MISMATCH');
  const entries = [];
  const seen = new Set();
  let totalBytes = 0;
  for (const file of document.files) {
    if (!file || typeof file !== 'object' || Array.isArray(file)) reject('MANIFEST_ENTRY_INVALID');
    const relative = file.path;
    if (!overlayPathShape(relative)) reject('MANIFEST_ENTRY_PATH_INVALID');
    if (!WORKFLOW_FRESHNESS_OVERLAY_PATHS.includes(relative)) reject('MANIFEST_ENTRY_NOT_IN_FROZEN_SET');
    if (seen.has(relative)) reject('MANIFEST_ENTRY_DUPLICATE');
    if (!Number.isSafeInteger(file.bytes) || file.bytes < 0) reject('MANIFEST_ENTRY_BYTES_INVALID');
    if (typeof file.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(file.sha256)) reject('MANIFEST_ENTRY_SHA_INVALID');
    seen.add(relative);
    totalBytes += file.bytes;
    entries.push({ path: relative, bytes: file.bytes, sha256: file.sha256 });
  }
  if (totalBytes !== WORKFLOW_FRESHNESS_TOTAL_BYTES) reject('MANIFEST_TOTAL_BYTES_MISMATCH');
  entries.sort((a, b) => a.path.localeCompare(b.path));
  return {
    schemaVersion: document.schemaVersion, stage: document.stage, sourceRoot: document.sourceRoot,
    sourceAcceptance: document.sourceAcceptance, inputKind: document.inputKind,
    realInputs: [], fileCount: entries.length, totalBytes, entries,
  };
}

// Parses and validates the frozen manifest bytes. Throws with a fixed reason on any drift.
export function parseWorkflowFreshnessManifest(bytes) {
  if (sha256(bytes) !== WORKFLOW_FRESHNESS_MANIFEST_SHA256) reject('MANIFEST_IDENTITY_DRIFT');
  let document;
  try { document = JSON.parse(bytes.toString('utf8')); } catch { reject('MANIFEST_UNPARSABLE'); }
  return validateWorkflowFreshnessManifestShape(document);
}

// Reads one frozen overlay source file. Links, hard links, size drift and hash drift are refused.
export function readWorkflowFreshnessSourceFile(sourceRoot, entry) {
  if (!overlayPathShape(entry.path)) reject('SOURCE_PATH_INVALID');
  const root = path.resolve(sourceRoot);
  const absolute = path.resolve(root, entry.path);
  if (!absolute.startsWith(root + path.sep)) reject('SOURCE_OUT_OF_ROOT');
  let stat;
  try { stat = fs.lstatSync(absolute); } catch { reject('SOURCE_MISSING'); }
  if (stat.isSymbolicLink()) reject('SOURCE_LINK_REFUSED');
  if (!stat.isFile()) reject('SOURCE_NOT_A_FILE');
  if (fs.realpathSync(absolute) !== absolute) reject('SOURCE_LINK_REFUSED');
  if (stat.nlink !== 1) reject('SOURCE_HARDLINK_REFUSED');
  if (stat.size !== entry.bytes) reject('SOURCE_BYTES_MISMATCH');
  const bytes = fs.readFileSync(absolute);
  if (sha256(bytes) !== entry.sha256) reject('SOURCE_HASH_DRIFT');
  return bytes;
}

// The recorded identity of the frozen overlay and of the native base it replaces.
export function workflowFreshnessOverlayIdentity(entries, baseIdentities) {
  return {
    manifestSchemaVersion: WORKFLOW_FRESHNESS_MANIFEST_SCHEMA,
    manifestSha256: WORKFLOW_FRESHNESS_MANIFEST_SHA256,
    manifestPath: WORKFLOW_FRESHNESS_SOURCE_ROOT + '/' + WORKFLOW_FRESHNESS_MANIFEST_RELATIVE,
    sourceRoot: WORKFLOW_FRESHNESS_SOURCE_ROOT,
    stage: WORKFLOW_FRESHNESS_STAGE,
    sourceAcceptance: WORKFLOW_FRESHNESS_SOURCE_ACCEPTANCE,
    sourceAcceptanceMeaning: 'source_handed_over_validation_pending_not_accepted',
    fileCount: entries.length, totalBytes: entries.reduce((n, e) => n + e.bytes, 0),
    entries: entries.map(entry => ({
      path: entry.path, bytes: entry.bytes, sha256: entry.sha256,
      base: baseIdentities.get(entry.path) ?? null,
    })),
  };
}

// Applies the frozen overlay to the native base selection. Only the frozen paths are
// replaced; every other base row stays untouched and no extra row is admitted.
export function applyWorkflowFreshnessOverlay({ files, repo, sourceRoot, manifest }) {
  const baseIdentities = new Map();
  for (const entry of manifest.entries) {
    let base = null;
    try {
      const native = path.join(repo, entry.path), stat = fs.lstatSync(native);
      if (stat.isFile() && !stat.isSymbolicLink() && fs.realpathSync(native) === native) {
        const nativeBytes = fs.readFileSync(native);
        base = { path: entry.path, bytes: nativeBytes.length, sha256: sha256(nativeBytes) };
      }
    } catch { }
    baseIdentities.set(entry.path, base);
    readWorkflowFreshnessSourceFile(sourceRoot, entry);
    files.set(entry.path, {
      path: entry.path, bytes: entry.bytes, sha256: entry.sha256,
      inputSource: path.join(sourceRoot, entry.path),
    });
  }
  return workflowFreshnessOverlayIdentity(manifest.entries, baseIdentities);
}

// Identity fields the job receipt must carry. No account, market or research input is admitted.
export function workflowFreshnessIdentityFields(overlayIdentity) {
  return {
    financialInputMapping: false,
    realInputs: [],
    inputKind: WORKFLOW_FRESHNESS_INPUT_KIND,
    workflowFreshnessOverlay: overlayIdentity,
  };
}

// Ordered step plan of the new internal mode.
export function workflowFreshnessStepPlan() {
  return [
    { name: 'parse-overlay-source', kind: 'parse' },
    { name: 'format-task-schema', kind: 'schema-format' },
    { name: 'generate-native-client', kind: 'client-generate' },
    { name: 'strict-native-types', kind: 'strict-types' },
    { name: 'prepare-disposable-db', kind: 'db-push' },
    ...WORKFLOW_FRESHNESS_TEST_FILES.map(file => ({ name: 'test:' + file, kind: 'test', file })),
  ];
}

// Single gate: a step is green only when it exited 0 without a signal or a spawn error.
export function summarizeWorkflowFreshness(results, plannedCount) {
  const failures = results.filter(result => !(result.exitCode === 0 && !result.signal && !result.error));
  const firstFailure = failures.length ? failures[0] : null;
  const completed = results.length;
  return {
    green: failures.length === 0 && completed === plannedCount,
    completed, planned: plannedCount,
    firstFailure: firstFailure ? {
      name: firstFailure.name, exitCode: firstFailure.exitCode ?? null,
      signal: firstFailure.signal ?? null, error: firstFailure.error ?? null,
    } : null,
    failures: failures.map(result => result.name),
  };
}

// Runner-side control. The first failing step stops the batch and keeps its first cause.
export function createWorkflowFreshnessController() {
  const plan = workflowFreshnessStepPlan();
  const results = [];
  return {
    plan,
    get results() { return results.slice(); },
    record(result) { results.push(result); return summarizeWorkflowFreshness(results, plan.length); },
    shouldContinue() { return summarizeWorkflowFreshness(results, plan.length).firstFailure === null; },
    summary() { return summarizeWorkflowFreshness(results, plan.length); },
  };
}
