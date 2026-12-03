// Minimal pure positive/negative controls for the S-F native workflow-freshness tooling.
// Node core only: no TypeScript, no Prisma, no application graph, no network, no database.
import fs from 'node:fs';
import path from 'node:path';
import {
  WORKFLOW_FRESHNESS_MANIFEST_SHA256, WORKFLOW_FRESHNESS_MANIFEST_RELATIVE, WORKFLOW_FRESHNESS_SOURCE_ROOT,
  WORKFLOW_FRESHNESS_FILE_COUNT, WORKFLOW_FRESHNESS_TOTAL_BYTES, WORKFLOW_FRESHNESS_OVERLAY_PATHS,
  WORKFLOW_FRESHNESS_TEST_FILES, WORKFLOW_FRESHNESS_DATABASE_PATH, WORKFLOW_FRESHNESS_DATABASE_URL,
  WORKFLOW_FRESHNESS_SOURCE_ACCEPTANCE, WORKFLOW_FRESHNESS_INPUT_KIND,
  WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES, WORKFLOW_FRESHNESS_TEST_DATABASE_URL_PATTERNS,
  parseWorkflowFreshnessManifest, validateWorkflowFreshnessManifestShape, readWorkflowFreshnessSourceFile,
  applyWorkflowFreshnessOverlay, workflowFreshnessIdentityFields,
  workflowFreshnessOverlayIdentity, workflowFreshnessStepPlan, summarizeWorkflowFreshness,
  createWorkflowFreshnessController, sha256, overlayPathToBackendRelative,
} from './native-workflow-source-inputs.mjs';

if (process.env.FAMS_RESEARCH_SANDBOX !== 'offline-v1') throw Error('ISOLATED_PURE_CONTROLS_REQUIRED');

const checks = [];
const record = (name, passed, detail) => {
  checks.push({ name, passed: Boolean(passed), detail: detail ?? null });
  process.stdout.write((passed ? 'CONTROL_OK   ' : 'CONTROL_FAIL ') + name + (detail ? ' :: ' + detail : '') + '\n');
};
const expectReject = (name, fn, expectedReason) => {
  try { fn(); record(name, false, 'accepted a rejected input'); }
  catch (error) {
    const reason = String(error?.message ?? error);
    record(name, expectedReason ? reason.includes(expectedReason) : true, reason);
  }
};

// ---------------------------------------------------------------- real manifest
const manifestPath = process.argv[2] ?? (WORKFLOW_FRESHNESS_SOURCE_ROOT + '/' + WORKFLOW_FRESHNESS_MANIFEST_RELATIVE);
let manifestBytes = null;
try { manifestBytes = fs.readFileSync(manifestPath); } catch { manifestBytes = null; }
if (!manifestBytes) {
  record('real-manifest-readable', false, 'manifest not readable at ' + manifestPath);
} else {
  record('real-manifest-readable', true, manifestPath + ' bytes=' + manifestBytes.length);
  record('real-manifest-identity', sha256(manifestBytes) === WORKFLOW_FRESHNESS_MANIFEST_SHA256,
    sha256(manifestBytes));
  let manifest = null;
  try { manifest = parseWorkflowFreshnessManifest(manifestBytes); }
  catch (error) { record('real-manifest-accepted', false, String(error?.message ?? error)); }
  if (manifest) {
    record('real-manifest-accepted', true, 'files=' + manifest.fileCount + ' bytes=' + manifest.totalBytes);
    record('real-manifest-file-count', manifest.fileCount === WORKFLOW_FRESHNESS_FILE_COUNT);
    record('real-manifest-total-bytes', manifest.totalBytes === WORKFLOW_FRESHNESS_TOTAL_BYTES);
    record('real-manifest-frozen-path-set',
      JSON.stringify(manifest.entries.map(entry => entry.path)) === JSON.stringify(WORKFLOW_FRESHNESS_OVERLAY_PATHS.slice().sort()));
    record('real-manifest-acceptance-not-upgraded', manifest.sourceAcceptance === WORKFLOW_FRESHNESS_SOURCE_ACCEPTANCE);
    record('real-manifest-no-financial-input', Array.isArray(manifest.realInputs) && manifest.realInputs.length === 0);

    // Opportunistic: the real source tree is reachable on the host, not inside the offline sandbox.
    const sourceRoot = process.argv[3] ?? manifest.sourceRoot;
    if (!fs.existsSync(sourceRoot)) {
      record('real-source-files', true, 'source root not reachable in this environment; manifest-level acceptance only');
    } else {
      let verified = 0;
      let drift = null;
      for (const entry of manifest.entries) {
        try { readWorkflowFreshnessSourceFile(sourceRoot, entry); verified += 1; }
        catch (error) { drift = entry.path + ':' + String(error?.message ?? error); break; }
      }
      if (drift) record('real-source-files', false, drift);
      else record('real-source-files', verified === WORKFLOW_FRESHNESS_FILE_COUNT, verified + ' files verified');

      // The overlay application the prepare step actually calls: only the frozen paths
      // are replaced, the native base rows stay and the replaced base identity is recorded.
      const baseRoot = fs.mkdtempSync(path.join('/work', 'wf-base-'));
      const present = manifest.entries.slice(0, 2);
      for (const entry of present) {
        const target = path.join(baseRoot, entry.path);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, 'native-base-bytes');
      }
      const files = new Map([['backend/src/services/base/kept.ts', { path: 'backend/src/services/base/kept.ts', bytes: 3, sha256: 'd'.repeat(64) }]]);
      const overlay = applyWorkflowFreshnessOverlay({ files, repo: baseRoot, sourceRoot, manifest });
      record('overlay-replaces-frozen-paths', manifest.entries.every(entry => {
        const row = files.get(entry.path);
        return row && row.bytes === entry.bytes && row.sha256 === entry.sha256 && row.inputSource === path.join(sourceRoot, entry.path);
      }));
      record('overlay-keeps-unrelated-base-row', files.get('backend/src/services/base/kept.ts')?.sha256 === 'd'.repeat(64));
      record('overlay-adds-no-extra-row', files.size === WORKFLOW_FRESHNESS_FILE_COUNT + 1);
      record('overlay-records-replaced-base', overlay.entries.filter(entry => entry.base !== null).length === present.length
        && overlay.entries.find(entry => entry.base !== null).base.sha256 === sha256('native-base-bytes'));
      record('overlay-records-absent-base', overlay.entries.filter(entry => entry.base === null).length === WORKFLOW_FRESHNESS_FILE_COUNT - present.length);
      record('overlay-identity-count', overlay.fileCount === WORKFLOW_FRESHNESS_FILE_COUNT);
      fs.rmSync(baseRoot, { recursive: true, force: true });
    }
  }
}

// ------------------------------------------------------------ synthetic fixtures
const fixtureRoot = fs.mkdtempSync(path.join('/work', 'wf-sources-'));
const fixtureEntry = { path: 'backend/src/services/market-data/completedSessionFreshness.ts', bytes: 5, sha256: sha256('hello') };
fs.mkdirSync(path.join(fixtureRoot, 'backend/src/services/market-data'), { recursive: true });
fs.writeFileSync(path.join(fixtureRoot, fixtureEntry.path), 'hello');
record('fixture-valid-source-accepted', readWorkflowFreshnessSourceFile(fixtureRoot, fixtureEntry).length === 5);

const linkTarget = path.join(fixtureRoot, 'backend/src/services/market-data/linked.ts');
fs.symlinkSync(path.join(fixtureRoot, fixtureEntry.path), linkTarget);
expectReject('fixture-link-rejected',
  () => readWorkflowFreshnessSourceFile(fixtureRoot, { path: 'backend/src/services/market-data/linked.ts', bytes: 5, sha256: fixtureEntry.sha256 }),
  'SOURCE_LINK_REFUSED');

fs.symlinkSync(path.join(fixtureRoot, 'backend/src/services/market-data'), path.join(fixtureRoot, 'backend/src/services/aliased'));
expectReject('fixture-parent-link-rejected',
  () => readWorkflowFreshnessSourceFile(fixtureRoot, { ...fixtureEntry,
    path: 'backend/src/services/aliased/completedSessionFreshness.ts' }), 'SOURCE_LINK_REFUSED');

const driftPath = 'backend/src/services/market-data/drift.ts';
fs.writeFileSync(path.join(fixtureRoot, driftPath), 'world');
expectReject('fixture-hash-drift-rejected',
  () => readWorkflowFreshnessSourceFile(fixtureRoot, { path: driftPath, bytes: 5, sha256: fixtureEntry.sha256 }),
  'SOURCE_HASH_DRIFT');
expectReject('fixture-missing-source-rejected',
  () => readWorkflowFreshnessSourceFile(fixtureRoot, { path: 'backend/src/services/market-data/absent.ts', bytes: 5, sha256: fixtureEntry.sha256 }),
  'SOURCE_MISSING');
expectReject('fixture-out-of-root-rejected',
  () => readWorkflowFreshnessSourceFile(fixtureRoot, { path: '../../etc/passwd', bytes: 5, sha256: fixtureEntry.sha256 }),
  'SOURCE_PATH_INVALID');

const validManifest = {
  schemaVersion: 'fams.workflow-native-source-inputs.v1', stage: 'S-F',
  owner: 'L0 FAMS coordinator', sourceRoot: WORKFLOW_FRESHNESS_SOURCE_ROOT,
  purpose: 'synthetic control', sourceWorker: 'synthetic', sourceAcceptance: WORKFLOW_FRESHNESS_SOURCE_ACCEPTANCE,
  inputKind: WORKFLOW_FRESHNESS_INPUT_KIND, realInputs: [], productionActions: false,
  financialMutationAllowed: false, researchExecutionAllowed: false, publicationAllowed: false,
  files: WORKFLOW_FRESHNESS_OVERLAY_PATHS.map(relative => ({
    path: relative, bytes: 1, sha256: 'a'.repeat(64),
  })),
};
validManifest.files[0].bytes = WORKFLOW_FRESHNESS_TOTAL_BYTES - WORKFLOW_FRESHNESS_FILE_COUNT + 1;
const syntheticBytes = Buffer.from(JSON.stringify(validManifest));
const syntheticAccepted = (() => { try { parseWorkflowFreshnessManifest(syntheticBytes); return true; } catch { return false; } })();
record('synthetic-manifest-identity-pinned', syntheticAccepted === false, 'the identity pin is checked before the shape');
expectReject('manifest-wrong-identity-rejected',
  () => parseWorkflowFreshnessManifest(Buffer.concat([syntheticBytes, Buffer.from(' ')])),
  'MANIFEST_IDENTITY_DRIFT');
expectReject('manifest-unparsable-rejected',
  () => parseWorkflowFreshnessManifest(Buffer.from('{not json')),
  'MANIFEST_IDENTITY_DRIFT');

fs.rmSync(fixtureRoot, { recursive: true, force: true });

// ------------------------------------------------------- manifest shape controls
// The shape rules are the same ones the frozen manifest parser uses; they are exercised
// here on synthetic documents so every rejection reason is proven, not just the identity.
const shapeAccepted = (() => {
  try { validateWorkflowFreshnessManifestShape(JSON.parse(JSON.stringify(validManifest))); return true; }
  catch { return false; }
})();
record('manifest-shape-valid-accepted', shapeAccepted);
const shapeRules = {
  escape: ['MANIFEST_ENTRY_PATH_INVALID', manifest => { manifest.files[0].path = '../../etc/passwd'; }],
  absolute: ['MANIFEST_ENTRY_PATH_INVALID', manifest => { manifest.files[0].path = '/etc/passwd'; }],
  backslash: ['MANIFEST_ENTRY_PATH_INVALID', manifest => { manifest.files[0].path = 'backend\\src\\x.ts'; }],
  duplicate: ['MANIFEST_ENTRY_DUPLICATE', manifest => { manifest.files[1].path = manifest.files[0].path; }],
  notInFrozenSet: ['MANIFEST_ENTRY_NOT_IN_FROZEN_SET', manifest => { manifest.files[0].path = 'backend/src/services/market-data/other.ts'; }],
  extraFile: ['MANIFEST_FILE_COUNT_MISMATCH', manifest => { manifest.files.push({ path: 'backend/src/services/market-data/extra.ts', bytes: 1, sha256: 'b'.repeat(64) }); }],
  missingFile: ['MANIFEST_FILE_COUNT_MISMATCH', manifest => { manifest.files.pop(); }],
  totalBytes: ['MANIFEST_TOTAL_BYTES_MISMATCH', manifest => { manifest.files[0].bytes = 999999; }],
  entryBytes: ['MANIFEST_ENTRY_BYTES_INVALID', manifest => { manifest.files[0].bytes = 1.5; }],
  entrySha: ['MANIFEST_ENTRY_SHA_INVALID', manifest => { manifest.files[0].sha256 = 'not-a-sha'; }],
  realInputs: ['MANIFEST_REAL_INPUTS_NOT_EMPTY', manifest => { manifest.realInputs = [{ path: 'backend/data/quotes.json' }]; }],
  production: ['MANIFEST_PERMISSION_FLAG:productionActions', manifest => { manifest.productionActions = true; }],
  publication: ['MANIFEST_PERMISSION_FLAG:publicationAllowed', manifest => { manifest.publicationAllowed = true; }],
  acceptance: ['MANIFEST_ACCEPTANCE_MISMATCH', manifest => { manifest.sourceAcceptance = 'ACCEPTED'; }],
  schema: ['MANIFEST_SCHEMA_MISMATCH', manifest => { manifest.schemaVersion = 'fams.other.v1'; }],
  stage: ['MANIFEST_STAGE_MISMATCH', manifest => { manifest.stage = 'S-B'; }],
  sourceRoot: ['MANIFEST_SOURCE_ROOT_MISMATCH', manifest => { manifest.sourceRoot = '/mnt/c/other'; }],
  inputKind: ['MANIFEST_INPUT_KIND_MISMATCH', manifest => { manifest.inputKind = 'market_data'; }],
};
for (const [name, [expectedReason, mutate]] of Object.entries(shapeRules)) {
  const mutated = JSON.parse(JSON.stringify(validManifest));
  mutate(mutated);
  const reason = (() => {
    try { validateWorkflowFreshnessManifestShape(mutated); return null; }
    catch (error) { return String(error?.message ?? error); }
  })();
  record('manifest-shape-' + name + '-rejected', reason !== null && reason.includes(expectedReason), reason ?? 'accepted');
}

// ------------------------------------------------------------- identity controls
const overlayIdentity = workflowFreshnessOverlayIdentity(
  WORKFLOW_FRESHNESS_OVERLAY_PATHS.map(relative => ({ path: relative, bytes: 1, sha256: 'c'.repeat(64) })),
  new Map());
const identityFields = workflowFreshnessIdentityFields(overlayIdentity);
record('identity-no-financial-mapping', identityFields.financialInputMapping === false);
record('identity-real-inputs-empty', Array.isArray(identityFields.realInputs) && identityFields.realInputs.length === 0);
record('identity-input-kind', identityFields.inputKind === WORKFLOW_FRESHNESS_INPUT_KIND);
record('identity-overlay-file-count', overlayIdentity.fileCount === WORKFLOW_FRESHNESS_FILE_COUNT);
record('identity-records-base', Array.isArray(overlayIdentity.entries)
  && overlayIdentity.entries.every(entry => 'base' in entry));

// Catalog configuration is a named software dependency, not a research fixture.
record('static-catalog-dependency-declared', WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES.length === 1
  && WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES[0].admitted === true
  && WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES[0].performanceAssertionsAllowed === false);
record('static-catalog-dependency-not-in-product-overlay',
  !WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES.some(entry =>
    WORKFLOW_FRESHNESS_OVERLAY_PATHS.includes(entry.path)));
record('static-catalog-dependency-names-tests',
  WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES[0].requiredByTests.length === 2
  && WORKFLOW_FRESHNESS_STATIC_DEPENDENCIES[0].requiredByTests.every(file => WORKFLOW_FRESHNESS_TEST_FILES.includes(file)));

// ---------------------------------------------------------- plan and gate controls
const plan = workflowFreshnessStepPlan();
record('plan-has-seven-tests', plan.filter(step => step.kind === 'test').length === 7);
record('plan-test-order', JSON.stringify(plan.filter(step => step.kind === 'test').map(step => step.file))
  === JSON.stringify(WORKFLOW_FRESHNESS_TEST_FILES));
record('plan-single-file-each', new Set(plan.filter(step => step.kind === 'test').map(step => step.file)).size === 7);
record('tests-exist-in-overlay', WORKFLOW_FRESHNESS_TEST_FILES.every(file =>
  WORKFLOW_FRESHNESS_OVERLAY_PATHS.includes('backend/' + overlayPathToBackendRelative(file))));
record('database-url-shape', /^file:\/work\/candidate\/[\w-]+\.db$/.test(WORKFLOW_FRESHNESS_DATABASE_URL));
record('database-path-shape', /^file:\/work\/candidate\/[\w-]+\.db$/.test('file:' + WORKFLOW_FRESHNESS_DATABASE_PATH));
record('database-env-consistent', WORKFLOW_FRESHNESS_DATABASE_URL.slice(5) === WORKFLOW_FRESHNESS_DATABASE_PATH);
record('database-is-work-candidate', WORKFLOW_FRESHNESS_DATABASE_PATH.startsWith('/work/candidate/'));
// One URL has to satisfy the guards of both database tests of the fixed list.
for (const guard of WORKFLOW_FRESHNESS_TEST_DATABASE_URL_PATTERNS)
  record('database-guard-' + guard.source.split('/').pop(), guard.pattern.test(WORKFLOW_FRESHNESS_DATABASE_URL),
    guard.pattern.source);

const allGreen = plan.map(step => ({ name: step.name, exitCode: 0, signal: null, error: null }));
record('gate-all-success-green', summarizeWorkflowFreshness(allGreen, plan.length).green === true);
for (const kind of ['schema-format', 'client-generate', 'strict-types', 'test']) {
  const steps = plan.map(step => step.kind === kind
    ? { name: step.name, exitCode: 1, signal: null, error: null } : { name: step.name, exitCode: 0, signal: null, error: null });
  const summary = summarizeWorkflowFreshness(steps, plan.length);
  record('gate-' + kind + '-nonzero-not-green', summary.green === false && summary.firstFailure !== null);
}
const signalSteps = plan.map((step, index) => index === 2
  ? { name: step.name, exitCode: null, signal: 'SIGKILL', error: null } : { name: step.name, exitCode: 0, signal: null, error: null });
const signalSummary = summarizeWorkflowFreshness(signalSteps, plan.length);
record('gate-signal-keeps-first-cause', signalSummary.green === false && signalSummary.firstFailure.signal === 'SIGKILL');
const errorSteps = plan.map((step, index) => index === 1
  ? { name: step.name, exitCode: null, signal: null, error: 'spawn ENOMEM' } : { name: step.name, exitCode: 0, signal: null, error: null });
record('gate-resource-error-not-green', summarizeWorkflowFreshness(errorSteps, plan.length).green === false);
record('gate-incomplete-plan-not-green', summarizeWorkflowFreshness(allGreen.slice(0, 3), plan.length).green === false);

// The controller is the object the runner drives: a first failure must stop the batch.
const controller = createWorkflowFreshnessController();
controller.record({ name: controller.plan[0].name, exitCode: 0, signal: null, error: null });
record('controller-continues-after-success', controller.shouldContinue() === true);
controller.record({ name: controller.plan[1].name, exitCode: 1, signal: null, error: null });
record('controller-stops-after-first-failure', controller.shouldContinue() === false);
record('controller-keeps-first-cause', controller.summary().firstFailure?.name === controller.plan[1].name);
record('controller-does-not-sign-green', controller.summary().green === false);
const resourceController = createWorkflowFreshnessController();
resourceController.record({ name: resourceController.plan[0].name, exitCode: null, signal: 'SIGKILL', error: null });
record('controller-stops-on-resource-failure', resourceController.shouldContinue() === false);
record('controller-resource-first-cause', resourceController.summary().firstFailure?.signal === 'SIGKILL');

const failed = checks.filter(check => !check.passed);
process.stdout.write('CONTROL_SUMMARY passed=' + (checks.length - failed.length) + ' failed=' + failed.length + '\n');
if (failed.length) {
  for (const check of failed) process.stdout.write('CONTROL_FAILED ' + check.name + ' :: ' + (check.detail ?? '') + '\n');
  process.exitCode = 1;
}
