import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const base = path.join(os.homedir(), '.local/share/fams-research');
const [jobId, mode] = process.argv.slice(2);
const scUi = mode === 'sc-ui';
const preheatPackage = mode === 'preheat-package';
const twoPagePackage = preheatPackage && jobId === 'fams-mainline-integration-088';
const preheatUi = mode === 'preheat-ui' || preheatPackage;
const currentNative = scUi || preheatUi;
const financialInputMapping = !['report', 'isolation', 'transport', 'transport-index', 'preheat-ui', 'preheat-package'].includes(mode);
const transportMode = mode === 'transport' || mode === 'transport-index';
if (repo !== '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1'
  || !/^fams-mainline-integration-[0-9]{3}$/.test(jobId || '')
  || !['isolation', 'transport', 'transport-index', 'component', 'ui', 'sc-ui', 'preheat-ui', 'preheat-package', 'final', 'report'].includes(mode)) throw Error('FIXED_INVOCATION_REQUIRED');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const audit = path.join(repo, 'docs/audits/platform-mainline-integration-2026-11-23');
const ledger = path.join(audit, 'RUN_LEDGER.jsonl');
const append = row => fs.appendFileSync(ledger, JSON.stringify({ at: new Date().toISOString(), jobId, mode, ...row }) + '\n');
append({ phase: 'preparing', runCountIsAuditOnly: true });
const selectionPath = path.join(audit, 'TARGETED_UI_CHECKS.json');
const selectionRelative = path.relative(repo, selectionPath);
const candidateSelectionBytes = mode === 'preheat-ui' && fs.existsSync(selectionPath) ? fs.readFileSync(selectionPath) : null;
const targetedSelection = candidateSelectionBytes ? JSON.parse(candidateSelectionBytes) : {};
const selectedComparison = targetedSelection.comparisonRetainedUi;
const comparisonRetained = mode === 'preheat-ui' && selectedComparison?.jobId === jobId;
const selectedPerformance = targetedSelection.actualPerformanceRetainedUi;
const performanceRetained = mode === 'preheat-ui' && selectedPerformance?.jobId === jobId;
assert(!(comparisonRetained && performanceRetained), 'ambiguous retained UI selection');
if (mode === 'preheat-ui' && jobId === 'fams-mainline-integration-089')
  assert(performanceRetained, '088 retained App selection required for 089');
const retainedSelection = performanceRetained ? selectedPerformance : comparisonRetained ? selectedComparison : null;
let dashboardBuildBaseline = null;
if ((mode === 'ui' || scUi) && fs.existsSync(selectionPath)) {
  const selection = JSON.parse(fs.readFileSync(selectionPath, 'utf8'));
  const prefixes = selection.checkPrefixes;
  if (!Array.isArray(prefixes) || prefixes.length > 20
    || !prefixes.every(value => typeof value === 'string' && /^[A-Z]+-[0-9A-Z-]+$/.test(value)))
    throw Error('UI_SELECTION_INVALID');
  if (selection.scChecks !== undefined && (!Array.isArray(selection.scChecks) || !selection.scChecks.length
    || new Set(selection.scChecks).size !== selection.scChecks.length
    || !selection.scChecks.every(value => ['research', 'saved-run', 'route-scope', 'served'].includes(value))))
    throw Error('SC_SELECTION_INVALID');
  if (selection.dashboardBuildBaseline !== undefined) {
    if (!scUi || selection.dashboardBuildBaseline !== 'accepted-834') throw Error('BUILD_COMPOSITION_INVALID');
    dashboardBuildBaseline = selection.dashboardBuildBaseline;
  }
}
const contract = 'docs/audits/platform-mainline-integration-2026-11-23/INTEGRATION_CONTRACT.md';
if (hash(fs.readFileSync(path.join(repo, contract))) !== '3aeec4655f545c770ff0cbcab2fd6a41ee51401d8a222e26f30fdf2e7dd1cc49') throw Error('CONTRACT_DRIFT');
const addendum = 'docs/audits/platform-mainline-integration-2026-11-23/R1_CONTRACT_ADDENDUM.md';
const addendumSha256 = 'd5de32850cdfc050ca1193e1152f98e2fe83be199404fa8af2bc4219d7dfd63f';
if (hash(fs.readFileSync(path.join(repo, addendum))) !== addendumSha256) throw Error('R1_ADDENDUM_DRIFT');
const fixedManifest = 'docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json';
const manifestBytes = fs.readFileSync(path.join(repo, fixedManifest));
if (hash(manifestBytes) !== 'da268ef4c6d2e6c46d27cdbe4e6990b8fe3721afe95ce05edb28add2a0da415a') throw Error('INPUT_ALLOWLIST_DRIFT');
const manifest = JSON.parse(manifestBytes);
const baselinePath = 'docs/audits/platform-productization-2026-11-23-g1/G1_SOURCE_BASELINE.json';
const baselineBytes = fs.readFileSync(path.join(repo, baselinePath));
if (hash(baselineBytes) !== 'b3af129deffa685664175cd76ee8e3260dec14185f0d32ca2795e0f736aa3e10') throw Error('BASELINE_DRIFT');
const baseline = JSON.parse(baselineBytes);
const toolchain = path.join(base, 'imports/fip-two-strategy-toolchain');
const sumsBytes = fs.readFileSync(path.join(toolchain, 'SHA256SUMS'));
if (hash(sumsBytes) !== '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417') throw Error('TOOLCHAIN_DRIFT');
const observed = spawnSync('systemctl', ['--user', 'list-units', '--all', '--no-legend', '--plain', 'fams-research-fams-mainline-integration-*.scope'], { encoding: 'utf8', timeout: 10000, killSignal: 'SIGKILL' });
if (observed.status !== 0 || observed.stdout.split('\n').some(l => /\b(active|activating|deactivating)\b/.test(l))) throw Error('SERIAL_SCOPE_NOT_CLEAR');

const costs = JSON.parse(fs.readFileSync(path.join(audit, 'ACTIVITY_LEDGER.json'), 'utf8'));
const now = Date.now();
const costSeconds = costs.intervals.reduce((n, r) => {
  const start = Date.parse(r.startedAt), end = r.endedAt ? Date.parse(r.endedAt) : now;
  if (!r.actor || !Number.isFinite(start) || !Number.isFinite(end) || end < start) throw Error('COST_INTERVAL_INVALID');
  return n + (end - start) / 1000;
}, 0);
// User option C removed the ordinary engineering hour gate; retain measured effort.
const files = new Map();
const sourceLocations = new Map();
const controlAudit = '/mnt/c/workspace/financial-asset-manager/docs/audits';
const acceptedJob = path.join(base, 'jobs/fams-mainline-integration-056');
const technicalFixtures = [
  ['acceptance.json', controlAudit + '/platform-productization-2026-11-21/SC_STABLE_CANDIDATE_ENGINEERING_ACCEPTANCE_20261201.json', 'a7e58acec9f42cbfcc4e8b67c23ebcd48a03c1030a4ef0490a2a35e9c7c15495'],
  ['source-identity.json', acceptedJob + '/source-identity.json', '4ffa6e5a3c998a3b96ae71b29b10b49c44b9d9a9dd378db2089a35ab372f4055'],
  ['launcher-result.json', acceptedJob + '/launcher-result.json', 'f714b92e3b8136b8874a14f66eb8f59e824ba9b54885af4121814e64ee8112e9'],
  ['normal-build-manifest.json', acceptedJob + '/results/normal-build-manifest.json', '4baf6ed3ad1224afaef41cbeff6ed7d60a62a121868b1b7d8b41064e74d4530b'],
  ['runtime-build.json', acceptedJob + '/results/runtime-build.json', 'b8bb678a8c4ba631c964225f495aef0e0efc3b8a00ad41c618ee3f5abffbf982'],
  ['669.md', controlAudit + '/qqq-research/669_FAMS_FRONTEND_CONTINUING_AUTHORIZATION.md', '7e582b45a1c6f2d13c2ed54b9a7e0701d3ef3a3f195f22bc0d2d05c94d0e0847'],
  ['G1_INPUT_MANIFEST.json', path.join(base, 'imports/fams-mainline-source-531c66322db04f470813', fixedManifest), 'da268ef4c6d2e6c46d27cdbe4e6990b8fe3721afe95ce05edb28add2a0da415a'],
  ['frontend-publication-v2.mjs', '/home/administrator/.local/share/fams-platform/sb-account-candidate-20261130-v1/frontend-publication-v2.mjs', '595f6d9db8cefd88bf67bc980e28256737c47300002d64eb3ceb7e61fb1d187a'],
  ['toolchain-SHA256SUMS', path.join(toolchain, 'SHA256SUMS'), '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417'],
];
const fixedOverrides = new Map(technicalFixtures.map(([name, from, sha256]) => [
  'scripts/sc-publication-fixtures/' + name, { from, sha256, mode: 'isolation' },
]));
const transportFixtures = [];
if (transportMode) {
  const from = acceptedJob + '/results/normal-build-manifest.json';
  const sha256 = '4baf6ed3ad1224afaef41cbeff6ed7d60a62a121868b1b7d8b41064e74d4530b';
  const bytes = fs.readFileSync(from);
  if (hash(bytes) !== sha256) throw Error('TRANSPORT_MANIFEST_DRIFT');
  transportFixtures.push(['normal-build-manifest.json', from, sha256]);
  const artifacts = JSON.parse(bytes).artifacts;
  const names = mode === 'transport-index' ? artifacts.map(row => {
    if (!/^assets\/[A-Za-z0-9_.-]+\.(js|css)$/.test(row.path)) throw Error('TRANSPORT_ASSET_PATH_REFUSED');
    return row.path.slice('assets/'.length);
  }) : ['vendor-utils-R4nLoBCc.js', 'vendor-zrender-y-wjHE-C.js',
    'vendor-echarts-core-DBjqqg7e.js', 'vendor-react-D1DgNzYO.js', 'index-DuL8A8pM.js',
    'vendor-antd-CBANc4Lx.js', 'vendor-echarts-react-C_x-qb-T.js', 'index-C8TiSIel.css'];
  for (const name of names) {
    const matches = artifacts.filter(row => row.path === 'assets/' + name);
    if (matches.length !== 1 || !/^[a-f0-9]{64}$/.test(matches[0].sha256)) throw Error('TRANSPORT_ASSET_IDENTITY');
    transportFixtures.push(['assets/' + name, acceptedJob + '/candidate-source/frontend/dist/assets/' + name, matches[0].sha256]);
  }
  if (mode === 'transport-index') {
    if (JSON.parse(bytes).indexSha256 !== '551225143cd20467133d6fd5aff3a0a0dec1446350270a2fb7d9f9bb239ba334') throw Error('TRANSPORT_INDEX_DRIFT');
    transportFixtures.push(['actual-index.html', acceptedJob + '/candidate-source/frontend/dist/index.html', JSON.parse(bytes).indexSha256]);
  }
  for (const [name, from, sha256] of transportFixtures) {
    fixedOverrides.set('scripts/sc-transport-fixtures/' + name, { from, sha256, mode });
  }
}
fixedOverrides.set('frontend/src/pages/Dashboard.tsx', {
  from: path.join(base, 'imports/fams-sb-source-c575d3ca80e15641e190/frontend/src/pages/Dashboard.tsx'),
  sha256: 'b8bc6a502dae2dad49314776b69ab939e1b752aa3c24c3e387431d095b5b8cb4', mode: 'sc-ui',
});
let buildComposition = { profile: 'current_native', preservedNativeSources: [] };
function select(relative, expected, sourceOverride) {
  if (sourceOverride !== undefined) {
    const approved = fixedOverrides.get(relative);
    if (!approved || !expected || approved.from !== sourceOverride || approved.sha256 !== expected || approved.mode !== mode)
      throw Error('SOURCE_OVERRIDE_PAIR_REFUSED:' + relative);
  }
  const acceptedSourceInDataDirectory = (Boolean(expected) || currentNative)
    && /^backend\/src\/.+\/data\/.+\.(ts|tsx|js|mjs|cjs)$/.test(relative);
  if (path.isAbsolute(relative) || relative.includes('\\') || relative.split('/').includes('..')
    || /(^|\/)(node_modules|\.env|\.git|backups)(\/|$)|\.(db|sqlite|wal|shm|lock)$/.test(relative)
    || (/(^|\/)data(\/|$)/.test(relative) && !acceptedSourceInDataDirectory)) throw Error(`PATH_REFUSED:${relative}`);
  const file = sourceOverride || path.join(repo, relative);
  if (fs.realpathSync(file) !== file || !fs.lstatSync(file).isFile()) throw Error(`SOURCE_LINK_OR_TYPE:${relative}`);
  const bytes = fs.readFileSync(file), sha256 = hash(bytes);
  if (expected && sha256 !== expected) throw Error(`UNAPPROVED_SOURCE_DRIFT:${relative}`);
  files.set(relative, { path: relative, bytes: bytes.length, sha256 });
  sourceLocations.set(relative, file);
}
const permittedExisting = new Set([
  'frontend/src/App.tsx', 'frontend/src/navigation/workspaceNavigation.tsx', 'frontend/src/navigation/strategyContext.ts', 'frontend/src/pages/Backtest.tsx',
  'frontend/src/components/layout/AppLayout.tsx', 'frontend/src/components/layout/GlobalWorkflowMap.tsx',
  'frontend/src/components/system/SystemReadinessModal.tsx', 'frontend/src/components/common/GlobalRequestProgress.tsx',
  'frontend/src/pages/Assets.tsx', 'frontend/src/pages/Positions.tsx', 'frontend/src/pages/Dashboard.tsx',
  'frontend/src/pages/RelativeRotation.tsx', 'frontend/src/pages/InvestmentPolicy.tsx',
  'frontend/src/pages/DailyReviews.tsx',
  'frontend/src/pages/StrategyWorkspace.tsx', 'frontend/src/pages/StrategyPromotion.tsx', 'frontend/src/index.css',
  'frontend/src/services/relativeRotationService.ts',
]);
let retainedFrontend;
if (retainedSelection) {
  assert.deepEqual(Object.keys(retainedSelection).sort(), ['appProjectionSha256', 'checks', 'indexSha256', 'jobId',
    'manifestSha256', 'retainedJobId', 'softwareBytes', 'strategyWorkspaceSha256',
    ...(performanceRetained ? ['actualPerformanceSha256', 'distFiles', 'softwareFiles'] : [])].sort());
  const { retainedJobId, manifestSha256, appProjectionSha256, strategyWorkspaceSha256, indexSha256, checks, softwareBytes } = retainedSelection;
  const expectedDistFiles = performanceRetained ? retainedSelection.distFiles : 64;
  const expectedSoftwareFiles = performanceRetained ? retainedSelection.softwareFiles : 74;
  assert(/^fams-mainline-integration-[0-9]{3}$/.test(retainedJobId) && retainedJobId !== jobId);
  for (const pin of [manifestSha256, appProjectionSha256, strategyWorkspaceSha256, indexSha256]) assert(/^[a-f0-9]{64}$/.test(pin));
  if (performanceRetained) {
    assert.equal(retainedJobId, 'fams-mainline-integration-088');
    assert.equal(checks, 'performance-intent-and-comparison-metrics');
    assert.match(retainedSelection.actualPerformanceSha256, /^[a-f0-9]{64}$/);
    assert(Number.isSafeInteger(expectedDistFiles) && expectedDistFiles > 0 && expectedDistFiles <= 100);
    assert.equal(expectedSoftwareFiles, expectedDistFiles + 10);
  } else assert(['complete', 'terminal-refusals', 'screenshots-and-failed'].includes(checks));
  assert(Number.isSafeInteger(softwareBytes) && softwareBytes > 0 && softwareBytes < 128 * 1024 * 1024);
  const root = '/mnt/c/Users/Administrator/AppData/Local/FAMS/native-candidates/' + retainedJobId;
  const manifestName = 'native-candidate-manifest.json';
  function retainedPath(relative, directory = false) {
    assert(/^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/.test(relative)
      && !relative.split('/').some(part => part === '.' || part === '..'), 'RETAINED_PATH_REFUSED:' + relative);
    const file = path.join(root, relative);
    const stat = fs.lstatSync(file);
    assert(fs.realpathSync(file) === file && (directory ? stat.isDirectory() : stat.isFile() && stat.nlink === 1),
      'RETAINED_LINK_OR_TYPE:' + relative);
    return file;
  }
  function selectRetained(relative, from, sha256) {
    fixedOverrides.set(relative, { from, sha256, mode });
    select(relative, sha256, from);
  }
  function retainedPayloadAllowed(relative) {
    const supportingSoftware = [
      'frontend/platform-readonly/runtime.mjs', 'frontend/vite.config.ts', 'frontend/mainline-readonly-plugin.mjs',
      'frontend/qqq-sealed-preview.mjs', 'frontend/package.json', 'frontend/package-lock.json',
      'frontend/src/qqq-six-chart/main.tsx',
      'backend/scripts/research/qqq-research/feedback_revision/adapter.mjs',
      'backend/scripts/research/qqq-research/deployment_v2/adapter.mjs',
      'backend/scripts/research/qqq-research/app_integration/accepted-app-adapter.mjs',
    ];
    return typeof relative === 'string' && (supportingSoftware.includes(relative)
      || /^frontend\/dist\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(?:js|css|html|png|jpe?g|webp|svg|ico|woff2?|ttf)$/.test(relative));
  }
  function readRetainedSoftware(relative, maxBytes, expectedBytes) {
    const from = retainedPath(relative);
    const size = fs.statSync(from).size;
    assert(size <= maxBytes, 'RETAINED_SOFTWARE_TOO_LARGE:' + relative);
    if (expectedBytes !== undefined) {
      assert.equal(size, expectedBytes, 'RETAINED_SOFTWARE_SIZE_DRIFT');
    }
    return { from, content: fs.readFileSync(from) };
  }
  retainedPath('ARTIFACTS_RETAINED', true);
  const { from: fromManifest, content: bytes } = readRetainedSoftware(manifestName, 128 * 1024);
  assert.equal(hash(bytes), manifestSha256);
  const retained = JSON.parse(bytes);
  assert.equal(retained.jobId, retainedJobId);
  assert.equal(retained.mode, 'preheat-package');
  assert.equal(retained.financialInputMapping, false);
  assert.deepEqual(retained.realInputs, []);
  assert.equal(retained.toolchainManifestSha256, hash(sumsBytes));
  assert.deepEqual(retained.packageBaseline.app, { files: 171, sha256: appProjectionSha256 });
  assert.equal(retained.packageBaseline.currentFunctionalDelta.files.find(row => row.path === 'frontend/src/pages/StrategyWorkspace.tsx')?.sha256, strategyWorkspaceSha256);
  if (performanceRetained) {
    assert.equal(retained.packageBaseline.verification, 'strict_frontend_build_only');
    assert.equal(retained.build.uiStatus, 'not_run');
    assert.equal(retained.packageBaseline.currentFunctionalDelta.files.find(row => row.path === 'frontend/src/pages/ActualPerformance.tsx')?.sha256,
      retainedSelection.actualPerformanceSha256);
  }
  assert.equal(retained.build.indexSha256, indexSha256);
  assert.equal(retained.files.find(row => row.path === 'frontend/dist/index.html')?.sha256, indexSha256);
  assert.equal(retained.build.previewOrigin, 'http://127.0.0.1:4173');
  assert.equal(retained.build.apiBase, 'http://localhost:4000');
  assert.equal(retained.files.length, expectedSoftwareFiles);
  assert.equal(new Set(retained.files.map(row => row.path)).size, expectedSoftwareFiles);
  assert.equal(retained.files.reduce((sum, row) => sum + row.bytes, 0), softwareBytes);
  let distFiles = 0;
  for (const row of retained.files) {
    assert(retainedPayloadAllowed(row.path), 'RETAINED_SOFTWARE_PATH_REFUSED');
    assert(Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes <= 32 * 1024 * 1024, 'RETAINED_SOFTWARE_SIZE_REFUSED');
    const { from, content } = readRetainedSoftware(row.path, 32 * 1024 * 1024, row.bytes);
    assert(content.length === row.bytes && hash(content) === row.sha256, 'RETAINED_PAYLOAD_DRIFT:' + row.path);
    if (!row.path.startsWith('frontend/dist/')) continue;
    selectRetained(row.path, from, row.sha256);
    distFiles++;
  }
  assert.equal(distFiles, expectedDistFiles);
  const manifestPath = 'frontend/' + manifestName;
  selectRetained(manifestPath, fromManifest, manifestSha256);
  select(selectionRelative, hash(candidateSelectionBytes));
  if (performanceRetained) {
    select('scripts/verify-actual-performance-retained-ui.mjs');
    select('scripts/mainline-integration-scenarios.mjs');
  } else select('scripts/verify-comparison-retained-ui.mjs');
  select('scripts/mainline-served-lifecycle.mjs');
  retainedFrontend = { retainedJobId, manifestPath, manifestSha256, indexSha256, appProjectionSha256, strategyWorkspaceSha256,
    distFiles, verifiedSoftwarePayloads: expectedSoftwareFiles, verifiedSoftwareBytes: softwareBytes,
    selectionSha256: hash(candidateSelectionBytes), checks,
    ...(performanceRetained ? { actualPerformanceSha256: retainedSelection.actualPerformanceSha256 } : {}) };
} else if (!['report', 'isolation', 'transport', 'transport-index'].includes(mode)) {
  // The historical source manifest also inventories research data JSON. It does not
  // authorize consuming those values. Only hash-pinned code may cross a data/ path.
  for (const row of baseline.files.filter(r => !currentNative && r.role === 'accepted_source_v14'
    && (mode !== 'component' || r.path.startsWith('backend/'))
    && (!/(^|\/)data(\/|$)/.test(r.path) || /\.(ts|tsx|js|mjs|cjs)$/.test(r.path)))) select(row.path, permittedExisting.has(row.path) ? null : row.sha256);
  const accepted = JSON.parse(fs.readFileSync(path.join(repo, 'docs/audits/platform-productization-2026-11-23-g1/G1_CHANGED_FILES.json'), 'utf8'));
  const permittedG1 = new Set(['frontend/src/pages/ResearchHistoryWorkspace.tsx', 'frontend/src/pages/ResearchHistoryWorkspace.css', 'frontend/src/services/researchHistoryService.ts']);
  for (const row of accepted.files.filter(r => /^(backend\/src\/platform\/research-history\/|frontend\/src\/)/.test(r.path) && (mode !== 'component' || r.path.startsWith('backend/')))) {
    select(row.path, permittedG1.has(row.path) || permittedExisting.has(row.path) ? null : row.sha256);
  }
  if (currentNative) {
    // Freeze the current native code, not a claim that the old G1 source is unchanged.
    // Only code crosses this mapping; financial values remain the original ten inputs.
    const walkCode = directory => {
      for (const entry of fs.readdirSync(path.join(repo, directory), { withFileTypes: true })) {
        const relative = directory + '/' + entry.name;
        if (entry.isSymbolicLink()) throw Error('SC_SOURCE_LINK_REFUSED');
        if (entry.isDirectory()) walkCode(relative);
        else if (entry.isFile() && /\.(ts|tsx|css)$/.test(entry.name)) select(relative);
      }
    };
    walkCode('frontend/src');
    walkCode('backend/src');
    for (const relative of ['scripts/verify-sc-research-consumption.mjs', 'scripts/verify-sc-saved-run.mjs']) select(relative);
  }
  if (preheatUi) select('scripts/verify-holdings-history-native-ui.mjs');
  if (preheatPackage) select('scripts/native-candidate-artifacts.mjs');
  const required = [
    'backend/package.json', 'backend/package-lock.json', 'backend/tsconfig.json',
    'frontend/package.json', 'frontend/package-lock.json', 'frontend/index.html', 'frontend/tsconfig.json',
    'frontend/tsconfig.node.json', 'frontend/postcss.config.js', 'frontend/tailwind.config.js', 'frontend/vite.config.ts',
    'frontend/qqq-sealed-preview.mjs', 'frontend/mainline-readonly-plugin.mjs', 'frontend/public/fams-user-guide.html',
    'backend/scripts/research/qqq-research/feedback_revision/adapter.mjs',
    'backend/scripts/research/qqq-research/deployment_v2/adapter.mjs',
    'backend/scripts/research/qqq-research/app_integration/accepted-app-adapter.mjs',
    'backend/src/services/strategy/actualPerformanceContracts.ts', 'backend/src/services/strategy/actualPerformanceReadModel.ts',
    'backend/src/routes/platformPerformance.ts', 'backend/src/routes/platformResearchHistory.ts',
    'backend/src/platform/mainline/presentationHost.ts', 'backend/scripts/platform/verify-mainline-integration.ts',
    'frontend/src/pages/StrategyLanding.tsx', 'frontend/src/pages/ActualPerformance.tsx', 'frontend/src/pages/UserGuide.tsx',
    'frontend/src/services/actualPerformanceService.ts', 'scripts/verify-mainline-integration-ui.mjs', 'scripts/verify-mainline-served.mjs',
    'scripts/mainline-served-lifecycle.mjs',
    'frontend/src/services/readOnlySession.ts', 'frontend/src/navigation/readOnlyShell.ts',
    'frontend/src/content/userGuideContent.ts',
  ];
  for (const relative of required.filter(r => mode !== 'component' || r.startsWith('backend/'))) select(relative);
  if (mode === 'component') {
    select('scripts/mainline-integration-scenarios.mjs');
    select('frontend/src/services/readOnlySession.ts');
    select('frontend/src/services/mainlinePageCache.ts');
  }
  if (mode === 'ui' || scUi) {
    select('scripts/probe-mainline-integration-ui.mjs');
    const selection = `${audit}/TARGETED_UI_CHECKS.json`;
    if (fs.existsSync(selection)) select('docs/audits/platform-mainline-integration-2026-11-23/TARGETED_UI_CHECKS.json');
  }
  for (const directory of (mode === 'component' ? ['backend/src/platform/mainline'] : ['frontend/src/navigation', 'backend/src/platform/mainline'])) {
    for (const name of fs.readdirSync(path.join(repo, directory))) if (/^[A-Za-z][A-Za-z0-9.-]*\.(tsx?|css)$/.test(name)) select(`${directory}/${name}`);
  }
  // Optional direct page styles/helpers remain confined to the frozen module set.
  for (const relative of [
    'frontend/src/pages/StrategyLanding.css', 'frontend/src/pages/ActualPerformance.css', 'frontend/src/pages/UserGuide.css',
    'frontend/src/services/mainlineSession.ts', 'frontend/src/services/mainlinePageCache.ts',
    'frontend/src/services/mainlineOperationObserver.ts',
    'backend/scripts/platform/mainline-integration-test-host.ts', 'scripts/mainline-integration-scenarios.mjs',
  ]) if ((mode !== 'component' || relative.startsWith('backend/')) && fs.existsSync(path.join(repo, relative))) select(relative);
  if (financialInputMapping) for (const row of manifest.inputRows) select(row.path, row.sha256);
  select(fixedManifest, hash(manifestBytes));
} else if (mode === 'isolation') {
  select(fixedManifest, hash(manifestBytes));
} else if (transportMode) {
  select('scripts/diagnose-sc-navigation-transport.mjs');
  if (mode === 'transport') {
    select('scripts/diagnose-native-cors.mjs');
    select('scripts/native-candidate-artifacts.mjs');
  }
  select('scripts/mainline-served-lifecycle.mjs');
  for (const [name, from, sha] of transportFixtures) select('scripts/sc-transport-fixtures/' + name, sha, from);
} else {
  const report = JSON.parse(fs.readFileSync(path.join(audit, 'REPORT_ASSET_MANIFEST.json'), 'utf8'));
  for (const row of report.files) {
    if (!row.path.startsWith('docs/audits/platform-mainline-integration-2026-11-23/')) throw Error('REPORT_PATH_REFUSED');
    select(row.path, row.sha256);
  }
  select('scripts/verify-mainline-integration-report.mjs');
  select('docs/audits/platform-mainline-integration-2026-11-23/REPORT_ASSET_MANIFEST.json');
}
for (const relative of ['scripts/run-mainline-integration-task.mjs', 'scripts/mainline-type-baseline.mjs', contract, addendum]) select(relative);
if (mode === 'isolation') {
  select('scripts/mainline-publication-safety.mjs');
  select('scripts/verify-mainline-publication-safety.mjs');
  select('scripts/execute-mainline-publication.mjs');
  select('scripts/prepare-mainline-publication.mjs');
  select('scripts/verify-sc-publication-controls.mjs');
  select('scripts/mainline-served-lifecycle.mjs');
  select('scripts/verify-mainline-served-controls.mjs');
  select('scripts/run-mainline-served-check.sh');
  select('scripts/verify-mainline-served.mjs');
  // Fixed technical receipts only. No new financial inputs or host mount is added.
  for (const [name, from, sha] of technicalFixtures) select('scripts/sc-publication-fixtures/' + name, sha, from);
}
if (dashboardBuildBaseline) {
  const relative = 'frontend/src/pages/Dashboard.tsx';
  const preserved = files.get(relative);
  if (!preserved || preserved.sha256 !== 'eeed66d9ec16250d9046e0c22f97e702a50b919b99da22bdd8c8b96eaf0d6f0b')
    throw Error('PRESERVED_DASHBOARD_SOURCE_DRIFT');
  const from = path.join(base, 'imports/fams-sb-source-c575d3ca80e15641e190', relative);
  const sha256 = 'b8bc6a502dae2dad49314776b69ab939e1b752aa3c24c3e387431d095b5b8cb4';
  select(relative, sha256, from);
  buildComposition = { profile: 'sc_frontend_with_accepted_834_dashboard',
    buildSource: { path: relative, source: from, sha256 }, preservedNativeSources: [preserved] };
}
let packageBaseline;
if (preheatPackage) {
  const { preheatPublicResources, requireProjection } = await import('./native-candidate-artifacts.mjs');
  const appPath = name => /^(frontend\/|backend\/scripts\/research\/qqq-research\/)/.test(name);
  const installedAppSha256 = 'e9f1ce9fd4de0c9d4eba3a0d5f7c083cb47cf4d4526616038d0bb45fdb37e03d';
  const appRows = [...files.values()].filter(row => appPath(row.path)).sort((a, b) => a.path.localeCompare(b.path));
  let installedRows = appRows;
  let twoPageDelta;
  if (twoPagePackage) {
    const installedJobId = 'fams-mainline-integration-086';
    const sourceIdentitySha256 = 'a22861fb7a1c5de88095dec76fb94c9e24f95fa2b544684afa4c3f22371b55e5';
    const manifestSha256 = 'a2817bc28a229e1d8be844382d334cce8c329225359b0f02f6e36b6f6a4ec5eb';
    const installedIdentityBytes = fs.readFileSync(path.join(base, 'jobs', installedJobId, 'source-identity.json'));
    const installedManifestBytes = fs.readFileSync('/mnt/c/Users/Administrator/AppData/Local/FAMS/native-candidates/'
      + installedJobId + '/native-candidate-manifest.json');
    assert.equal(hash(installedIdentityBytes), sourceIdentitySha256);
    assert.equal(hash(installedManifestBytes), manifestSha256);
    const installedIdentity = JSON.parse(installedIdentityBytes);
    assert.equal(installedIdentity.jobId, installedJobId);
    assert.equal(JSON.parse(installedManifestBytes).sourceDigest, installedIdentity.sourceDigest);
    installedRows = installedIdentity.sourceFiles.filter(row => appPath(row.path)
      && !Object.hasOwn(preheatPublicResources, row.path.replace(/^frontend\/public\//, '')));
    assert.deepEqual(appRows.map(row => row.path), installedRows.map(row => row.path), '086 App path set changed');
    const approved = new Map([
      ['frontend/src/pages/ActualPerformance.tsx', '1ff5864fff7869e2f740f73d00c0fe0c3bd75be842c798f2714598225f74845f'],
      ['frontend/src/pages/StrategyWorkspace.tsx', '0b9bd475a0bc92583acb88b48a6a2b439f09f4332de6a30fc1d7d58d4738057b'],
    ]);
    const changes = appRows.flatMap((after, index) => {
      const before = installedRows[index];
      if (approved.has(after.path)) {
        assert.notEqual(after.sha256, before.sha256, after.path);
        assert.equal(after.sha256, approved.get(after.path), after.path);
        return [{ before, after }];
      }
      assert.deepEqual(after, before, 'unapproved 086 App delta: ' + after.path);
      return [];
    });
    assert.equal(changes.length, approved.size);
    twoPageDelta = { installedJobId, sourceIdentitySha256, manifestSha256,
      installedApp: requireProjection(installedRows, appPath, 171, installedAppSha256, 'installed 086 App'), changes };
  }
  const app = requireProjection(appRows, appPath, 171,
    twoPagePackage ? '9fd3dcd9a376f7cadfa58b28a62e20eb80e80e459b536b8d6590f6a3c00ee15d' : installedAppSha256,
    twoPagePackage ? '086 App plus two released page sources' : '077 App plus verified history and comparison result ownership');
  const priorApp = requireProjection(installedRows.map(row => row.path === 'frontend/src/pages/StrategyWorkspace.tsx'
    ? { ...row, bytes: 137211, sha256: '7e2d9979abc88d6b758fa664929bd7492e7703b2468884a66ca2f484ccb0ee42' } : row),
  appPath,
  171, '4a3d360144525249e70e380e329ec1e7ab62bc85e043bc197fe2921c30982176', '077 App before the exact comparison presentation delta');
  // These public pages and instructional diagrams were outside the 071 build.
  // Historical runtime/evidence screenshots contain uncontrolled account or research material.
  for (const [name, pin] of Object.entries(preheatPublicResources)) select('frontend/public/' + name, pin);
  if (manifest.inputRows.some(row => row.protectedValuesAllowed !== false))
    throw Error('PACKAGE_DISPLAY_DEPENDENCY_METADATA_REFUSED');
  packageBaseline = { app, publicResources: preheatPublicResources, priorAppJobId: 'fams-mainline-integration-071',
    currentFunctionalDelta: { priorAppJobId: 'fams-mainline-integration-077', priorApp,
      files: twoPageDelta ? twoPageDelta.changes.map(({ after }) => after) : [{ ...files.get('frontend/src/pages/StrategyWorkspace.tsx') }] },
    ...(twoPageDelta ? { twoPageDelta, verification: 'strict_frontend_build_only' } : {}),
    priorAppSourceReceiptSha256: '2a8ee124bbdf2eee2218253af08d45ad92ea491e022b79b83b089a6309652739',
    typeCompatibilityDelta: { writerReleaseMessage: 'msg_e28167060da2',
      adapterWriterReleaseMessage: 'msg_1829f20e9e0c',
      priorAppProjectionSha256: '3a692ef81aa13997abfc228d8f57deca6729fceb3b084cda01f610ca9c7633fb',
      files: rowsForTypeCompatibility() },
    acceptedDisplayInputManifest: { path: fixedManifest, sha256: hash(manifestBytes),
      files: manifest.inputRows.map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 })) } };
}
function rowsForTypeCompatibility() {
  return ['frontend/src/qqq-app-integration/CapitalWeights.ts',
    'frontend/src/qqq-app-integration/entry-research/EntryResearch.tsx',
    'frontend/src/qqq-research/main.tsx', 'frontend/src/qqq-six-chart/main.tsx',
    'backend/scripts/research/qqq-research/app_integration/accepted-app-adapter.mjs']
    .map(name => ({ ...files.get(name) }));
}
const rows = [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
for (const row of rows.filter(r => /\.(mjs|sh)$/.test(r.path))) {
  const actualSource = sourceLocations.get(row.path);
  const command = row.path.endsWith('.mjs') ? [process.execPath, ['--check', actualSource]] : ['bash', ['-n', actualSource]];
  const check = spawnSync(...command, { encoding: 'utf8', timeout: 10000 });
  if (check.status !== 0) throw Error(`STATIC_SYNTAX_REFUSED:${row.path}:${check.stderr}`);
}
const check = spawnSync('sha256sum', ['--quiet', '-c', 'SHA256SUMS'], { cwd: toolchain, encoding: 'utf8', timeout: 180000, maxBuffer: 1024 * 1024 });
if (check.status !== 0) throw Error('TOOLCHAIN_BYTES_INVALID');
function treeBytes(directory) {
  let count = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === '.sandbox-root') continue;
    const file = path.join(directory, entry.name), stat = fs.lstatSync(file);
    count += stat.isDirectory() ? treeBytes(file) : stat.size;
  }
  return count;
}
let ownBytes = 0;
for (const [directory, prefix] of [[path.join(base, 'jobs'), 'fams-mainline-integration-'], [path.join(base, 'imports'), 'fams-mainline-source-'], [path.join(base, 'deployments'), 'fams-mainline-integration-']]) {
  if (!fs.existsSync(directory)) continue;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) if (entry.name.startsWith(prefix)) ownBytes += treeBytes(path.join(directory, entry.name));
}
const sourceBytes = rows.reduce((n, r) => n + r.bytes, 0);
if (ownBytes + sourceBytes >= 4 * 1024 ** 3) throw Error('NEW_DISK_LIMIT_REACHED');
const sums = rows.map(r => `${r.sha256}  ${r.path}\n`).join('');
const sourceDigest = hash(sums), source = path.join(base, 'imports', `fams-mainline-source-${sourceDigest.slice(0, 20)}`);
if (!fs.existsSync(source)) {
  fs.mkdirSync(source, { mode: 0o700 });
  for (const row of rows) {
    const b = fs.readFileSync(sourceLocations.get(row.path));
    if (hash(b) !== row.sha256) throw Error('SOURCE_CHANGED_DURING_SNAPSHOT');
    const target = path.join(source, row.path); fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, b, { flag: 'wx', mode: 0o400 });
  }
  for (const relative of ['backend/node_modules', 'frontend/node_modules', 'dependencies/browser', 'dependencies/playwright-core']) fs.mkdirSync(path.join(source, relative), { recursive: true });
  fs.writeFileSync(path.join(source, 'SHA256SUMS'), sums, { flag: 'wx', mode: 0o400 });
} else if (hash(fs.readFileSync(path.join(source, 'SHA256SUMS'))) !== sourceDigest) throw Error('SNAPSHOT_COLLISION');
const job = path.join(base, 'jobs', jobId);
fs.mkdirSync(job, { mode: 0o700 }); fs.mkdirSync(path.join(job, '.sandbox-root'), { mode: 0o700 });
fs.writeFileSync(path.join(job, 'source-identity.json'), JSON.stringify({
  stage: ['S-C', 'S-F'], jobId, mode, source, sourceDigest, sourceBytes, files: rows.length,
  contractSha256: hash(fs.readFileSync(path.join(repo, contract))), addendumSha256, inputManifestSha256: hash(manifestBytes),
  toolchainBytesVerified: true, toolchainManifestSha256: hash(sumsBytes), financialInputMapping,
  accounting: { observedOwnDiskBytesBeforeRun: ownBytes, diskLimitBytes: 4 * 1024 ** 3, observedActiveRoleSeconds: costSeconds, effectiveEngineeringLimitSeconds: null },
  sourceBinding: performanceRetained ? 'retained_performance_frontend_without_financial_inputs'
    : comparisonRetained ? 'retained_comparison_frontend_without_financial_inputs'
    : dashboardBuildBaseline ? 'current_native_code_with_explicit_accepted_dashboard_build_source'
    : preheatUi ? 'current_native_code_without_financial_inputs'
    : scUi ? 'current_native_code_candidate_not_historical_G1_acceptance' : 'original_manifest_with_scoped_overrides',
  buildComposition,
  ...(preheatPackage ? { packageBaseline, realInputs: [] } : {}),
  ...(retainedSelection ? { retainedFrontend, realInputs: [] } : {}),
  productionAllowed: false, network: 'private_namespace_loopback_only', sourceFiles: rows,
  hostPreparationSha256: hash(fs.readFileSync(fileURLToPath(import.meta.url))),
}, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
append({ phase: 'snapshot_ready', sourceDigest, files: rows.length, sourceBytes });
process.stdout.write(source);
