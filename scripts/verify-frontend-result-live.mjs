import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import {
  assertOwnedVerificationEntry, runOwnedVerification, twoPageDeltaRequest, verificationProfile,
} from './mainline-owned-verification-scope.mjs';
import {
  ownedBrowserServer, responseBudget, servedChromiumArgs, servedLifecycle, toolchainPin, verifyBrowserToolchain, within,
} from './mainline-served-lifecycle.mjs';

const self = fileURLToPath(import.meta.url);
const native = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
const scratchRoot = '/home/administrator/.local/share/fams-platform';
const windows = '/mnt/c/Users/Administrator/AppData/Local/FAMS';
const recovery = windows + '/native-publication-recovery';
const target = '/mnt/c/workspace/financial-asset-manager';
const capture = target + '/docs/audits/platform-productization-2026-11-21/SC_CONTROLLED_INTEGRATION_CAPTURE_20261202.mjs';
const captureReceipt = capture.replace('_CAPTURE_', '_RECEIPT_');
const pendingTemplate = native + '/docs/audits/platform-productization-2026-11-21/SF_FRONTEND_RESULT_LIVE_CHECK_REQUEST_20261203.json';
export const frontendOrigin = 'http://127.0.0.1:3000';
export const apiOrigin = 'http://localhost:4000';
export const candidate = Object.freeze({
  jobId: 'fams-mainline-integration-086',
  manifestSha256: 'a2817bc28a229e1d8be844382d334cce8c329225359b0f02f6e36b6f6a4ec5eb',
  indexSha256: 'c2cc1fda16b93c43297232b1bb8cefb1e08207eb2c4477039a9885007aaf4a78',
});
const appProjection = 'e9f1ce9fd4de0c9d4eba3a0d5f7c083cb47cf4d4526616038d0bb45fdb37e03d';
const sourcePin = '75184c325c3180e7495d4eb26e06d8e19c7321aadb905413a293364d7198923a';
const strategyEntry = '/strategy-run/portfolio';
const sourceExitEntry = '/strategy-run';
const performanceEntry = '/actual-performance';
export const performanceCapabilities = '/api/v1/platform-performance/capabilities';
const performanceSession = '/api/v1/research-history/session';
const { entry: deltaEntry, file: deltaRequestFile, observation: deltaObservation } = twoPageDeltaRequest;
const deltaFollowupEntry = twoPageDeltaRequest.followupEntry;
const sourceFollowupEntry = twoPageDeltaRequest.sourceEntry;
const isDeltaEntry = entry => [deltaEntry, deltaFollowupEntry, sourceFollowupEntry].includes(entry);
const deltaMode = 'two-page-served-delta';
const deltaSchema = 'fams.two-page-served-delta-request.v1';
const deltaFolder = 'two-page-served-delta';
const deltaMetricContinuation = Object.freeze({
  folder: 'two-page-served-delta-metric-followup',
  resultSha256: '7fcf8e081ef98a2281d74bb0e3893c12e4aa75ae17522af31deed65f432c4b3e',
  scopeSha256: '7afc02462a9fa20822a1479ee3b36eea2f6eff620e2be4ffdb976ba503cf83d0',
});
const sourceContinuation = Object.freeze({
  folder: 'two-page-served-delta-source-followup',
  resultSha256: '7d864bc3cb3bd481476a473ec917f7f7bf6e83a11f68fa8f12908cf9ac7c3ee6',
  scopeSha256: '17c35ea28abce8d41f9e9ee288d5b1178f6e00a0a12103557b3f907ecb982aa7',
});
const sourceCookieRecovery = Object.freeze({
  folder: 'two-page-served-delta-source-cookie-recovery',
  resultSha256: '3f611abf83ab28c301915651cae89d47b280d9397158e846366539078435e9d9',
  scopeSha256: '2891998e2dbd16646c631742673282c7aec782c2630ecf56fa364005fad46c03',
});
const bootstrapBodyLimit = 4096;
const bootstrapAgeSeconds = 28800;
const localReadScope = 'research-history:read';
const readOnlyBoundary = Object.freeze({
  manualPlanningAllowed: false, executionEligible: false, formalTradingUnlocked: false, autoTradeUnlocked: false,
  canCreateOrder: false, orderCreateAllowed: false,
});
const deltaBindingPath = target + '/docs/audits/platform-productization-2026-11-21/SF_TWO_PAGE_FRONTEND_BINDING_20261203.json';
export const deltaCandidate = Object.freeze({
  jobId: 'fams-mainline-integration-088',
  manifestSha256: 'b0da83e9bb1f1014dbeb6c3478cb0d1dadc246247d07499372ad69f3d752c702',
  indexSha256: '39ce55e876fed945a11ed3415db15227145744dde1b62a846fe66c395072d1f5',
});
const deltaAppProjection = '9fd3dcd9a376f7cadfa58b28a62e20eb80e80e459b536b8d6590f6a3c00ee15d';
const deltaSources = new Map([
  ['frontend/src/pages/StrategyWorkspace.tsx', '0b9bd475a0bc92583acb88b48a6a2b439f09f4332de6a30fc1d7d58d4738057b'],
  ['frontend/src/pages/ActualPerformance.tsx', '1ff5864fff7869e2f740f73d00c0fe0c3bd75be842c798f2714598225f74845f'],
]);
const deltaIds = ['36679dec-3d04-4539-ab82-a78e43958b9f', '57f70aca-ea79-4b36-8a62-eb2b4f2d52a2'];
const deltaPlanHash = 'e655a8c2d019ce5bfc9ad6ab2cff7976c662c46dcc149e6ffae724505d9c2d6f';
const deltaInstallation = Object.freeze({
  bindingSha256: '9a76dcbd97ddd53947e976a8834a4162f83379916ce68fd45e69f4377610dd84',
  planSha256: '0ee7de85a2359436f362e1fcbda105f14e4ccab6677d36dba743ac9044ad0f07',
  resultSha256: 'd2e2374738c49a4c19d2af4e4f464753fb121b5a1e48561b434581432d1f1e60',
});
const deltaReuse = Object.freeze({
  history086: 'f5cc5f5ee41638a852ba1e1a77e118cd4cd102c85953ceb0a56ebaef9e1316e3',
  app089: 'dafadc5d93fbdfd5490d1789257ba5d8adaaa6732e19ab1e3af2ed002576c38e',
});
const isDelta = request => request.schemaVersion === deltaSchema;
const candidateFor = request => isDelta(request) ? deltaCandidate : candidate;
export const requestFileFor = entry => isDeltaEntry(entry) ? deltaRequestFile : 'frontend-result-live-request.json';
const performanceImageName = width => 'actual-performance-live-' + width + '.png';
const metricImageName = width => 'frontend-result-live-metrics-' + width + '.png';
const prefix = '/api/v1/portfolio-backtest/alipay-comparison';
const list = prefix + '/runs?userId=default&limit=10';
const batchPath = '/api/v1/portfolio-execution/batches';
const detail = id => prefix + '/runs/' + id + '?userId=default';
const health = '/health';
const apiShell = new Set([health, '/api/v1/alerts/unread?userId=default&limit=30']);
const legacyReads = new Set([
  '/api/v1/platform-workflow/v2/capabilities',
  '/api/v1/investment-workflow/asset-strategies',
  '/api/v1/investment-workflow/asset-strategy-config/defensive_permanent_portfolio/versions?userId=default',
  '/api/v1/investment-workflow/strategy-performance?userId=default',
  '/api/v1/investment-policy/current?userId=default',
  list, prefix + '/active-plan?userId=default',
]);
const sessionPaths = new Set(['/api/v1/research-history/session', '/api/v1/platform-workflow/v2/session/local']);
const oldPortfolioIds = new Set(['ac3e3a1b-57ca-4794-8ecf-5ad3a95e3e5a', 'a7dc4e32-9cc2-453d-b114-7ed2595ebd8a']);
const widths = [1440, 768, 390];
const imageName = width => 'frontend-result-live-' + width + '.png';
const jsonLimit = 16 * 1024 * 1024;
const sha = content => createHash('sha256').update(content).digest('hex');
const isSha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const isId = value => typeof value === 'string' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(value);
const isObservation = value => typeof value === 'string' && value.startsWith(recovery + '/') &&
  /^observation-frontend-install-[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(value.slice(recovery.length + 1));
const viewportFollowup = Object.freeze({
  observation: recovery + '/observation-frontend-install-mainline-front-results-20261203',
  requestSha: 'c1fac338632aa112efc8917286ba660fe8608787de58e46472c1dd2a7756e092',
  failureSha: '9cb98a9cf0bdfecadf00e89d47d37fae2a20dc4b401ad9bdce2ee4297edfb69d',
  scopeSha: 'ce1aac2ff03cd2b98b0a7946054199170da8e7c0b1e5abd5d41a5743317687e4',
  installationSha: 'ba05c73568fb380f73f18696e52cc48c8be32879f54ef3a33f92fce1be86e7dd',
  folder: 'followup-viewport-close',
});
const fullRecovery = Object.freeze({
  folder: 'followup-full-results',
  originalFailureSha256: viewportFollowup.failureSha,
  originalScopeSha256: viewportFollowup.scopeSha,
  diagnosticResultSha256: '12e12e00e40232ab3f32017ca62b0baf1a5eec45525b2dd7d4a9bcacb2cba6af',
  diagnosticScopeSha256: '02f49992a2437f37445167e712b3bc0c96a342722148fbbb7cb5d17fe90286ec',
});
const diagnosticImage = {
  width: 1440, file: 'frontend-result-live-obscured-1440.png',
  sha256: 'e06ef3c21d259d52f2bffd5c5ec218a2cff233b64e491b135fe3a44c78afd051',
};
const publicEntries = new Map([
  ['--request', '--owned-child'],
  ['--followup-viewport-close', '--owned-followup-viewport-close'],
  ['--recover-full-results', '--owned-recover-full-results'],
  ['--two-page-served-delta', deltaEntry],
  ['--two-page-served-delta-metric-followup', deltaFollowupEntry],
  ['--two-page-served-delta-source-followup', sourceFollowupEntry],
]);
const keys = (value, expected) => value && !Array.isArray(value) &&
  Object.keys(value).sort().join(',') === expected;
const same = (a, b) => Object.keys(b).every(key => a?.[key] === b[key]) &&
  Object.keys(a ?? {}).length === Object.keys(b).length;
const fault = (code, blocked = false) => Object.assign(new Error(code), { code, blocked });
const requireThat = (value, code, blocked = false) => { if (!value) throw fault(code, blocked); };
const exclusive = (filename, data) => fs.writeFileSync(filename, data, { flag: 'wx', mode: 0o600 });
const save = (filename, data) => exclusive(filename, JSON.stringify(data, null, 2) + '\n');

function physicalRead(file, limit) {
  requireThat(fs.realpathSync(file) === file, 'UNSAFE_PRIVATE_FILE');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    requireThat(stat.isFile() && stat.nlink === 1 && stat.size <= limit, 'UNSAFE_PRIVATE_FILE');
    // Bound reads even if a file grows after fstat.
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = fs.readSync(fd, buffer, offset, buffer.length - offset, null);
      if (!count) break;
      offset += count;
    }
    requireThat(offset === stat.size, 'PRIVATE_FILE_LENGTH_CHANGED');
    return buffer.subarray(0, offset);
  } finally { fs.closeSync(fd); }
}
function parseJson(bytes, code = 'INVALID_JSON') {
  try { return JSON.parse(bytes); } catch { throw fault(code); }
}
function pinned(bytes, expected, code) {
  requireThat(isSha(expected) && Buffer.isBuffer(bytes) && sha(bytes) === expected, code);
  return parseJson(bytes, code);
}

export function parseLiveRequest(bytes, expectedSha, entry = '--owned-child') {
  const request = pinned(bytes, expectedSha, 'LIVE_REQUEST_SHA_MISMATCH');
  const delta = isDeltaEntry(entry);
  requireThat(keys(request, 'apiOrigin,candidate,frontendOrigin,installation,observation,schemaVersion,scope,status,target') &&
    request.schemaVersion === (delta ? deltaSchema : 'fams.frontend-result-live-request.v1'), 'LIVE_REQUEST_SCHEMA');
  requireThat(request.status === 'active', 'LIVE_REQUEST_PENDING', true);
  requireThat(request.target === target && request.frontendOrigin === frontendOrigin && request.apiOrigin === apiOrigin &&
    same(request.candidate, candidateFor(request)), 'LIVE_TARGET_OR_CANDIDATE_MISMATCH');
  const { scope, installation, observation } = request;
  requireThat(keys(scope, 'activePlanHash,family,operationIds,userId') && scope.userId === 'default' &&
    scope.family === 'alipay-comparison' && (scope.activePlanHash === null || isSha(scope.activePlanHash)) &&
    Array.isArray(scope.operationIds) && scope.operationIds.length <= 2 &&
    scope.operationIds.every(id => isId(id) && !oldPortfolioIds.has(id)) &&
    new Set(scope.operationIds).size === scope.operationIds.length, 'LIVE_SCOPE_REFUSED');
  if (delta) requireThat(scope.activePlanHash === deltaPlanHash && scope.operationIds.length === deltaIds.length &&
    deltaIds.every((id, index) => scope.operationIds[index] === id), 'LIVE_SCOPE_REFUSED');
  requireThat(isObservation(observation) && keys(installation, 'bindingSha256,planSha256,resultSha256') &&
    Object.values(installation).every(isSha), 'LIVE_INSTALLATION_PROOF_REQUIRED', true);
  if (delta) {
    requireThat(observation === deltaObservation, 'DELTA_OBSERVATION_REFUSED');
    requireThat(same(installation, deltaInstallation), 'DELTA_INSTALLATION_IDENTITY_REFUSED');
  }
  return request;
}

export function verifyInstallation(request, { resultBytes, planBytes, manifestBytes, bindingBytes }) {
  const result = verifyInstallReceipt(request, resultBytes);
  const plan = pinned(planBytes, request.installation.planSha256, 'INSTALLATION_PLAN_SHA_MISMATCH');
  const manifest = pinned(manifestBytes, candidateFor(request).manifestSha256, 'CANDIDATE_MANIFEST_SHA_MISMATCH');
  if (isDelta(request)) {
    const document = pinned(bindingBytes, request.installation.bindingSha256, 'DELTA_INSTALLATION_BINDING_SHA_MISMATCH');
    verifyDeltaInstallBinding(plan, bindingBytes, document);
  }
  return verifyAssetProjection(request, result, plan, manifest);
}

export function verifyDeltaInstallBinding(plan, bytes, binding) {
  requireThat(plan.releaseBinding?.path === deltaBindingPath && typeof plan.releaseBinding.document === 'string' &&
    Buffer.from(plan.releaseBinding.document).equals(bytes) &&
    plan.databaseSchemaVerified === false && plan.generatedClientModels === null && !plan.lifecycleScopeSha &&
    binding?.schemaVersion === 'fams.native.publication.release-binding.v1' && binding.notAnExecutionApproval === true &&
    binding.target === target && Array.isArray(binding.components) && binding.components.length === 1 && binding.components[0] === 'frontend' &&
    binding.processActions === 'none' && keys(binding.candidates, 'frontend') &&
    keys(binding.baseline, 'frontend') && keys(binding.allowlist, 'frontend') &&
    binding.candidates.frontend?.mode === 'preheat-package' && binding.candidates.frontend.count === 74 &&
    binding.candidates.frontend.jobId === deltaCandidate.jobId &&
    binding.candidates.frontend.manifestSha === deltaCandidate.manifestSha256 &&
    Array.isArray(plan.rows) && Array.isArray(binding.allowlist.frontend) && binding.allowlist.frontend.length === 64 &&
    new Set(binding.allowlist.frontend).size === 64 &&
    plan.rows.every(row => binding.allowlist.frontend.includes(row.path)), 'DELTA_INSTALLATION_BINDING_SCOPE');
}

export function verifyInstallReceipt(request, resultBytes) {
  const { installation, observation } = request;
  const expected = candidateFor(request);
  requireThat(same(request.candidate, expected) && isObservation(observation), 'LIVE_TARGET_OR_CANDIDATE_MISMATCH');
  const result = pinned(resultBytes, installation.resultSha256, 'INSTALLATION_RECEIPT_SHA_MISMATCH');
  requireThat(result.schemaVersion === 'fams.native.maintenance.result.v1' && result.synthetic === false &&
    result.status === 'CODE_INSTALLED_SELF_CHECK_PENDING' && result.code === result.status &&
    result.planSha === installation.planSha256 && result.releaseBindingSha === installation.bindingSha256 &&
    result.recovery?.observation === observation && result.primary === null && Array.isArray(result.secondary) &&
    !result.secondary.length && result.databaseNotTouched === true &&
    result.services?.status === 'NO_PROCESS_ACTIONS' && Array.isArray(result.services.effects) && !result.services.effects.length &&
    result.profile?.status === result.status && result.profile.planSha === result.planSha && result.profile.synthetic === false &&
    result.profile.codeBackup?.kind === 'frontend_code_only' && result.profile.codeBackup.recoverable === true &&
    !result.profile.rollback && result.served?.status === 'pending' &&
    result.served.identityVerified === true && result.served.assetsVerified === true &&
    result.served.indexSha === expected.indexSha256 && result.served.staticAssets === 8 &&
    (!isDelta(request) || result.profile.codeBackup.databaseNotTouched === true),
  'INSTALLATION_NOT_PROVEN', true);
  return result;
}
function verifyAssetProjection(request, result, plan, manifest) {
  const expected = candidateFor(request);
  const sourceRows = manifest.packageBaseline?.currentFunctionalDelta?.files;
  const expectedSources = isDelta(request) ? deltaSources : new Map([['frontend/src/pages/StrategyWorkspace.tsx', sourcePin]]);
  requireThat(manifest.schemaVersion === 'fams.native-candidate.v1' && manifest.jobId === expected.jobId &&
    manifest.mode === 'preheat-package' && manifest.financialInputMapping === false &&
    Array.isArray(manifest.realInputs) && !manifest.realInputs.length && manifest.files?.length === 74 &&
    manifest.packageBaseline?.app?.files === 171 &&
    manifest.packageBaseline.app.sha256 === (isDelta(request) ? deltaAppProjection : appProjection) &&
    [...expectedSources].every(([source, digest]) => sourceRows?.some(row => row.path === source && row.sha256 === digest)) &&
    manifest.build?.indexSha256 === expected.indexSha256 && manifest.build.apiBase === apiOrigin,
  'CANDIDATE_MANIFEST_SCOPE');
  const dist = manifest.files.filter(row => row.path.startsWith('frontend/dist/'));
  const assets = new Map();
  for (const row of dist) {
    requireThat(/^frontend\/dist\/(?:[A-Za-z0-9_-][\w.-]*\/)*[A-Za-z0-9_-][\w.-]*$/.test(row.path) &&
      isSha(row.sha256) && Number.isSafeInteger(row.bytes) && row.bytes > 0 && row.bytes <= jsonLimit, 'CANDIDATE_ASSET_SCOPE');
    assets.set(row.path.slice('frontend/dist'.length), { sha256: row.sha256, bytes: row.bytes });
  }
  const binding = plan.releaseBinding;
  requireThat(plan.schemaVersion === 'fams.native.publication.plan.v1' && plan.synthetic === false &&
    plan.target === target && plan.processActions === 'none' && plan.components?.length === 1 &&
    plan.components[0] === 'frontend' && binding?.sha256 === result.releaseBindingSha &&
    typeof binding.document === 'string' && sha(binding.document) === request.installation.bindingSha256, 'INSTALLATION_PLAN_SCOPE');
  const bound = parseJson(binding.document).candidates;
  requireThat(keys(bound, 'frontend') && bound.frontend.jobId === expected.jobId &&
    bound.frontend.manifestSha === expected.manifestSha256, 'INSTALLATION_CANDIDATE_MISMATCH');
  requireThat(dist.length === 64 && assets.size === 64 && assets.get('/index.html')?.sha256 === expected.indexSha256 &&
    plan.rows?.length === 64 && new Set(plan.rows.map(row => row.path)).size === 64 && plan.rows.every(row =>
      row.side === 'frontend' && row.path.startsWith('frontend/dist/') &&
      assets.has(row.path.slice('frontend/dist'.length)) && same(row.next, assets.get(row.path.slice('frontend/dist'.length)))),
  'INSTALLATION_ASSET_SCOPE');
  return assets;
}

export function requestDecision({ method, address, scope, assets, channel, delta = false, performance = false,
  navigation = false, mainFrame = false, header = false, sourceFollowup = false, resourceType,
  headers, postData, redirected = false, sessionAttempts = 0 }) {
  let url;
  try { url = new URL(address); } catch { return 'invalid_url'; }
  if (![frontendOrigin, apiOrigin].includes(url.origin) || url.username || url.password || url.hash || url.href !== address) return 'origin_or_url';
  if (sourceFollowup) {
    if (url.origin !== frontendOrigin || redirected) return 'source_route_scope';
    if (channel === 'technical') return method === 'GET' && !header &&
      (address === frontendOrigin + '/' || assets.has(url.pathname + url.search)) ? 'allowed' : 'source_route_scope';
    if (channel !== 'browser') return 'source_route_scope';
    if (method === 'POST' && address === frontendOrigin + performanceSession) {
      if (!(performance && mainFrame && !navigation && resourceType === 'fetch') || header ||
        !(postData === null || Buffer.isBuffer(postData) && postData.length === 0) ||
        !validBootstrapRequestHeaders(headers, sessionAttempts)) return 'source_bootstrap_scope';
      return sessionAttempts === 0 ? 'allowed' : 'source_bootstrap_limit';
    }
    if (method !== 'GET' || header) return 'method_or_override';
    if (navigation) return mainFrame && [frontendOrigin + performanceEntry, frontendOrigin + sourceExitEntry].includes(address)
      ? 'allowed' : 'document_scope';
    if (address === frontendOrigin + performanceCapabilities) {
      return performance && mainFrame && resourceType === 'fetch' ? 'allowed' : 'source_route_scope';
    }
    return assets.has(url.pathname + url.search) ? 'allowed' : 'source_route_scope';
  }
  if (method !== 'GET' || header) return 'method_or_override';
  const query = url.pathname + url.search;
  if (channel === 'technical') {
    return (url.origin === frontendOrigin && (query === '/' || assets.has(query) || delta && query === performanceCapabilities) ||
      url.origin === apiOrigin && (query === health || scope.operationIds.some(id => detail(id) === query))) ? 'allowed' : 'technical_scope';
  }
  if (channel !== 'browser') return 'unknown_channel';
  if (navigation) return mainFrame && url.origin === frontendOrigin &&
    (query === strategyEntry || delta && query === performanceEntry) ? 'allowed' : 'document_scope';
  if (url.origin === apiOrigin) return apiShell.has(query) ? 'allowed' : 'api_scope';
  if (delta && query === performanceCapabilities) return performance ? 'allowed' : 'undeclared_get';
  if (delta && performance) return assets.has(query) ? 'allowed' : 'undeclared_get';
  if (assets.has(query) || legacyReads.has(query) || scope.operationIds.some(id => detail(id) === query)) return 'allowed';
  if (url.pathname === batchPath) {
    return isSha(scope.activePlanHash) && query === batchPath + '?userId=default&planHash=' + scope.activePlanHash + '&limit=50'
      ? 'allowed' : 'unbound_active_plan';
  }
  return 'undeclared_get';
}

function validBootstrapRequestHeaders(headers, attempts) {
  if (!headers || headers.origin !== frontendOrigin || headers.accept !== 'application/json') return false;
  const standard = new Set(['origin', 'accept', 'accept-encoding', 'accept-language', 'cache-control', 'connection',
    'content-length', 'host', 'pragma', 'priority', 'referer', 'user-agent']);
  return Object.entries(headers).every(([name, value]) => {
    if (name === 'content-length') return value === '0';
    if (name === 'host') return value === new URL(frontendOrigin).host;
    if (name === 'referer') return value === frontendOrigin + performanceEntry;
    // Accept only the duplicate's header shape; the caller still blocks that retry.
    if (name === 'cookie') return attempts > 0;
    return standard.has(name) || /^sec-(?:ch-ua(?:-[a-z-]+)?|fetch-(?:dest|mode|site|user))$/.test(name);
  });
}

export function validateBootstrapResponseHeaders(status, headers) {
  requireThat(Array.isArray(headers) && headers.every(row => typeof row?.name === 'string' && typeof row.value === 'string'),
    'SOURCE_BOOTSTRAP_HEADERS');
  const values = name => headers.filter(row => row.name.toLowerCase() === name).map(row => row.value);
  const cookies = values('set-cookie');
  validateBootstrapContentLength(headers);
  if (status !== 200) {
    requireThat(cookies.length === 0, 'SOURCE_BOOTSTRAP_COOKIE');
    return;
  }
  // Verify only the server's contract. The token is never returned from this function.
  const parts = cookies[0]?.split(';').map(part => part.trim());
  const attributes = parts?.slice(1).map(part => part.toLowerCase()).sort().join(';');
  requireThat(cookies.length === 1 && /^fams_readonly=[A-Za-z0-9_-]{43}$/.test(parts?.[0] ?? '') &&
    attributes === 'httponly;max-age=28800;path=/api/v1/;samesite=strict', 'SOURCE_BOOTSTRAP_COOKIE');
  requireThat(values('cache-control').some(value => value.toLowerCase().split(',').some(directive => directive.trim() === 'no-store')) &&
    values('content-type').some(value => /^application\/json(?:;|$)/i.test(value)), 'SOURCE_BOOTSTRAP_HEADERS');
}

function validateBootstrapContentLength(headers) {
  const lengths = headers.filter(row => row.name.toLowerCase() === 'content-length').map(row => row.value);
  requireThat(lengths.length <= 1 && lengths.every(length => /^\d{1,4}$/.test(length) && Number(length) <= bootstrapBodyLimit),
    'SOURCE_BOOTSTRAP_SIZE');
}

function bootstrapCookieObservation(headers) {
  const cookies = headers.filter(row => row.name.toLowerCase() === 'set-cookie');
  const parts = cookies.length === 1 && cookies[0].value.split(';').map(part => part.trim());
  const token = parts && /^fams_readonly=([A-Za-z0-9_-]+)$/.exec(parts[0]);
  return { count: cookies.length, expectedName: Boolean(parts && parts[0].startsWith('fams_readonly=')),
    tokenLength: token ? token[1].length : null, attributes: parts ?
      ['path', 'httponly', 'samesite', 'max-age', 'domain', 'secure'].filter(name =>
        parts.slice(1).some(part => part.toLowerCase().split('=', 1)[0] === name)) : [] };
}

export function inspectBootstrap(status, bytes, startedAt, now = Date.now()) {
  requireThat(Number.isInteger(status) && bytes.length <= bootstrapBodyLimit, 'SOURCE_BOOTSTRAP_SIZE');
  if (status !== 200) {
    requireThat(status >= 400 && status <= 599, 'SOURCE_BOOTSTRAP_HTTP');
    return { httpStatus: status, status: 'blocked' };
  }
  const body = parseJson(bytes, 'SOURCE_BOOTSTRAP_SCHEMA');
  requireThat(keys(body, 'boundary,expiresAt,generation,scopes') && Array.isArray(body.scopes) &&
    body.scopes.length === 1 && body.scopes[0] === localReadScope &&
    same(body.boundary, readOnlyBoundary) && Number.isSafeInteger(body.generation) && body.generation > 0,
  'SOURCE_BOOTSTRAP_SCOPE');
  const expires = typeof body.expiresAt === 'string' && Date.parse(body.expiresAt);
  requireThat(Number.isFinite(startedAt) && Number.isFinite(expires) && expires >= startedAt + bootstrapAgeSeconds * 1000 - 1000 &&
    expires <= now + bootstrapAgeSeconds * 1000 + 1000, 'SOURCE_BOOTSTRAP_LIFETIME');
  return { httpStatus: status, status: 'passed', generation: body.generation, scope: localReadScope,
    absoluteLifetimeSeconds: bootstrapAgeSeconds };
}

export function selectHistory(payload, scope) {
  const rows = Array.isArray(payload) ? payload : payload?.runs;
  requireThat(Array.isArray(rows) && rows.length <= 10, 'INCOMPATIBLE_ALIPAY_LIST');
  const available = [], missing = [];
  for (const id of scope.operationIds) {
    const matches = rows.filter(row => (row?.operationId || row?.id) === id);
    requireThat(matches.length <= 1, 'DUPLICATE_ALIPAY_OPERATION');
    const row = matches[0];
    if (!row || !['partial', 'completed'].includes(row.status)) { missing.push(id); continue; }
    requireThat(row.userId === undefined || row.userId === 'default', 'ALIPAY_USER_IDENTITY');
    // The page abbreviates the table label to 12 characters. An ambiguous row is not a click target.
    requireThat(rows.filter(row => String(row?.operationId || row?.id || '').slice(0, 12) === id.slice(0, 12)).length === 1,
      'ALIPAY_TABLE_ID_AMBIGUOUS', true);
    available.push({ id, status: row.status });
  }
  return { available, missing };
}

const deltaMetricTitles = [
  '当前持仓研究年化', '当前持仓研究最大回撤', '目标策略研究年化', '目标策略研究最大回撤',
];
export function comparisonMetricValues(study) {
  const strategies = study.strategies;
  const current = strategies.find(row => row.strategyId === 'current_alipay_buy_hold');
  const target = strategies.find(row => row.group === 'target') ?? strategies[0];
  return [current, target].flatMap(row => [
    row?.metrics?.annualizedReturnPercent,
    row?.metrics?.maxDrawdownPercent ?? row?.metrics?.monthlyMaxDrawdownPercent,
  ]).map(value => Number.isFinite(value) ? value : null);
}

export function assertComparisonMetric(value, renderedValue, renderedSuffix) {
  // The pinned Ant Number renderer truncates decimal digits, rather than rounding.
  const text = String(value);
  const cells = text.match(/^(-?)(\d*)(\.(\d+))?$/);
  const expected = cells ? cells[1] + (cells[2] || '0').replace(/\B(?=(\d{3})+(?!\d))/g, ',') +
    '.' + (cells[4] || '').padEnd(2, '0').slice(0, 2) : text;
  requireThat(value === null ? renderedValue === '未提供' && !renderedSuffix :
    Number.isFinite(value) && renderedValue === expected &&
    renderedSuffix === '%', 'SERVED_COMPARISON_METRIC_MISMATCH');
  return value === null ? 'missing' : value === 0 ? 'zero' : 'present';
}

export function inspectHistory(status, bytes, selected, delta = false) {
  requireThat(![401, 403, 404].includes(status), 'ALIPAY_DETAIL_UNAVAILABLE', true);
  requireThat(status === 200 && bytes.length <= jsonLimit, 'ALIPAY_DETAIL_HTTP');
  const item = parseJson(bytes, 'INCOMPATIBLE_ALIPAY_DETAIL');
  requireThat(item.schemaVersion === 'portfolio.alipay_comparison.saved_run_detail.v1' &&
    item.operationId === selected.id && item.status === selected.status &&
    (item.study?.userId === undefined || item.study.userId === 'default'), 'ALIPAY_DETAIL_IDENTITY');
  const dates = item.study?.period;
  requireThat(typeof dates?.startDate === 'string' && typeof dates?.endDate === 'string' &&
    Array.isArray(item.study.strategies) && item.study.strategies.length > 0 &&
    item.study.strategies.every(row => typeof row?.strategyId === 'string' && row.strategyId.trim()),
  'ALIPAY_STORED_STUDY_MISSING', true);
  const day = item.summary?.period?.endDate || dates.endDate;
  requireThat(/^\d{4}-\d{2}-\d{2}$/.test(day), 'ALIPAY_DATE_UNAVAILABLE', true);
  requireThat(item.status !== 'partial' || item.tradeAdvice === null, 'ALIPAY_PARTIAL_ADVICE_CONFLICT');
  return { id: selected.id, status: selected.status, day, sha256: sha(bytes),
    ...(delta && { metrics: comparisonMetricValues(item.study) }) };
}

export function inspectPerformanceCapabilities(status, bytes, sourceFollowup = false) {
  if ([401, 403, 404].includes(status)) return { httpStatus: status, state: 'unavailable' };
  requireThat(status === 200 && bytes.length <= 64 * 1024, 'PERFORMANCE_CAPABILITIES_HTTP');
  const item = parseJson(bytes, 'PERFORMANCE_CAPABILITIES_SCHEMA');
  requireThat(item?.schemaVersion === 'fams.mainline.actual-performance.schema.v1' && typeof item.supported === 'boolean' &&
    (item.reason === null || typeof item.reason === 'string') && Array.isArray(item.missing) &&
    item.missing.length <= 64 && item.missing.every(label => typeof label === 'string'), 'PERFORMANCE_CAPABILITIES_SCHEMA');
  if (sourceFollowup) requireThat(keys(item,
    'boundary,contractVersion,generatedAt,methodVersion,missing,reason,requiredScope,schemaVersion,stageId,status,supported') &&
    item.requiredScope === 'actual-performance:read' && same(item.boundary, readOnlyBoundary) &&
    (item.supported ? item.status === 'supported' && item.missing.length === 0 :
      ['source_unavailable', 'no_grant'].includes(item.status) && item.missing.length > 0),
  'SOURCE_CAPABILITIES_SCOPE');
  return { httpStatus: status, state: item.supported ? 'supported' : 'missing_source',
    sha256: sha(bytes), reason: item.reason, missing: item.missing,
    ...(sourceFollowup && { capabilityStatus: item.status, missingCount: item.missing.length }) };
}

export function isPerformanceSessionAttempt({ method, address, header, redirected, resourceType }) {
  return method === 'POST' && address === frontendOrigin + performanceSession &&
    !header && !redirected && resourceType === 'fetch';
}

export function responseStageDecision(status) {
  if (!Number.isInteger(status)) return 'unavailable';
  return status >= 300 && status < 400 ? 'redirect' : 'continue_original';
}

export function followupOutput(filename, requestSha, request) {
  requireThat(filename === viewportFollowup.observation + '/frontend-result-live-request.json' &&
    requestSha === viewportFollowup.requestSha && request.observation === viewportFollowup.observation &&
    request.installation.resultSha256 === viewportFollowup.installationSha, 'VIEWPORT_FOLLOWUP_REFUSED');
  return viewportFollowup.observation + '/' + viewportFollowup.folder;
}
function verifiedFollowupOutput(filename, requestSha, request, read) {
  const out = followupOutput(filename, requestSha, request);
  const result = pinned(read(request.observation + '/frontend-result-live.json', 128 * 1024),
    viewportFollowup.failureSha, 'VIEWPORT_FAILURE_RECEIPT_DRIFT');
  const scope = pinned(read(request.observation + '/frontend-result-live-scope.json', 512 * 1024),
    viewportFollowup.scopeSha, 'VIEWPORT_FAILURE_SCOPE_DRIFT');
  requireThat(result.requestSha256 === requestSha && result.primary === 'VIEWPORT_RESULT_OBSCURED' &&
    result.status === 'failed' && !result.browserCleanupVerified &&
    scope.primaryCode === 'NEW_RELATED_HOST_DUMP_UNATTRIBUTED' &&
    scope.cleanupVerified === true && scope.scopeCleanup?.groupAbsent === true, 'VIEWPORT_FAILURE_NOT_BOUND');
  return out;
}

function cleanScope(scope) {
  return scope?.cleanupVerified === true && scope.scopeCleanup?.cleanupVerified === true &&
    scope.scopeCleanup.groupAbsent === true && scope.scopeCleanup.finalState === 'inactive' &&
    scope.scopeCleanup.residueSuspected === false && scope.transportUnsettled === false &&
    scope.transportDetached === false && scope.gateReleased === true && scope.finalObserved === true &&
    scope.primary === null && scope.monitorError === null && same(scope.profile, verificationProfile);
}

export function describeScopeLog(scope) {
  const retained = Array.isArray(scope?.observations) ? scope.observations.length : 0;
  const omitted = scope?.observationsDropped;
  const valid = retained > 0 && Number.isSafeInteger(omitted) && omitted >= 0 &&
    Number.isSafeInteger(retained + omitted) && typeof scope.observationsTruncated === 'boolean' &&
    scope.observationsTruncated === (omitted > 0);
  return { valid, retained, omitted: valid ? omitted : null, observed: valid ? retained + omitted : null,
    truncated: valid ? scope.observationsTruncated : null, finalObserved: scope?.finalObserved === true,
    gateReleased: scope?.gateReleased === true, monitorPassed: scope?.monitorError === null };
}

function passedSteps(rows, steps, acquisition) {
  return rows?.length === steps.length && steps.every(step => rows.some(row =>
    row.step === step && row.status === 'passed' && (acquisition === undefined || row.acquisition === acquisition)));
}

function closedViewport(evidence) {
  return ['fence_and_drain_intercepts', 'close_owned_page_with_guards_active', 'close_owned_context']
    .every((step, index) => evidence?.steps?.[index]?.step === step && evidence.steps[index].status === 'passed') &&
    evidence.steps.length === 3;
}

function normalBrowserExit(process) {
  return Number.isSafeInteger(process?.pid) && process.pid > 1 &&
    process.exit?.code === 0 && process.exit.signal === null && process.persistenceErrors?.length === 0;
}

function recoveryCleanupPassed(scope, report) {
  return cleanScope(scope) && report.viewportCleanup?.length === widths.length &&
    report.browserProcesses?.length === widths.length &&
    widths.every(width => report.viewportCleanup.some(row => row.width === width && closedViewport(row)) &&
      report.browserProcesses.some(row => row.width === width && normalBrowserExit(row.process)));
}

export function verifyRecoveryPredecessor(result, scope) {
  const observed = result?.browserProcesses?.[0];
  const geometry = result?.viewportGeometry?.[0];
  requireThat(result?.schemaVersion === 'fams.frontend-result-live.v1' && same(result.candidate, candidate) &&
    result.requestSha256 === viewportFollowup.requestSha && result.originalFailureSha256 === viewportFollowup.failureSha &&
    result.real === true && result.synthetic === false && result.diagnosticOnly === true &&
    result.status === 'failed' && result.primary === 'VIEWPORT_RESULT_OBSCURED' &&
    ['static', 'api', 'history', 'cleanup'].every(step => result.steps?.[step]?.status === 'passed') &&
    result.browserCleanupVerified === true && result.browserProcesses?.length === 1 &&
    observed.width === 1440 && observed.process?.pid === 539725 && normalBrowserExit(observed.process) &&
    passedSteps(result.browserCleanup, ['capture-process-1440', 'capture-connection-1440', 'capture-context-1440'], 'opened') &&
    result.viewportCleanup?.length === 1 && result.viewportCleanup[0].width === 1440 && closedViewport(result.viewportCleanup[0]) &&
    geometry?.width === 1440 && geometry.targets?.source?.exposed === true &&
    geometry.targets?.operation?.exposed === true && geometry.targets?.date?.exposed === false &&
    result.failureImages?.length === 1 && same(result.failureImages[0], diagnosticImage), 'FULL_RECOVERY_DIAGNOSTIC_NOT_BOUND');
  requireThat(scope?.schemaVersion === 'fams.owned-verification-scope.v1' && cleanScope(scope) &&
    scope.launched === true && scope.status === 'failed' && scope.primaryCode === 'VERIFICATION_COMMAND_FAILED' &&
    scope.transportResult?.code === 1 && scope.transportResult.signal === null &&
    scope.supervisedCommandResult?.code === 1 && scope.supervisedCommandResult.signal === null &&
    scope.supervisedCommandResult.error === null && scope.observationsTruncated === false && scope.observations?.length > 0 &&
    scope.observations.every(row => row.failure === null &&
      ['pidsMax', 'oom', 'oomKill', 'memoryMaxEvents', 'memoryHighEvents'].every(key => row[key] === 0) &&
      Array.isArray(row.relatedDumps) && Array.isArray(scope.hostDumpBaseline) &&
      row.relatedDumps.length === scope.hostDumpBaseline.length &&
      row.relatedDumps.every(item => scope.hostDumpBaseline.some(old => same(item, old)))),
  'FULL_RECOVERY_DIAGNOSTIC_SCOPE_NOT_CLEAN');
}

export function verifyDeltaMetricPredecessor(request, requestSha, resultBytes, scopeBytes, pins = deltaMetricContinuation) {
  const result = pinned(resultBytes, pins.resultSha256, 'DELTA_METRIC_PREDECESSOR_DRIFT');
  const scope = pinned(scopeBytes, pins.scopeSha256, 'DELTA_METRIC_SCOPE_DRIFT');
  requireThat(result.requestSha256 === requestSha && same(result.candidate, deltaCandidate) &&
    same(result.installation, request.installation) && result.mode === deltaMode && result.status === 'failed' &&
    result.primary === 'SERVED_COMPARISON_METRIC_MISMATCH' && result.browserCleanupVerified === true &&
    scope.cleanupVerified === true && scope.monitorError === null && scope.primaryCode === 'VERIFICATION_COMMAND_FAILED' &&
    Array.isArray(scope.observations) && scope.observations.length > 0 && scope.observations.every(row =>
      ['pidsMax', 'oom', 'oomKill', 'memoryMaxEvents', 'memoryHighEvents'].every(key => row[key] === 0) &&
      Array.isArray(row.relatedDumps) && row.relatedDumps.length === scope.hostDumpBaseline?.length &&
      row.relatedDumps.every(dump => scope.hostDumpBaseline.some(old => same(dump, old)))),
  'DELTA_METRIC_PREDECESSOR_NOT_CLEAN');
}

export function verifySourcePredecessor(request, requestSha, resultBytes, scopeBytes, pins = sourceContinuation) {
  requireThat(requestSha === twoPageDeltaRequest.sourceRequestSha, 'SOURCE_FOLLOWUP_REQUEST_REFUSED');
  const result = pinned(resultBytes, pins.resultSha256, 'SOURCE_PREDECESSOR_RESULT_DRIFT');
  const scope = pinned(scopeBytes, pins.scopeSha256, 'SOURCE_PREDECESSOR_SCOPE_DRIFT');
  requireThat(result.schemaVersion === 'fams.frontend-result-live.v1' && result.requestSha256 === requestSha &&
    same(result.candidate, deltaCandidate) && same(result.installation, request.installation) &&
    result.mode === deltaMode && same(result.continuation, deltaMetricContinuation) &&
    result.real === true && result.synthetic === false && result.status === 'blocked' &&
    ['static', 'api', 'history', 'metrics', 'performance', 'images', 'cleanup'].every(key => result.steps?.[key]?.status === 'passed') &&
    ['source', 'account'].every(key => result.steps?.[key]?.status === 'blocked') &&
    result.anonymousCapabilities?.httpStatus === 401 && result.anonymousCapabilities.state === 'unavailable' &&
    result.browserCleanupVerified === true && recoveryCleanupPassed(scope, result) &&
    widths.every(width => result.images?.some(row => row.width === width && usableImage(row)) &&
      result.metricImages?.some(row => row.width === width && usableDeltaImage(row, metricImageName)) &&
      result.performanceViews?.some(row => row.width === width && usableDeltaImage(row, performanceImageName) &&
        row.detached === true && row.visits?.length === 2 && row.visits.every(visit =>
          visit.state === 'session_required' && visit.sessionDenied === 1 && visit.capabilityRequests === 0))),
  'SOURCE_PREDECESSOR_NOT_BOUND');
  requireThat(scope.schemaVersion === 'fams.owned-verification-scope.v1' && scope.status === 'passed' &&
    scope.primaryCode === null && scope.transportResult?.code === 0 && scope.transportResult.signal === null &&
    scope.supervisedCommandResult?.code === 0 && scope.supervisedCommandResult.signal === null &&
    scope.supervisedCommandResult.error === null && describeScopeLog(scope).valid &&
    scope.observations?.length > 0 && Array.isArray(scope.hostDumpBaseline) &&
    scope.observations.every(row => row.failure === null &&
      ['pidsMax', 'oom', 'oomKill', 'memoryMaxEvents', 'memoryHighEvents'].every(key => row[key] === 0) &&
      Array.isArray(row.relatedDumps) && row.relatedDumps.length === scope.hostDumpBaseline.length &&
      row.relatedDumps.every(dump => scope.hostDumpBaseline.some(old => same(dump, old)))),
  'SOURCE_PREDECESSOR_RESOURCES_NOT_CLEAN');
}

export function verifySourceCookieFailure(request, requestSha, resultBytes, scopeBytes, pins = sourceCookieRecovery) {
  requireThat(requestSha === twoPageDeltaRequest.sourceRequestSha, 'SOURCE_FOLLOWUP_REQUEST_REFUSED');
  const result = pinned(resultBytes, pins.resultSha256, 'SOURCE_COOKIE_FAILURE_RESULT_DRIFT');
  const scope = pinned(scopeBytes, pins.scopeSha256, 'SOURCE_COOKIE_FAILURE_SCOPE_DRIFT');
  const browser = result.browserProcesses?.[0];
  const view = result.performanceViews?.[0];
  requireThat(result.schemaVersion === 'fams.frontend-result-live.v1' && result.requestSha256 === requestSha &&
    same(result.candidate, deltaCandidate) && same(result.installation, request.installation) &&
    result.mode === deltaMode && same(result.sourceContinuation, sourceContinuation) &&
    result.real === true && result.synthetic === false && result.status === 'failed' &&
    result.primary === 'SOURCE_BOOTSTRAP_COOKIE' && result.steps?.static?.status === 'passed' &&
    result.steps.cleanup?.status === 'passed' && result.steps.account?.status === 'blocked' &&
    result.browserCleanupVerified === true && result.browserProcesses?.length === 1 &&
    browser?.width === 1440 && normalBrowserExit(browser.process) &&
    result.viewportCleanup?.length === 1 && result.viewportCleanup[0].width === 1440 && closedViewport(result.viewportCleanup[0]) &&
    passedSteps(result.browserCleanup, ['capture-process-1440', 'capture-connection-1440', 'capture-context-1440'], 'opened') &&
    result.performanceViews?.length === 1 && view.width === 1440 && view.session?.requests === 1 &&
    view.detached === false && view.visits?.length === 0 && result.denials?.length === 0,
  'SOURCE_COOKIE_FAILURE_NOT_BOUND');
  requireThat(scope.schemaVersion === 'fams.owned-verification-scope.v1' && scope.status === 'failed' &&
    scope.primaryCode === 'VERIFICATION_COMMAND_FAILED' && cleanScope(scope) && describeScopeLog(scope).valid &&
    scope.transportResult?.code === 1 && scope.transportResult.signal === null &&
    scope.supervisedCommandResult?.code === 1 && scope.supervisedCommandResult.signal === null &&
    scope.supervisedCommandResult.error === null && Array.isArray(scope.hostDumpBaseline) &&
    scope.observations.every(row => row.failure === null &&
      ['pidsMax', 'oom', 'oomKill', 'memoryMaxEvents', 'memoryHighEvents'].every(key => row[key] === 0) &&
      Array.isArray(row.relatedDumps) && row.relatedDumps.length === scope.hostDumpBaseline.length &&
      row.relatedDumps.every(dump => scope.hostDumpBaseline.some(old => same(dump, old)))),
  'SOURCE_COOKIE_FAILURE_RESOURCES_NOT_CLEAN');
}

export function liveOutput(entry, filename, requestSha, request, read = physicalRead) {
  if (entry === '--owned-child') return request.observation;
  if (isDeltaEntry(entry)) {
    assertDeltaRequestPath(filename);
    requireThat(isDelta(request) && filename === request.observation + '/' + deltaRequestFile, 'DELTA_REQUEST_PATH_SCOPE');
    if (entry === sourceFollowupEntry) {
      requireThat(requestSha === twoPageDeltaRequest.sourceRequestSha, 'SOURCE_FOLLOWUP_REQUEST_REFUSED');
      const previous = request.observation + '/' + deltaMetricContinuation.folder;
      verifySourcePredecessor(request, requestSha,
        read(previous + '/frontend-result-live.json', 128 * 1024),
        read(previous + '/frontend-result-live-scope.json', 512 * 1024));
      const failed = request.observation + '/' + sourceContinuation.folder;
      verifySourceCookieFailure(request, requestSha,
        read(failed + '/frontend-result-live.json', 128 * 1024),
        read(failed + '/frontend-result-live-scope.json', 512 * 1024));
      return request.observation + '/' + sourceCookieRecovery.folder;
    }
    if (entry === deltaFollowupEntry) {
      const previous = request.observation + '/' + deltaFolder;
      verifyDeltaMetricPredecessor(request, requestSha,
        read(previous + '/frontend-result-live.json', 128 * 1024),
        read(previous + '/frontend-result-live-scope.json', 512 * 1024));
      return request.observation + '/' + deltaMetricContinuation.folder;
    }
    return request.observation + '/' + deltaFolder;
  }
  requireThat(entry === '--owned-followup-viewport-close' || entry === '--owned-recover-full-results', 'FIXED_LIVE_REQUEST_ARGS');
  const followup = verifiedFollowupOutput(filename, requestSha, request, read);
  if (entry === '--owned-followup-viewport-close') return followup;
  const diagnosticResult = pinned(read(followup + '/frontend-result-live.json', 128 * 1024),
    fullRecovery.diagnosticResultSha256, 'FULL_RECOVERY_DIAGNOSTIC_RESULT_DRIFT');
  const diagnosticScope = pinned(read(followup + '/frontend-result-live-scope.json', 512 * 1024),
    fullRecovery.diagnosticScopeSha256, 'FULL_RECOVERY_DIAGNOSTIC_SCOPE_DRIFT');
  verifyRecoveryPredecessor(diagnosticResult, diagnosticScope);
  requireThat(sha(read(followup + '/' + diagnosticImage.file, 8 * 1024 * 1024)) === diagnosticImage.sha256,
    'FULL_RECOVERY_DIAGNOSTIC_IMAGE_DRIFT');
  return request.observation + '/' + fullRecovery.folder;
}

export function assertLiveOutputAvailable(entry, out, exists = file => fs.lstatSync(file, { throwIfNoEntry: false })) {
  if (entry === '--owned-child') {
    for (const name of artifacts) requireThat(!exists(out + '/' + name), 'LIVE_OUTPUT_EXISTS');
  } else {
    requireThat(!exists(out), 'LIVE_OUTPUT_EXISTS');
  }
}

function closeErrorSummary(error) {
  const line = String(error?.message ?? error ?? '').split(/\r?\n/, 1)[0].slice(0, 320);
  return line.replace(/fams_readonly\s*=\s*[A-Za-z0-9_-]+/gi, '[session-cookie]')
    .replace(/https?:\/\/\S+/g, '[url]').replace(/[^\x20-\x7e]/g, '?');
}

// Pauses are owned outside the journey abort gate: Chromium still requires a reply.
export function createResponseClosures(send, isCancelled) {
  const pauses = new Map();
  let frozen = false;
  function settle(id, denying) {
    const row = pauses.get(id);
    requireThat(row, 'CDP_PAUSE_NOT_OWNED');
    if (row.action) return row.action;
    const rejectResponse = denying || frozen;
    row.action = Promise.resolve().then(async () => {
      let disposition = rejectResponse ? 'blocked' : 'original_response_resumed';
      try {
        if (rejectResponse || frozen) {
          await send('Fetch.failRequest', { requestId: id, errorReason: 'BlockedByClient' });
          disposition = 'blocked';
        } else {
          await send('Fetch.continueResponse', { requestId: id });
        }
      } catch (error) {
        if (!isCancelled(row.networkId) ||
          !/(Invalid InterceptionId|Invalid interception id|Request with id .* not found)/i.test(closeErrorSummary(error))) throw error;
        disposition = 'original_request_already_retired';
      }
      pauses.delete(id);
      return disposition;
    }).finally(() => { row.action = null; });
    return row.action;
  }
  return {
    register(id, networkId) {
      requireThat(typeof id === 'string' && id && !pauses.has(id), 'CDP_PAUSE_IDENTITY');
      pauses.set(id, { networkId, action: null });
    },
    settle,
    freeze() { frozen = true; },
    async drain() {
      frozen = true;
      let primary;
      for (const id of pauses.keys()) {
        try { await settle(id, true); } catch (error) { primary ??= error; }
      }
      if (primary) throw primary;
    },
    get pending() { return pauses.size; },
  };
}

export async function closeViewportContext({ context, page, drain, evidence }) {
  let primary;
  async function step(name, action, ms) {
    const start = performance.now();
    try {
      await within(action, ms, name);
      evidence.push({ step: name, status: 'passed', elapsedMs: Math.round(performance.now() - start) });
    } catch (error) {
      primary ??= error;
      evidence.push({ step: name, status: 'failed', elapsedMs: Math.round(performance.now() - start),
        closeKind: error.name === 'TimeoutError' ? 'timeout' : 'action_error', closeError: closeErrorSummary(error) });
    }
  }
  if (drain) await step('fence_and_drain_intercepts', drain, 1500);
  if (page && !page.isClosed()) await step('close_owned_page_with_guards_active', () => page.close({ runBeforeUnload: false }), 1800);
  await step('close_owned_context', () => context.close(), 2500);
  if (primary) throw primary;
}

export function measureViewportTarget(el) {
  function describe(node) {
    return { tag: node.tagName, target: [
      'global-workflow-map', 'portfolio-suggestion-result', 'portfolio-result-source', 'portfolio-result-operation',
    ].includes(node.getAttribute('data-testid')) ? node.getAttribute('data-testid') : null,
    position: getComputedStyle(node).position };
  }
  const rounded = n => Math.round(n * 10) / 10;
  const bounds = el.getBoundingClientRect();
  const x = bounds.left + bounds.width / 2, y = bounds.top + bounds.height / 2;
  const hit = document.elementFromPoint(x, y);
  const hitAncestors = [];
  for (let node = hit; node && hitAncestors.length < 7; node = node.parentElement) hitAncestors.push(describe(node));
  const containers = [];
  for (let node = el.parentElement; node && containers.length < 7; node = node.parentElement) {
    const style = getComputedStyle(node);
    if (!/(auto|scroll|hidden|clip)/.test(style.overflowX + ' ' + style.overflowY)) continue;
    const box = node.getBoundingClientRect();
    containers.push({ ...describe(node), top: rounded(box.top), bottom: rounded(box.bottom),
      overflowX: style.overflowX, overflowY: style.overflowY, scrollTop: rounded(node.scrollTop) });
  }
  const dock = document.querySelector('[data-testid="global-workflow-map"]')?.getBoundingClientRect();
  return {
    exposed: hit !== null && el.contains(hit),
    rect: { left: rounded(bounds.left), top: rounded(bounds.top), right: rounded(bounds.right), bottom: rounded(bounds.bottom),
      width: rounded(bounds.width), height: rounded(bounds.height) },
    center: { x: rounded(x), y: rounded(y) },
    viewport: { width: innerWidth, height: innerHeight, scrollX: rounded(scrollX), scrollY: rounded(scrollY) },
    dock: dock ? { top: rounded(dock.top), bottom: rounded(dock.bottom) } : null,
    hitAncestors, containers,
  };
}

const otherResultOverlays = '.ant-modal-wrap:visible, .ant-drawer-content:visible, .ant-popconfirm:visible, ' +
  '[role="dialog"]:visible, [role="alertdialog"]:visible, dialog[open]:visible';
const visibleNotices = '.ant-notification-notice:visible';
async function assertResultOverlays(page, allowedNotices = 0) {
  requireThat(await page.locator(visibleNotices).count() === allowedNotices &&
    await page.locator(otherResultOverlays).count() === 0, 'UNEXPECTED_RESULT_OVERLAY');
}

export async function closeBrokerReminder(page, evidence) {
  const notices = page.locator(visibleNotices);
  const title = page.locator('.ant-notification-notice-message')
    .and(page.getByText('券商波动交易复盘提醒', { exact: true }));
  const reminder = notices.filter({ has: title });
  const matches = await reminder.count();
  evidence.appeared = matches > 0;
  requireThat(matches <= 1, 'UNEXPECTED_RESULT_OVERLAY');
  await assertResultOverlays(page, matches);
  if (!matches) return;

  const close = reminder.locator('a.ant-notification-notice-close[aria-label="Close"]:visible');
  requireThat(await close.count() === 1 && await close.isEnabled({ timeout: 1000 }), 'BROKER_REMINDER_CLOSE_UNAVAILABLE');
  try {
    await close.click({ timeout: 2000 });
    await reminder.waitFor({ state: 'hidden', timeout: 2000 });
  } catch {
    throw fault('BROKER_REMINDER_NOT_CLOSED');
  }
  evidence.closed = true;
  await assertResultOverlays(page);
}

export function observeBrowserProcess(child, publish) {
  const evidence = { pid: child.pid ?? null, launchedAt: new Date().toISOString(), exit: null,
    stderr: { attachedAfterLaunch: Boolean(child.stderr), bytes: 0, discarded: 0, technical: [] }, persistenceErrors: [] };
  let fragment = '';
  const write = (stage, record) => {
    try { publish(stage, record); }
    catch (error) { evidence.persistenceErrors.push({ stage, code: safeCode(error) }); }
  };
  const recordLine = line => {
    const header = /^\[(\d+:\d+:\d{4}\/[\d.]+):(WARNING|ERROR|FATAL|INFO):([\w.-]+)\((\d+)\)\]/.exec(line);
    const crash = /^\s*(Received signal \d+|Signal \d+|Trace\/breakpoint trap|Segmentation fault|Aborted)(?:$|\s)/.exec(line);
    const frame = /^\s*(#\d{1,4}\s+0x[a-fA-F0-9]{4,16})(?:$|\s)/.exec(line);
    const retained = header?.[0] ?? crash?.[1] ?? frame?.[1];
    if (!retained) { evidence.stderr.discarded++; return; }
    if (evidence.stderr.technical.length === 24) {
      evidence.stderr.technical.shift();
      evidence.stderr.discarded++;
    }
    evidence.stderr.technical.push(retained);
  };
  const onData = chunk => {
    evidence.stderr.bytes += chunk.length;
    const lines = chunk.toString('utf8').split('\n');
    for (const line of lines.slice(0, -1)) {
      recordLine((fragment + line).slice(0, 320));
      fragment = '';
    }
    fragment = (fragment + lines.at(-1)).slice(0, 320);
  };
  const onExit = (code, signal) => {
    if (evidence.exit) return;
    evidence.exit = { at: new Date().toISOString(), code, signal };
    write('exit', { pid: evidence.pid, ...evidence.exit });
  };
  const onClose = () => {
    if (fragment) recordLine(fragment);
    child.stderr?.removeListener('data', onData);
    write('stderr', { pid: evidence.pid, ...evidence.stderr });
  };
  child.stderr?.on('data', onData);
  child.once('exit', onExit);
  child.once('close', onClose);
  write('launched', { pid: evidence.pid, at: evidence.launchedAt });
  if (child.exitCode !== null || child.signalCode !== null) onExit(child.exitCode, child.signalCode);
  return evidence;
}

const stepDefinitions = [
  ['static', '读取实际 086 index 与引用资产', '无缓存，响应字节与封存清单一致'],
  ['api', '检查 4000 健康与已保存历史接口', '读取 844 基线的兼容接口，代理与直连历史响应同字节'],
  ['history', '打开旧账户视图，键盘打开选定历史', '显示「正在查看历史运行」、编号及实际截止日期'],
  ['race', '先选择 A，再选择已获准的 B', 'A 的实际响应暂停，B 保持可见，A 不回写'],
  ['cancel', '暂停原请求时返回账户工作区', '读取取消，重进后无旧详情回写'],
  ['images', '检查 390 / 768 / 1440', '用页面控件折叠顶部后，历史来源、编号与日期无遮挡'],
  ['cleanup', '结束本次验证', '上下文与浏览器关闭，监督 scope 无残留'],
];
const deltaStepDefinitions = [
  ['static', '核验 088 原位安装与静态资产', '仅前端，index 与 8 个引用资产逐字节一致'],
  ['api', '检查原 API 与既存历史', '同源历史详情与原 4000 直连当次同字节'],
  ['history', '键盘打开既存组合历史', '三宽均显示历史来源、完整编号及实际截止日期'],
  ['metrics', '核对四个组合指标', '当次实际值按页面精度呈现，缺值显示「未提供」'],
  ['performance', '打开实仓绩效、离开再返回', '三宽均挂载、卸载并重新挂载，请求有界且页面无未处理错误'],
  ['source', '核对实仓来源状态', '实际能力返回与页面状态相符；会话缺口如实标明'],
  ['account', '真实账户绩效与曲线', '需另有真实会话、账户授权、币种、区间和事实来源'],
  ['images', '核对 390 / 768 / 1440', '三宽均取得组合来源、指标及实仓来源状态截图'],
  ['cleanup', '结束本次验证', '上下文与浏览器关闭，监督 scope 无残留'],
];
const sourceStepDefinitions = [
  ['static', '复核 088 原位安装与静态资产', '实际 index 与 8 个引用资产和 088 逐字节一致'],
  ['api', '原 API 和已存详情读回', '引用前次同一安装的三宽现场收据'],
  ['history', '既存组合历史的来源、编号与日期', '引用前次同一安装的三宽现场收据'],
  ['metrics', '组合四指标', '引用前次同一安装的三宽现场收据'],
  ['session', '建立既有本地只读会话', '每宽最多一次原同源空 POST，仅 research-history:read'],
  ['performance', '打开实仓、离开再返回', '三宽分别卸载并重新挂载，请求有界且页面无未处理错误'],
  ['source', '展示真实能力来源状态', '两次访问均用同一会话的真实能力响应，正确显示当前缺项'],
  ['account', '真实账户绩效与曲线', '须另有真实账户授权和事实来源'],
  ['images', '核对 390 / 768 / 1440', '本次三宽实仓状态截图，复用前次组合证据'],
  ['cleanup', '结束本次验证', '上下文与子浏览器关闭，监督 scope 无残留'],
];
const statusLabel = { passed: '通过', reused: '复用已验', failed: '失败', blocked: '缺件／待验证',
  cancelled: '已取消', timeout: '超时', not_run: '未执行' };
const reusedSourceSteps = ['api', 'history', 'metrics'];
const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, ch =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
function usableImage(row) {
  return widths.includes(row?.width) && row.file === imageName(row.width) && isSha(row.sha256) &&
    isId(row.operationId) && /^\d{4}-\d{2}-\d{2}$/.test(row.day) && typeof row.collapsed === 'boolean';
}
function recoveryJourneyPassed(report) {
  const responses = report.originalResponses ?? [];
  const race = responses.find(row => row.scenario === 'A_to_B');
  const leave = responses.find(row => row.scenario === 'leave_legacy');
  return same(report.recovery, fullRecovery) && report.reminders?.length === widths.length &&
    widths.every(width => report.reminders.filter(row => row.width === width && typeof row.appeared === 'boolean' &&
      row.closed === row.appeared && ['source', 'operation', 'date'].every(key => row.visible?.[key] === true)).length === 1) &&
    responses.length === 2 && isId(race?.heldOperationId) && isId(race.successorOperationId) &&
    race.heldOperationId !== race.successorOperationId && isSha(race.successorSha256) &&
    race.successorVisibleAfterRelease === true && leave?.heldOperationId === race.heldOperationId &&
    leave.reentryEmptyAfterRelease === true && report.images.every(row => row.operationId === race.heldOperationId) &&
    responses.every(row => row.originalStatus === 200 && isSha(row.originalHeadersSha256) && row.replacement === false &&
      (row.browserAbort?.cancelled === true || row.browserAbort?.errAborted === true) &&
      ['original_response_resumed', 'original_request_already_retired'].includes(row.state));
}
function deltaJourneyPassed(report) {
  return same(report.candidate, deltaCandidate) && same(report.reuse, deltaReuse) &&
    report.steps.account?.status === 'blocked' && report.originalResponses?.length === 0 &&
    report.denials?.length === 0 && widths.every(width =>
      report.metricImages?.filter(row => usableDeltaImage(row, metricImageName) && row.width === width &&
        row.metrics?.length === deltaMetricTitles.length && row.metrics.every((metric, index) =>
          metric.title === deltaMetricTitles[index] && ['missing', 'zero', 'present'].includes(metric.state)) &&
        isSha(row.responseSha256)).length === 1 &&
      report.performanceViews?.filter(row => usableDeltaImage(row, performanceImageName) && row.width === width &&
        row.detached === true && row.visits?.length === 2 && row.visits.every(visit =>
          ['missing_source', 'supported'].includes(visit.state) && visit.capabilityRequests === 1 &&
          visit.sessionDenied === 0 && isSha(visit.sha256))).length === 1 &&
      report.requestCounts?.filter(row => row.width === width && Number.isSafeInteger(row.cdpEvents) &&
        row.cdpEvents > 0 && row.cdpEvents <= 240).length === 1);
}
function sourceVisitPassed(visit, index) {
  return ['missing_source', 'supported'].includes(visit.state) && visit.httpStatus === 200 &&
    Number.isInteger(visit.capabilityRequests) && visit.capabilityRequests >= 1 && visit.capabilityRequests <= (index === 0 ? 2 : 1) &&
    visit.displayVerified === true && visit.sessionDenied === 0 && visit.httpStatuses?.length >= 1 &&
    visit.httpStatuses.length <= visit.capabilityRequests && visit.httpStatuses.every(status => status === 200) &&
    isSha(visit.sha256);
}
function sourceJourneyPassed(report) {
  return same(report.candidate, deltaCandidate) && same(report.installation, deltaInstallation) &&
    same(report.reuse, deltaReuse) && same(report.sourceContinuation, sourceContinuation) &&
    report.requestSha256 === twoPageDeltaRequest.sourceRequestSha && report.steps.account?.status === 'blocked' &&
    reusedSourceSteps.every(key => report.steps[key]?.status === 'reused') &&
    report.images?.length === 0 && report.metricImages?.length === 0 &&
    report.originalResponses?.length === 0 && report.denials?.length === 0 && widths.every(width =>
      report.performanceViews?.filter(row => row.width === width && usableDeltaImage(row, performanceImageName) &&
        row.detached === true && row.visits?.length === 2 && row.visits.every(sourceVisitPassed) &&
        row.session?.status === 'passed' && row.session.requests === 1 && row.session.httpStatus === 200 &&
        row.session.scope === localReadScope && row.session.absoluteLifetimeSeconds === bootstrapAgeSeconds &&
        Number.isSafeInteger(row.session.generation) && row.session.generation > 0).length === 1 &&
      report.requestCounts?.filter(row => row.width === width && Number.isSafeInteger(row.cdpEvents) &&
        row.cdpEvents > 0 && row.cdpEvents <= 240).length === 1);
}
export function reportStatus(report) {
  if (['failed', 'cancelled', 'timeout', 'blocked'].includes(report.status)) return report.status;
  const delta = report.mode === deltaMode;
  const sourceFollowup = delta && Boolean(report.sourceContinuation);
  const required = sourceFollowup ? sourceStepDefinitions.filter(([key]) => key !== 'account' && !reusedSourceSteps.includes(key)) :
    delta ? deltaStepDefinitions.filter(([key]) => key !== 'account') : stepDefinitions;
  if (report.status !== 'passed' || report.real !== true || report.synthetic !== false ||
    !required.every(([key]) => report.steps?.[key]?.status === 'passed') ||
    (!sourceFollowup && !widths.every(width => report.images?.filter(row => usableImage(row) && row.width === width).length === 1)) ||
    (report.recovery && !recoveryJourneyPassed(report)) || (delta &&
      !(sourceFollowup ? sourceJourneyPassed(report) : deltaJourneyPassed(report)))) {
    return 'blocked';
  }
  return 'passed';
}
function usableDeltaImage(row, name) {
  return widths.includes(row?.width) && row.file === name(row.width) && isSha(row.sha256);
}
function usableFailureImage(row) {
  return widths.includes(row?.width) && ['obscured', 'failed'].some(kind =>
    row.file === 'frontend-result-live-' + kind + '-' + row.width + '.png') && isSha(row.sha256);
}
export function renderLiveHtml(report) {
  const delta = report.mode === deltaMode;
  const sourceFollowup = delta && Boolean(report.sourceContinuation);
  const title = sourceFollowup ? '088 两页现场差量 · 只读会话接续' : delta ? '088 两页现场差量' : '086 上线后只读验收';
  const status = reportStatus(report);
  const table = (sourceFollowup ? sourceStepDefinitions : delta ? deltaStepDefinitions : stepDefinitions).map(([id, action, expected]) => {
    const row = report.steps?.[id];
    return '<tr><th>' + escapeHtml(action) + '</th><td>' + escapeHtml(expected) +
      '</td><td>' + escapeHtml(statusLabel[row?.status] ?? '未执行') + '</td><td><code>' +
      escapeHtml(row?.evidence ?? '') + '</code></td></tr>';
  }).join('');
  const images = widths.map(width => {
    const row = report.images?.find(item => usableImage(item) && item.width === width);
    return !row || report.synthetic ? '<p>' + width + ' px · 截图缺失或未验证</p>' :
      '<figure><a href="' + row.file + '"><img src="' + row.file + '" alt="' + width +
      ' px 真实历史结果截图" loading="lazy"></a><figcaption>' + width + ' px · 点击放大 · ' +
      (row.collapsed ? '使用页面控件折叠工作流后取景' : '取景时工作流已折叠') + ' · 历史运行 ' +
      escapeHtml(row.operationId) + ' · 截止 ' + escapeHtml(row.day) + ' · <code>' + row.sha256 +
      '</code></figcaption></figure>';
  }).join('');
  const missing = (report.gaps ?? []).map(gap => '<li>' + escapeHtml(gap) + '</li>').join('');
  const failureImages = (report.failureImages ?? []).filter(usableFailureImage).map(row =>
    '<p>失败时取景 · ' + row.width + ' px · <a href="' + row.file + '">打开诊断截图</a></p>').join('');
  const reminders = (report.reminders ?? []).map(row => '<li>' + escapeHtml(row.width) + ' px · 券商复盘提醒 ' +
    (row.appeared === true ? (row.closed ? '出现，已用页面控件关闭' : '出现，未确认关闭') :
      row.appeared === false ? '检查时未出现' : '未确认是否出现') +
    (row.visible ? ' · 来源 ' + (row.visible.source ? '可见' : '遮挡') +
      ' · 运行编号 ' + (row.visible.operation ? '可见' : '遮挡') +
      ' · 截止日期 ' + (row.visible.date ? '可见' : '遮挡') : '') + '</li>').join('');
  const deltaView = (rows, name, label) => widths.map(width => {
    const row = rows?.find(item => item.width === width && usableDeltaImage(item, name));
    return !row || report.synthetic ? '<p>' + width + ' px · ' + label + '截图缺失或未验证</p>' :
      '<figure><a href="' + row.file + '"><img src="' + row.file + '" alt="' + width + ' px ' + label +
      '" loading="lazy"></a><figcaption>' + width + ' px · ' + label + ' · <code>' + row.sha256 + '</code></figcaption></figure>';
  }).join('');
  const deltaEvidence = delta ? '<h2>各视口当次响应</h2><ul>' +
    (report.historyLists ?? []).map(row => '<li>' + escapeHtml(row.width) + ' px · 历史列表 <code>' +
      escapeHtml(row.sha256) + '</code> · 可打开 ' + escapeHtml(row.available.map(item => item.id + ' ' + item.status).join('；') || '无') +
      ' · 缺失 ' + escapeHtml(row.missing.join('；') || '无') + '</li>').join('') +
    (report.metricImages ?? []).map(row => '<li>' + escapeHtml(row.width) + ' px · 打开的详情 <code>' +
      escapeHtml(row.responseSha256) + '</code></li>').join('') +
    (report.performanceViews ?? []).map(row => '<li>' + escapeHtml(row.width) + ' px · 实仓两次来源状态 ' +
      escapeHtml(row.visits.map(visit => ({ session_required: '会话被本地拦截', unavailable: '能力不可读',
        session_rejected: '服务未建立只读会话', session_retry_suppressed: '重复会话已拦截', invalid_response: '能力响应校验未完成',
        missing_source: '来源缺件', supported: '能力已配置' })[visit.state]).join(' → ')) +
      (sourceFollowup ? ' · 会话 HTTP ' + escapeHtml(row.session?.httpStatus ?? '未观察') +
        (row.session?.cookieObservation ? ' · Set-Cookie 拦截视图／网络视图条数 ' +
          escapeHtml(row.session.cookieObservation.interception?.count ?? '未观察') + '／' +
          escapeHtml(row.session.cookieObservation.wire?.count ?? '未观察') : '') +
        ' · 能力 HTTP ' + escapeHtml(row.visits.map(visit => (visit.httpStatuses ?? []).join('/') || '未观察').join(' → ')) : '') +
      '</li>').join('') +
    '</ul>' : '';
  return '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">' +
    '<title>' + title + '</title><style>body{font:16px/1.6 system-ui;color:#172238;background:#f5f7fb;margin:0}' +
    'main{max-width:1040px;margin:auto;padding:24px}table,figure{background:white;border:1px solid #cad3e3}' +
    'table{border-collapse:collapse;width:100%}td,th{padding:8px;text-align:left;border-bottom:1px solid #cad3e3}' +
    'img{max-width:100%;height:auto}figure{margin:16px 0;padding:12px}code{overflow-wrap:anywhere}' +
    '.passed{color:#166534}.blocked,.not_run{color:#854d0e}.failed,.cancelled,.timeout{color:#991b1b}</style><main>' +
    '<h1>' + title + '</h1><p class="' + status + '"><strong>' + statusLabel[status] +
    '</strong> · ' + (report.synthetic ? '合成／模板控制' : report.real ? '实际服务观测' : '本次尚无实际观测') + '</p>' +
    (delta ? '<p>目标为原 FAMS 3000 页面与原 API 4000。现场差量仅涉及组合既存结果和实仓页面来源状态。</p>' :
      '<p>目标为原 FAMS 3000 页面与原 API 4000。后台 844 是既有基线，本轮核查其兼容调用；前端 086 依据本次静态响应判定。</p>') +
    (sourceFollowup ? '<p>本次路径为实仓绩效 → 策略运行入口 → 实仓绩效。组合历史和四指标复用前次三宽实证。</p>' :
      '<p>用户路径：投资组合策略 → 打开旧账户视图 → 最近建议运行 → 页面内查看。所有明细均为历史记录，实仓、源账户和币种需另按事实核对。</p>') +
    '<h2>逐步验收</h2><table><thead><tr><th>步骤</th><th>预期</th><th>结果</th><th>证据</th></tr></thead><tbody>' + table +
    '</tbody></table><h2>实际页面截图</h2>' + (sourceFollowup ? '' : images) + failureImages +
    (delta ? (sourceFollowup ? '' : deltaView(report.metricImages, metricImageName, '组合四指标')) +
      deltaView(report.performanceViews, performanceImageName, '实仓来源状态') + deltaEvidence : '') +
    (reminders ? '<h2>提醒交互</h2><ul>' + reminders + '</ul>' : '') + '<h2>复用与限制</h2>' +
    (delta ? '<p>复用 086 现场两条历史、A→B 与离页取消 <code>' + deltaReuse.history086 +
      '</code>；复用 13 项纯控与 089 整 App 合成控制 <code>' + deltaReuse.app089 +
      '</code>，覆盖缺值／真实零及实仓读回时序。原场景此次未重跑。</p>' +
      (sourceFollowup ? '<p>前次三宽组合和指标现场收据 <code>' + sourceContinuation.resultSha256 +
        '</code>，监督收据 <code>' + sourceContinuation.scopeSha256 +
        '</code>。前次工具拦截了合约允许的本地只读会话。本次走正常会话，仅读取无账户的能力状态。来源缺件可如实展示，真实账户、事实序列、曲线和交易仍未验。</p>' :
        '<p>真实账户、事实序列、曲线和交易未验。实仓路由依赖额外会话时，页面来源读回缺口标为 BLOCKED。独立匿名能力探针仅提供 HTTP 状态和能力类别。</p>') :
      '<p>复用原 844/077 现场收据 4eff4490 与 35 项离线及 087 合成回归。两条旧 portfolio.strategy_backtest 记录属另一族，源账户与币种未知。</p>' +
      '<p>运行提交交错仅有隔离合成证据。默认展开工作流的视觉体验、策略资格、账户接入、交易、平台整体 PRD 与最终人验在本次范围之外。</p>') +
    (sourceFollowup && report.cookieRecovery ? '<p>保留前次会话观察失败及监督清退收据 <code>' +
      sourceCookieRecovery.resultSha256 + '</code> 和 <code>' + sourceCookieRecovery.scopeSha256 + '</code>。</p>' : '') +
    '<ul>' + missing + '</ul><p>后继由 L0 核查实际状态、私有范围和关闭收据，再安排用户验收。</p>' +
    (report.supervisionLog ? '<h2>监督日志保留范围</h2><p>保留 ' + escapeHtml(report.supervisionLog.retained) +
      ' 条，省略 ' + escapeHtml(report.supervisionLog.omitted ?? '未核实') + ' 条中间记录；日志有界保留不等于停止监督。最终观测：' +
      (report.supervisionLog.finalObserved ? '已确认' : '未确认') + '。资源判定与浏览器清退另按原监督收据核验，不能据此声称全机无异常。</p>' : '') +
    '<p>输入请求 SHA <code>' + escapeHtml(report.requestSha256) + '</code> · 日期 ' + escapeHtml(report.at) + '</p></main></html>';
}

function assertDeltaRequestPath(filename) {
  requireThat(filename === deltaObservation + '/' + deltaRequestFile, 'DELTA_REQUEST_PATH_SCOPE');
}

function loadBoundInput(filename, expectedSha, entry) {
  const requestFile = requestFileFor(entry);
  if (isDeltaEntry(entry)) assertDeltaRequestPath(filename);
  else requireThat(filename === pendingTemplate || path.basename(filename) === requestFile &&
    isObservation(path.dirname(filename)) && path.join(path.dirname(filename), path.basename(filename)) === filename, 'LIVE_REQUEST_PATH_SCOPE');
  const request = parseLiveRequest(physicalRead(filename, 32 * 1024), expectedSha, entry);
  const { observation } = request;
  requireThat(filename === observation + '/' + requestFile &&
    fs.realpathSync(observation) === observation && fs.lstatSync(observation).isDirectory(), 'LIVE_PRIVATE_OUTPUT_SCOPE');
  const candidateRoot = windows + '/native-candidates/' + candidateFor(request).jobId;
  const assets = verifyInstallation(request, {
    resultBytes: physicalRead(observation + '/result.json', 128 * 1024),
    planBytes: physicalRead(observation + '/code-plan.json', 256 * 1024),
    manifestBytes: physicalRead(candidateRoot + '/native-candidate-manifest.json', 128 * 1024),
    ...(isDelta(request) && { bindingBytes: physicalRead(deltaBindingPath, 128 * 1024) }),
  });
  return { request, assets, candidateRoot, sourceFollowup: entry === sourceFollowupEntry };
}

export async function getActual(address, limit, { request, assets, sourceFollowup = false }, signal) {
  requireThat(requestDecision({ method: 'GET', address, scope: request.scope, assets, channel: 'technical',
    delta: isDelta(request), sourceFollowup }) === 'allowed',
    'UNDECLARED_TECHNICAL_REQUEST');
  const sequential = AbortSignal.any([signal, AbortSignal.timeout(7000)]);
  const reply = await fetch(address, {
    cache: 'no-store', redirect: 'manual', signal: sequential,
    headers: { 'Cache-Control': 'no-cache, no-store', 'Accept-Encoding': 'identity',
      ...(address.startsWith(apiOrigin + '/') ? { Origin: frontendOrigin } : {}) },
  });
  let failure;
  const budget = responseBudget({ limit, ms: 7000, signal: sequential, onFailure: error => { failure = error; } });
  const reader = reply.body?.getReader();
  const chunks = [];
  try {
    requireThat(budget.acceptLength(reply.headers.get('content-length') ?? undefined), 'LIVE_RESPONSE_LIMIT');
    if (reader) {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        budget.chunk(part.value.byteLength);
        requireThat(!failure, 'LIVE_RESPONSE_LIMIT');
        chunks.push(Buffer.from(part.value));
      }
    }
    budget.end();
    const count = await budget.finished;
    requireThat(!failure && !(reply.status >= 300 && reply.status < 400), 'LIVE_REDIRECT_OR_RESPONSE_ERROR');
    return { status: reply.status, bytes: Buffer.concat(chunks, count), headers: reply.headers };
  } finally {
    budget.fail(fault('RESPONSE_RETIRED'), false);
    await reader?.cancel().catch(() => {});
  }
}
async function readStaticIndex(input, signal, allAssets = false) {
  const pin = input.assets.get('/index.html');
  const index = await getActual(frontendOrigin + '/', pin.bytes + 1, input, signal);
  requireThat(index.status === 200 && index.bytes.length === pin.bytes && sha(index.bytes) === candidateFor(input.request).indexSha256,
    isDelta(input.request) ? 'ACTUAL_INDEX_NOT_088' : 'ACTUAL_INDEX_NOT_086');
  const compareCandidate = (name, actual, expected) => {
    if (isDelta(input.request)) {
      const sealed = physicalRead(input.candidateRoot + '/frontend/dist' + name, expected.bytes);
      requireThat(sealed.equals(actual), 'SERVED_BYTES_DIFFER_FROM_088_SOFTWARE');
    }
  };
  compareCandidate('/index.html', index.bytes, pin);
  const links = [...new Set([...index.bytes.toString().matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g)]
    .map(match => match[1]))];
  requireThat(links.length === 8 && links.every(link => input.assets.has(link)), 'ACTUAL_INDEX_REFERENCES_DRIFT');
  if (allAssets) for (const link of links) {
    const asset = input.assets.get(link);
    const got = await getActual(frontendOrigin + link, asset.bytes + 1, input, signal);
    requireThat(got.status === 200 && got.bytes.length === asset.bytes && sha(got.bytes) === asset.sha256, 'ACTUAL_INDEX_ASSET_DRIFT');
    compareCandidate(link, got.bytes, asset);
  }
  return links;
}

async function eventually(read, signal, code, ms = 8000) {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    signal.throwIfAborted();
    const result = read();
    if (result) return result;
    await delay(40, undefined, { signal });
  }
  throw Object.assign(fault(code), { name: 'TimeoutError' });
}

export async function browserTransport(context, page, { request, assets }, life, report, onClose) {
  const signal = life.signal;
  const delta = isDelta(request);
  const sourceFollowup = Boolean(report.sourceContinuation);
  const sessionAddress = frontendOrigin + performanceSession;
  const capabilitiesAddress = frontendOrigin + performanceCapabilities;
  const sessionEvidence = { requests: 0 };
  const sessionStarts = new Set(), sessionWireProofs = new Map();
  let sessionStartedAt, sessionPause, sessionReading;
  const cdp = await context.newCDPSession(page);
  const pending = new Map(), latest = new Map(), starts = new Map(), cancellations = new Map(), verifiedAssets = new Set();
  const assetChecks = new Set();
  const routeActions = new Set();
  const fail = (step, error) => life.fail(step, error);
  const responses = createResponseClosures((method, params) => cdp.send(method, params), id => cancellations.has(id));
  const freezeResponses = () => responses.freeze();
  if (signal.aborted) freezeResponses();
  else signal.addEventListener('abort', freezeResponses, { once: true });
  let sequence = 0, hold = null, closing = false, dispatched = 0, performanceVisit = null;
  const inFlight = new Set();
  const closingErrors = [];
  const isClosing = () => closing || signal.aborted;
  onClose(async () => {
    closing = true;
    responses.freeze();
    signal.removeEventListener('abort', freezeResponses);
    // Keep both guards installed until the owned page has closed. Disabling
    // Fetch while a redirect is paused could release the hop unexamined.
    await responses.drain();
    while (routeActions.size) await routeActions.values().next().value;
    requireThat(responses.pending === 0 && !closingErrors.length, 'BROWSER_INTERCEPTION_DRAIN_UNVERIFIED');
  });
  await cdp.send('Network.enable', { maxTotalBufferSize: 32 * 1024 * 1024, maxResourceBufferSize: jsonLimit });
  await cdp.send('Network.setCacheDisabled', { cacheDisabled: true });
  await cdp.send('Network.setBypassServiceWorker', { bypass: true });
  cdp.on('Network.requestWillBeSent', event => {
    if (++sequence > 240 || event.redirectResponse) return fail('request_identity', fault('LIVE_REQUEST_BUDGET_OR_REDIRECT'));
    starts.set(event.requestId, sequence);
    if (sourceFollowup && event.request?.url === sessionAddress && event.request.method === 'POST') sessionStarts.add(event.requestId);
    if (delta) inFlight.add(event.requestId);
  });
  cdp.on('Network.responseReceivedExtraInfo', event => {
    if (!sourceFollowup || isClosing()) return;
    // CDP joins duplicate wire headers using LF. Keep their cardinality when checking Set-Cookie.
    const headers = Object.entries(event.headers ?? {}).flatMap(([name, value]) =>
      String(value).split('\n').map(value => ({ name, value })));
    const cookie = bootstrapCookieObservation(headers);
    if (!sessionStarts.has(event.requestId)) {
      if (cookie.count) fail('unexpected_cookie_issuer', fault('SOURCE_UNEXPECTED_COOKIE_ISSUER'));
      return;
    }
    if (sessionWireProofs.has(event.requestId)) return fail('duplicate_cookie_proof', fault('SOURCE_BOOTSTRAP_RESPONSE_IDENTITY'));
    const proof = { status: event.statusCode, cookie };
    try {
      validateBootstrapResponseHeaders(event.statusCode, headers);
      requireThat(Array.isArray(event.blockedCookies) && event.blockedCookies.length === 0, 'SOURCE_BOOTSTRAP_COOKIE_BLOCKED');
    } catch (error) {
      proof.error = safeCode(error);
    }
    sessionWireProofs.set(event.requestId, proof);
  });
  cdp.on('Network.responseReceived', event => {
    if (signal.aborted || !starts.has(event.requestId)) return;
    const url = new URL(event.response.url);
    const pin = url.origin === frontendOrigin && !url.search
      ? assets.get(url.pathname === strategyEntry || delta && url.pathname === performanceEntry ? '/index.html' : url.pathname) : null;
    const sessionResponse = sourceFollowup && url.href === sessionAddress;
    const limit = sessionResponse ? bootstrapBodyLimit : delta && url.pathname === performanceCapabilities ? 64 * 1024 :
      pin ? pin.bytes + 1 : jsonLimit;
    const budget = responseBudget({ limit, ms: sessionResponse ? 8000 : 16_000, signal,
      onFailure: () => fail('response_bound', fault('LIVE_BROWSER_RESPONSE_LIMIT')) });
    const length = Object.entries(event.response.headers).find(([name]) => name.toLowerCase() === 'content-length')?.[1];
    budget.acceptLength(length === undefined ? undefined : String(length));
    const row = { body: null, pin, budget, limit, id: event.requestId, address: url.href, status: event.response.status,
      sequence: starts.get(event.requestId) };
    pending.set(row.id, row);
    latest.set(row.address, row);
    if (sourceFollowup && row.address === capabilitiesAddress) performanceVisit?.capabilityRows.push(row);
  });
  cdp.on('Network.dataReceived', event => pending.get(event.requestId)?.budget.chunk(event.dataLength));
  async function bytes(row) {
    await row.budget.finished;
    const result = await within(() => cdp.send('Network.getResponseBody', { requestId: row.id }), 4000, 'browser body', signal);
    const contents = Buffer.from(result.body, result.base64Encoded ? 'base64' : 'utf8');
    requireThat(contents.length <= row.limit, 'LIVE_BROWSER_RESPONSE_LIMIT');
    return contents;
  }
  cdp.on('Network.loadingFinished', event => {
    inFlight.delete(event.requestId);
    const row = pending.get(event.requestId);
    if (!row) return;
    pending.delete(row.id);
    row.budget.end();
    row.completed = true;
    if (!row.pin || signal.aborted) return;
    const verify = life.run('browser_asset_digest', async () => {
      const content = await bytes(row);
      requireThat(row.status === 200 && content.length === row.pin.bytes && sha(content) === row.pin.sha256, 'BROWSER_ASSET_DRIFT');
      verifiedAssets.add(row.address);
    });
    assetChecks.add(verify);
    void verify.catch(() => {}).finally(() => assetChecks.delete(verify));
  });
  cdp.on('Network.loadingFailed', event => {
    inFlight.delete(event.requestId);
    if (event.canceled || event.errorText === 'net::ERR_ABORTED') cancellations.set(event.requestId,
      { cancelled: event.canceled === true, errAborted: event.errorText === 'net::ERR_ABORTED' });
    const row = pending.get(event.requestId);
    row?.budget.fail(fault('BROWSER_REQUEST_RETIRED'), false);
    pending.delete(event.requestId);
  });
  const allHeaders = data => Object.keys(data ?? {}).some(name => /^x-http-method(?:-override)?$/i.test(name) ||
    /^x-method-override$/i.test(name));
  async function readNetwork(address, after = 0) {
    const row = await eventually(() => latest.get(address)?.sequence > after ? latest.get(address) : null, signal, 'BROWSER_RESPONSE_TIMEOUT');
    return { status: row.status, id: row.id, bytes: await bytes(row) };
  }
  function readSession() {
    sessionReading ??= (async () => {
      const reply = await readNetwork(sessionAddress);
      sessionEvidence.httpStatus = reply.status;
      requireThat(sessionPause?.status === reply.status && sessionPause?.id === reply.id, 'SOURCE_BOOTSTRAP_RESPONSE_IDENTITY');
      const wire = await eventually(() => sessionWireProofs.get(reply.id), signal, 'SOURCE_BOOTSTRAP_WIRE_HEADERS_UNOBSERVED', 3000);
      sessionEvidence.cookieObservation.wire = wire.cookie;
      requireThat(wire.status === reply.status, 'SOURCE_BOOTSTRAP_RESPONSE_IDENTITY');
      if (wire.error) throw fault(wire.error);
      Object.assign(sessionEvidence, inspectBootstrap(reply.status, reply.bytes, sessionStartedAt));
      return sessionEvidence;
    })();
    return sessionReading;
  }
  const handleRoute = async route => {
    const req = route.request();
    if (isClosing()) return route.abort('aborted');
    if (delta && ++dispatched > 240) {
      await route.abort();
      throw fault('LIVE_REQUEST_BUDGET_OR_REDIRECT');
    }
    let mainFrame = false;
    if (delta || req.isNavigationRequest()) {
      try { mainFrame = req.frame() === page.mainFrame(); } catch { /* no owned frame */ }
    }
    const header = allHeaders(req.headers());
    const visit = delta && mainFrame && page.url() === frontendOrigin + performanceEntry &&
      !req.isNavigationRequest() ? performanceVisit : null;
    const sourceRequest = sourceFollowup && req.method() === 'POST' && req.url() === sessionAddress;
    let headers;
    if (sourceRequest) {
      try { headers = await within(() => req.allHeaders(), 2000, 'bootstrap request headers', signal); }
      catch {
        await route.abort();
        throw fault('SOURCE_BOOTSTRAP_HEADERS_UNOBSERVED');
      }
    }
    const decision = requestDecision({ method: req.method(), address: req.url(), scope: request.scope, assets,
      channel: 'browser', delta, performance: Boolean(visit), navigation: req.isNavigationRequest(), mainFrame, header,
      sourceFollowup, resourceType: req.resourceType(), redirected: Boolean(req.redirectedFrom()), headers,
      postData: sourceRequest ? req.postDataBuffer() : undefined, sessionAttempts: sessionEvidence.requests });
    if (decision !== 'allowed' || req.redirectedFrom()) {
      const url = new URL(req.url());
      const sessionMissing = url.origin === frontendOrigin && req.method() === 'POST' && sessionPaths.has(url.pathname);
      const expectedSession = !sourceFollowup && visit && isPerformanceSessionAttempt({ method: req.method(), address: req.url(), header,
        redirected: Boolean(req.redirectedFrom()), resourceType: req.resourceType() }) && ++visit.sessionDenied === 1;
      const suppressedRetry = decision === 'source_bootstrap_limit' && visit && ++visit.sessionDenied === 1;
      const observedPlan = delta && decision === 'unbound_active_plan' ? url.searchParams.get('planHash') : null;
      const denial = { category: decision === 'allowed' ? 'redirect' : decision, method: req.method(),
        ...(expectedSession && { expectedPerformanceSession: true }),
        ...(suppressedRetry && { sourceRetrySuppressed: true }),
        ...(isSha(observedPlan) && { observedPlanHash: observedPlan }),
        ...([frontendOrigin, apiOrigin].includes(url.origin) && /^\/[\w./-]{1,180}$/.test(url.pathname) &&
          { missingPath: url.pathname }) };
      report.denials.push(denial);
      await route.abort(expectedSession || suppressedRetry ? 'aborted' : 'failed');
      if (expectedSession || suppressedRetry) {
        denial.blockedBeforeNetwork = true;
        return;
      }
      if (sourceFollowup && sessionMissing) throw fault('SOURCE_BOOTSTRAP_REQUEST_REFUSED');
      if (sessionMissing) throw fault('SESSION_WRITE_WOULD_BE_REQUIRED', true);
      if (decision === 'unbound_active_plan') throw fault('ACTIVE_PLAN_HASH_NOT_APPROVED', true);
      throw fault('UNDECLARED_BROWSER_REQUEST');
    }
    if (visit && req.url() === capabilitiesAddress) {
      if (++visit.capabilityRequests > (visit.capabilityLimit ?? 1)) {
        await route.abort();
        throw fault('PERFORMANCE_CAPABILITIES_REQUEST_BUDGET');
      }
      if (sourceFollowup) {
        try {
          requireThat(sessionEvidence.requests === 1 && (await readSession()).status === 'passed',
            'SOURCE_CAPABILITIES_SESSION_UNPROVEN', true);
        } catch (error) {
          await route.abort();
          throw error;
        }
      }
    }
    if (isClosing()) return route.abort('aborted');
    if (sourceRequest) {
      sessionEvidence.requests++;
      sessionStartedAt = Date.now();
    }
    await route.continue();
  };
  await context.route('**/*', route => {
    // Do not put an acquired route behind servedLifecycle.run's aborted gate.
    const action = handleRoute(route).catch(error => {
      if (isClosing() && closingErrors.length < 8) closingErrors.push(closeErrorSummary(error));
      fail('owned_request_allowlist', error);
    });
    routeActions.add(action);
    return action.finally(() => routeActions.delete(action));
  });
  await context.routeWebSocket('**/*', async socket => {
    try { await socket.close(); } catch (error) {
      if (isClosing() && closingErrors.length < 8) closingErrors.push(closeErrorSummary(error));
      fail('deny_websocket', error);
    }
    fail('deny_websocket', fault('WEBSOCKET_REFUSED'));
  });
  context.on('page', popup => {
    fail('unexpected_page', fault('POPUP_REFUSED'));
    void popup.close().catch(() => {});
  });
  page.on('download', () => fail('unexpected_download', fault('DOWNLOAD_REFUSED')));
  page.on('pageerror', () => fail('page_error', fault('APP_PAGE_ERROR')));
  if (delta) page.on('crash', () => fail('page_crash', fault('APP_PAGE_CRASH')));
  cdp.on('Fetch.requestPaused', event => {
    const id = event.requestId;
    void (async () => {
      responses.register(id, event.networkId);
      if (isClosing()) return responses.settle(id, true);
      if (delta && event.request.method !== 'GET') {
        const sessionResponse = event.request.method === 'POST' && event.request.url === sessionAddress;
        if (sourceFollowup && sessionResponse && sessionEvidence.requests === 1 && !sessionPause && sessionStarts.has(event.networkId) &&
          responseStageDecision(event.responseStatusCode) === 'continue_original') {
          const headers = event.responseHeaders ?? [];
          sessionEvidence.cookieObservation = { interception: bootstrapCookieObservation(headers) };
          try { validateBootstrapContentLength(headers); }
          catch (error) {
            await responses.settle(id, true);
            throw error;
          }
          sessionPause = { id: event.networkId, status: event.responseStatusCode };
          sessionEvidence.httpStatus = sessionPause.status;
          // ExtraInfo can arrive after the response continuation. The next request remains
          // fenced until readSession verifies the same network ID, wire headers and ticket.
          await responses.settle(id, false);
          return;
        }
        await responses.settle(id, true);
        if (event.responseStatusCode === undefined && event.responseErrorReason &&
          sessionResponse && report.denials.some(row => row.expectedPerformanceSession || row.sourceRetrySuppressed)) return;
        if (sourceFollowup && sessionResponse && event.responseStatusCode === undefined && event.responseErrorReason) {
          throw fault('SOURCE_BOOTSTRAP_TRANSPORT', true);
        }
        throw fault('UNDECLARED_BROWSER_RESPONSE_METHOD');
      }
      if (sourceFollowup && event.responseHeaders?.some(row => row.name.toLowerCase() === 'set-cookie')) {
        await responses.settle(id, true);
        throw fault('SOURCE_UNEXPECTED_COOKIE_ISSUER');
      }
      const decision = responseStageDecision(event.responseStatusCode);
      if (decision === 'redirect') {
        // Playwright request routes alone cannot fence every redirect hop.
        await responses.settle(id, true);
        throw fault('UNDECLARED_BROWSER_REDIRECT');
      }
      if (decision !== 'continue_original') {
        await responses.settle(id, true);
        if (sourceFollowup && event.responseErrorReason === 'Aborted' && event.request.url === capabilitiesAddress &&
          event.request.method === 'GET' && performanceVisit?.capabilityRequests) return;
        throw fault('ACTUAL_RESPONSE_STAGE_UNAVAILABLE', true);
      }
      if (hold && !hold.event && event.request.url === hold.address) {
        if (event.request.method !== 'GET' || !event.networkId || event.responseStatusCode !== 200 ||
          !Array.isArray(event.responseHeaders)) {
          await responses.settle(id, true);
          throw fault('ACTUAL_HELD_RESPONSE_UNAVAILABLE', true);
        }
        hold.event = event;
        return;
      }
      // Same browser response, no replacement, redirected URL, overridden headers or data.
      await responses.settle(id, false);
    })().catch(error => {
      if (isClosing() && closingErrors.length < 8) closingErrors.push(closeErrorSummary(error));
      fail('actual_response_barrier', error);
    });
  });
  await cdp.send('Fetch.enable', { patterns: [frontendOrigin, apiOrigin].map(origin =>
    ({ urlPattern: origin + '/*', requestStage: 'Response' })) });
  return {
    mark: () => sequence,
    sessionEvidence,
    readSession,
    startPerformanceVisit(first = false) {
      performanceVisit = { capabilityRequests: 0, sessionDenied: 0,
        ...(sourceFollowup && { capabilityLimit: first ? 2 : 1, capabilityRows: [] }) };
      return performanceVisit;
    },
    stopPerformanceVisit() { performanceVisit = null; },
    async quiet() {
      let mark = -1, since = performance.now();
      await eventually(() => {
        if (mark !== sequence || inFlight.size || routeActions.size) {
          mark = sequence;
          since = performance.now();
        }
        return performance.now() - since >= 750;
      }, signal, 'DELTA_BROWSER_DID_NOT_SETTLE', 6000);
      signal.throwIfAborted();
      return sequence;
    },
    read: readNetwork,
    async readPerformanceVisit(visit) {
      const completed = visit.capabilityRows.filter(row => row.completed);
      const statuses = completed.map(row => row.status);
      const row = completed.find(row => row.status !== 200) ?? completed.at(-1);
      requireThat(row, 'SOURCE_CAPABILITIES_RESPONSE_UNOBSERVED', true);
      return { status: row.status, bytes: await bytes(row), statuses };
    },
    async suspend(id) {
      requireThat(!hold && request.scope.operationIds.includes(id), 'UNDECLARED_HELD_RESPONSE');
      const address = frontendOrigin + detail(id);
      hold = { address, event: null };
      return {
        arrived: () => eventually(() => hold.event, signal, 'HELD_RESPONSE_TIMEOUT'),
        cancelled: () => eventually(() => cancellations.get(hold.event.networkId), signal, 'BROWSER_CANCEL_UNOBSERVED'),
        async release() {
          const event = hold?.event;
          requireThat(event, 'ACTUAL_RESPONSE_NOT_HELD');
          const browserAbort = cancellations.get(event.networkId);
          requireThat(browserAbort, 'BROWSER_CANCEL_UNOBSERVED');
          const state = await within(() => responses.settle(event.requestId, false), 4000, 'original response', signal);
          requireThat(state !== 'blocked', 'LIVE_RESPONSE_RELEASE_CANCELLED');
          hold = null;
          return { state, browserAbort, originalStatus: event.responseStatusCode,
            originalHeadersSha256: sha(JSON.stringify(event.responseHeaders)), replacement: false };
        },
      };
    },
    async stable() {
      while (assetChecks.size) await assetChecks.values().next().value;
      signal.throwIfAborted();
      requireThat(verifiedAssets.has(frontendOrigin + (sourceFollowup ? performanceEntry : strategyEntry)), 'BROWSER_INDEX_UNVERIFIED');
      if (!sourceFollowup) requireThat([...verifiedAssets].some(url => /\/assets\/SbAccountWorkspace-.*\.js$/.test(url)),
        'BROWSER_WORKSPACE_CHUNK_UNVERIFIED');
      if (delta) requireThat(verifiedAssets.has(frontendOrigin + '/assets/ActualPerformance-3Ucsc-e8.js'),
        'BROWSER_PERFORMANCE_CHUNK_UNVERIFIED');
      return verifiedAssets.size;
    },
  };
}

async function recordFailureImage(page, report, output, width, kind, signal) {
  const file = 'frontend-result-live-' + kind + '-' + width + '.png';
  try {
    const image = await within(() => page.screenshot({ timeout: 2000, type: 'png' }), 2200, 'failed viewport screenshot', signal);
    requireThat(image.length <= 8 * 1024 * 1024, 'SCREENSHOT_SIZE_LIMIT');
    exclusive(output + '/' + file, image);
    report.failureImages.push({ width, file, sha256: sha(image) });
  } catch (error) {
    return safeCode(error);
  }
}

async function scrollBelowWorkflow(locator) {
  await locator.evaluate(el => {
    el.scrollIntoView({ block: 'start', behavior: 'instant' });
    const dock = document.querySelector('[data-testid="global-workflow-map"]');
    const clearance = Math.max(56, dock?.getBoundingClientRect().bottom ?? 0) + 16;
    let parent = el.parentElement;
    while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
    const top = el.getBoundingClientRect().top - clearance;
    if (parent) parent.scrollBy({ top, behavior: 'instant' });
    else window.scrollBy({ top, behavior: 'instant' });
  });
}

async function saveDeltaImage(page, output, file) {
  await assertResultOverlays(page);
  const image = await page.screenshot({ timeout: 8000, type: 'png' });
  await assertResultOverlays(page);
  requireThat(image.length <= 8 * 1024 * 1024, 'SCREENSHOT_SIZE_LIMIT');
  exclusive(output + '/' + file, image);
  return { file, sha256: sha(image) };
}

async function captureDeltaMetrics(page, result, history, output, width, paint) {
  const cards = deltaMetricTitles.map(title => result.locator('.ant-statistic').filter({
    has: page.getByText(title, { exact: true }),
  }));
  await scrollBelowWorkflow(cards[0].locator('xpath=..'));
  await paint();
  const metrics = [];
  for (const [index, card] of cards.entries()) {
    const label = card.getByText(deltaMetricTitles[index], { exact: true });
    const content = card.locator('.ant-statistic-content');
    const suffix = content.locator('.ant-statistic-content-suffix');
    const state = assertComparisonMetric(history.metrics[index],
      (await content.locator('.ant-statistic-content-value').innerText()).trim(),
      await suffix.count() ? (await suffix.innerText()).trim() : '');
    requireThat((await label.evaluate(measureViewportTarget)).exposed &&
      (await content.evaluate(measureViewportTarget)).exposed, 'SERVED_COMPARISON_METRIC_OBSCURED');
    metrics.push({ title: deltaMetricTitles[index], state });
  }
  return { width, metrics, responseSha256: history.sha256, ...await saveDeltaImage(page, output, metricImageName(width)) };
}

async function checkPerformanceNavigation({ page, transport, output, width, signal, paint, collapse, evidence, sourceFollowup = false }) {
  // Use the existing BrowserRouter popstate path, as in 089, with no data or DOM injection.
  const go = route => page.evaluate(value => {
    history.pushState({ idx: (history.state?.idx ?? 0) + 1, key: 'served-delta-' + performance.now(), usr: null }, '', value);
    window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
  }, route);
  const root = page.getByTestId('actual-performance-page');
  const testId = name => root.getByTestId('actual-performance-' + name);
  const visits = evidence.visits;
  for (let index = 0; index < 2; index++) {
    const mark = transport.mark();
    const observed = transport.startPerformanceVisit(index === 0);
    if (sourceFollowup && index === 0) {
      await page.goto(frontendOrigin + performanceEntry, { waitUntil: 'domcontentloaded', timeout: 12000 });
    } else {
      await go(performanceEntry);
    }
    await page.waitForURL(frontendOrigin + performanceEntry);
    await root.getByRole('heading', { name: '实仓绩效', exact: true }).waitFor();
    await testId('empty').waitFor();
    await eventually(() => observed.capabilityRequests || observed.sessionDenied ||
      (sourceFollowup && transport.sessionEvidence.requests), signal, 'PERFORMANCE_SOURCE_NOT_OBSERVED');
    let source = { state: 'session_required' };
    let stateLabel = testId('capability-error').getByText('能力状态不可读', { exact: true });
    let sourceVisit;
    if (sourceFollowup) {
      const session = await transport.readSession();
      await transport.quiet();
      if (session.status !== 'passed') source = { state: 'session_rejected', httpStatus: session.httpStatus };
      else if (observed.sessionDenied) source = { state: 'session_retry_suppressed' };
      else requireThat(observed.capabilityRequests, 'SOURCE_CAPABILITIES_REQUEST_UNOBSERVED', true);
    }
    if (observed.capabilityRequests) {
      const read = sourceFollowup ? await transport.readPerformanceVisit(observed) :
        await transport.read(frontendOrigin + performanceCapabilities, mark);
      if (sourceFollowup) {
        sourceVisit = { state: 'invalid_response', httpStatus: read.status, httpStatuses: read.statuses };
        visits.push(sourceVisit);
      }
      const capability = inspectPerformanceCapabilities(read.status, read.bytes, sourceFollowup);
      const { reason, missing, ...identity } = capability;
      source = { ...identity, ...(sourceFollowup && { httpStatuses: read.statuses }) };
      if (sourceVisit) Object.assign(sourceVisit, source);
      if (capability.state === 'missing_source') {
        const alert = testId('capability-missing');
        await alert.getByText('实仓完整来源尚未获准', { exact: true }).waitFor();
        const text = await alert.innerText();
        requireThat(text.includes(reason ?? '本批未获准完整的真实账户事实来源。') &&
          text.includes(missing.length ? missing.join('、') : '（未声明）'), 'PERFORMANCE_SOURCE_STATE_MISMATCH');
        stateLabel = alert.getByText('实仓完整来源尚未获准', { exact: true });
      } else if (capability.state === 'supported') {
        await root.getByText('当前服务端没有获准的真实账户来源，读取会被明确拒绝。', { exact: true }).waitFor({ state: 'hidden' });
        stateLabel = testId('empty').locator('.ant-empty-description');
      }
    }
    if (sourceFollowup && !sourceVisit) {
      sourceVisit = { ...source };
      visits.push(sourceVisit);
    }
    await stateLabel.waitFor();
    const reminder = { appeared: null, closed: false };
    await closeBrokerReminder(page, reminder);
    await collapse();
    await scrollBelowWorkflow(stateLabel);
    await paint();
    const requestsThroughState = await transport.quiet();
    requireThat((await stateLabel.evaluate(measureViewportTarget)).exposed &&
      await testId('account').inputValue() === '' && !await testId('result').count() && !await testId('chart').count(),
    'PERFORMANCE_SOURCE_STATE_MISMATCH');
    const { capabilityRequests, sessionDenied } = observed;
    if (sourceVisit) Object.assign(sourceVisit, { capabilityRequests, sessionDenied, requestsThroughState, reminder, displayVerified: true });
    else visits.push({ ...source, capabilityRequests, sessionDenied, requestsThroughState, reminder });
    if (index === 0) {
      transport.stopPerformanceVisit();
      const away = sourceFollowup ? sourceExitEntry : strategyEntry;
      await go(away);
      await page.waitForURL(frontendOrigin + away);
      await root.waitFor({ state: 'detached' });
      if (sourceFollowup) await page.getByTestId('strategy-landing').getByRole('heading', { name: '策略运行', exact: true }).waitFor();
      else await page.getByRole('button', { name: '打开旧账户视图', exact: true }).waitFor();
      await transport.quiet();
      evidence.detached = true;
    }
  }
  Object.assign(evidence, await saveDeltaImage(page, output, performanceImageName(width)));
}

async function liveBrowser(input, report, life, output, diagnosticOnly) {
  const { request } = input;
  const delta = isDelta(request);
  const sourceFollowup = Boolean(report.sourceContinuation);
  const signal = life.signal;
  const set = (key, evidence, status = 'passed') => { report.steps[key] = { status, evidence }; };
  requireThat(sha(physicalRead(capture, 128 * 1024)) === '1abeef38a95fd934fcd9c88bc18941b5d51e9c69a5519b70548940d0260ec21f' &&
    sha(physicalRead(captureReceipt, 128 * 1024)) === '368b0d84ea6e12e3d4fb8a00222992d6fee1f5285a06653cba26a3b062f44ffe',
  'CAPTURE_HELPER_DRIFT');
  await verifyBrowserToolchain(toolchainPin, signal);
  if (sourceFollowup) {
    // Playwright protocol debugging can serialize request and response headers.
    delete process.env.DEBUG;
    delete process.env.PWDEBUG;
  }
  const { captureViewport } = await import(pathToFileURL(capture).href);
  const { chromium } = await import(pathToFileURL(toolchainPin.root + '/dependencies/playwright-core/index.mjs').href);
  const direct = new Map();
  let fixedSelection;
  async function readDirect(selection) {
    if (delta || !direct.has(selection.id)) {
      const got = await getActual(apiOrigin + detail(selection.id), jsonLimit, input, signal);
      direct.set(selection.id, inspectHistory(got.status, got.bytes, selection, delta));
    }
    return direct.get(selection.id);
  }
  for (const width of diagnosticOnly ? [1440] : widths) {
    const closeSteps = [];
    let page;
    report.viewportCleanup.push({ width, steps: closeSteps });
    await captureViewport(life, width, {
      launch: async () => {
        const server = await chromium.launchServer({
          executablePath: toolchainPin.root + '/dependencies/browser/headless_shell', headless: true,
          host: '127.0.0.1', timeout: 15000, args: [...servedChromiumArgs], downloadsPath: output,
        });
        const process = observeBrowserProcess(server.process(), (stage, data) =>
          save(output + '/frontend-result-live-browser-' + width + '-' + stage + '.json', data));
        report.browserProcesses.push({ width, process });
        return ownedBrowserServer(server);
      },
      connect: async owner => {
        const browser = await chromium.connect(owner.endpoint, { timeout: 8000 });
        return {
          close: () => browser.close(),
          async newContext(options) {
            const context = await browser.newContext(options);
            let page, drain;
            return {
              context, bindPage: value => { page = value; }, bindDrain: value => { drain = value; },
              close: () => closeViewportContext({ context, page, drain, evidence: closeSteps }),
            };
          },
        };
      },
    }, owned => visit(owned).catch(async error => {
      if ((delta || report.recovery) && page && !signal.aborted && error.code !== 'VIEWPORT_RESULT_OBSCURED') {
        const failed = await recordFailureImage(page, report, output, width, 'failed', signal);
        if (failed) report.gaps.push(width + ' px 失败截图未取得 · ' + failed);
      }
      throw error;
    }));

    async function visit(owned) {
      const context = owned.context;
      page = await context.newPage();
      owned.bindPage(page);
      page.setDefaultTimeout(8000);
      const transport = await browserTransport(context, page, input, life, report, owned.bindDrain);
      if (sourceFollowup) {
        const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
        const evidence = { width, detached: false, visits: [], session: transport.sessionEvidence };
        report.performanceViews.push(evidence);
        await checkPerformanceNavigation({ page, transport, output, width, signal, paint, collapse, evidence, sourceFollowup });
        report.requestCounts.push({ width, cdpEvents: await transport.quiet() });
        report.assetCounts.push({ width, verified: await transport.stable() });
        return;
      }
      await page.goto(frontendOrigin + strategyEntry, { waitUntil: 'domcontentloaded', timeout: 12000 });
      const enter = page.getByRole('button', { name: '打开旧账户视图', exact: true });
      const leave = page.getByRole('button', { name: '返回账户工作区', exact: true });
      const result = page.getByTestId('portfolio-suggestion-result');
      const click = selection => page.getByRole('row').filter({
        has: page.getByText(selection.id.slice(0, 12), { exact: true }),
      }).getByRole('button', { name: '页面内查看', exact: true });
      const reminder = delta || report.recovery ? { width, appeared: null, closed: false } : null;
      if (reminder) report.reminders.push(reminder);
      try { await enter.waitFor(); } catch (error) {
        if (signal.aborted) throw error;
        throw fault('LEGACY_VIEW_NEEDS_AN_AUTHORIZED_ENTRY', true);
      }
      if (reminder) await closeBrokerReminder(page, reminder);
      await enter.click();
      await page.getByTestId('sb-legacy-view').waitFor();
      const listReply = await transport.read(frontendOrigin + list);
      requireThat(listReply.status === 200, 'ALIPAY_LIST_UNAVAILABLE', true);
      const chosen = selectHistory(parseJson(listReply.bytes), request.scope);
      if (delta) report.historyLists.push({ width, ...chosen, sha256: sha(listReply.bytes) });
      set('api', '4000 /health + 同源 Alipay 列表已返回，等待所选历史直连一致性', 'blocked');
      requireThat(chosen.available.length, 'NO_APPROVED_REAL_ALIPAY_HISTORY_IN_LIST', true);
      if (!delta) {
        if (!fixedSelection) fixedSelection = JSON.stringify(chosen.available);
        requireThat(JSON.stringify(chosen.available) === fixedSelection, 'ALIPAY_SELECTION_CHANGED_DURING_CHECK', true);
      }
      const [a, b] = chosen.available;
      const dateLabel = row => result.getByText('数据截至 ' + row.day, { exact: true });
      const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      async function visible(row) {
        await result.getByText('正在查看历史运行', { exact: true }).waitFor();
        await result.getByText('运行 ' + row.id, { exact: true }).waitFor();
        await dateLabel(row).waitFor();
      }
      async function open(selection) {
        const mark = transport.mark();
        const button = click(selection);
        await button.scrollIntoViewIfNeeded();
        await button.focus();
        await button.press('Enter');
        const reply = await transport.read(frontendOrigin + detail(selection.id), mark);
        const observed = inspectHistory(reply.status, reply.bytes, selection, delta);
        const backend = await readDirect(selection);
        requireThat(observed.sha256 === backend.sha256, 'PROXY_AND_DIRECT_SAVED_BYTES_DIFFER');
        await visible(observed);
        return observed;
      }
      const chosenA = await open(a);
      set('api', '原 4000 与浏览器代理同字节 ' + chosenA.sha256);
      set('history', '已键盘打开既存运行 ' + chosenA.id + '，截止 ' + chosenA.day);
      if (reminder) {
        if (reminder.closed) await assertResultOverlays(page);
        else await closeBrokerReminder(page, reminder);
      }
      async function collapse() {
        const workflow = page.getByTestId('global-workflow-map').locator('.ant-collapse-header').first();
        const expanded = await workflow.getAttribute('aria-expanded') === 'true';
        if (expanded) await workflow.click();
        await page.getByRole('region', { name: '工作流程有向流程图' }).waitFor({ state: 'hidden' });
        return expanded;
      }
      const collapsed = await collapse();
      await scrollBelowWorkflow(result);
      await paint();
      requireThat(await page.evaluate(() => window.innerWidth) === width, 'VIEWPORT_WIDTH_DRIFT');
      const geometry = { width, collapsedByChecker: collapsed, targets: {} };
      for (const [name, locator] of [
        ['source', result.getByTestId('portfolio-result-source')],
        ['operation', result.getByTestId('portfolio-result-operation')],
        ['date', dateLabel(chosenA)],
      ]) {
        geometry.targets[name] = await locator.evaluate(measureViewportTarget);
      }
      if (reminder) reminder.visible = Object.fromEntries(Object.entries(geometry.targets)
        .map(([name, target]) => [name, target.exposed]));
      save(output + '/frontend-result-live-geometry-' + width + '.json', geometry);
      report.viewportGeometry.push(geometry);
      if (!Object.values(geometry.targets).every(target => target.exposed)) {
        const failed = await recordFailureImage(page, report, output, width, 'obscured', signal);
        if (failed) geometry.failureScreenshot = failed;
        throw fault('VIEWPORT_RESULT_OBSCURED');
      }
      if (reminder) await assertResultOverlays(page);
      const image = await page.screenshot({ timeout: 8000, type: 'png' });
      if (reminder) await assertResultOverlays(page);
      requireThat(image.length <= 8 * 1024 * 1024, 'SCREENSHOT_SIZE_LIMIT');
      exclusive(output + '/' + imageName(width), image);
      report.images.push({ width, file: imageName(width), collapsed, operationId: chosenA.id, day: chosenA.day, sha256: sha(image) });
      if (delta) {
        report.metricImages.push(await captureDeltaMetrics(page, result, chosenA, output, width, paint));
        const evidence = { width, detached: false, visits: [] };
        report.performanceViews.push(evidence);
        await checkPerformanceNavigation({ page, transport, output, width, signal, paint, collapse, evidence });
        report.requestCounts.push({ width, cdpEvents: await transport.quiet() });
      }
      if (width === 1440 && !diagnosticOnly && !delta) {
        if (b) {
          const gate = await transport.suspend(a.id);
          await click(a).click();
          await gate.arrived();
          const chosenB = await open(b);
          await gate.cancelled();
          const disposition = await gate.release();
          const receipt = { scenario: 'A_to_B', heldOperationId: a.id, successorOperationId: chosenB.id,
            successorSha256: chosenB.sha256, ...disposition };
          report.originalResponses.push(receipt);
          await paint();
          await visible(chosenB);
          if (report.recovery) await assertResultOverlays(page);
          receipt.successorVisibleAfterRelease = true;
          set('race', '保留 B ' + chosenB.id + '，直连同字节 ' + chosenB.sha256 + '，A 原响应 ' + disposition.state);
        } else {
          set('race', '需要两条已授权且实际存在的 Alipay 比较记录', 'blocked');
          report.gaps.push('A→B 只读时序需要两条不同的已保存结果。');
        }
        const gate = await transport.suspend(a.id);
        await click(a).click();
        await gate.arrived();
        await leave.click();
        await gate.cancelled();
        const disposition = await gate.release();
        const receipt = { scenario: 'leave_legacy', heldOperationId: a.id, ...disposition };
        report.originalResponses.push(receipt);
        await enter.click();
        await page.getByTestId('sb-legacy-view').waitFor();
        await paint();
        requireThat(await result.count() === 0 && await page.getByTestId('portfolio-history-read-state').count() === 0 &&
          await page.getByTestId('portfolio-suggestion-progress').count() === 0, 'OLD_SCOPE_RESULT_REPLACED_NEW_VIEW');
        if (report.recovery) await assertResultOverlays(page);
        receipt.reentryEmptyAfterRelease = true;
        set('cancel', '离开后原请求取消，重进时结果槽为空');
      }
      const verified = await transport.stable();
      report.assetCounts.push({ width, verified });
    }
  }
  if (diagnosticOnly) set('images', '只执行 1440 诊断，三宽验收仍待验证', 'blocked');
  else set('images', '390 / 768 / 1440 已捕获，检查关键内容无遮挡');
  if (delta) {
    if (!sourceFollowup) set('metrics', '三宽四个指标及标签均可见，显示精度与各次实际历史响应相符');
    set('performance', '三宽均实际挂载、离开卸载并返回；请求结束，已取得各次状态');
  }
}

const artifacts = ['frontend-result-live-start.json', 'frontend-result-live-child.json',
  'frontend-result-live.json', 'frontend-result-live.html', 'frontend-result-live-stdout.log',
  'frontend-result-live-stderr.log', 'frontend-result-live-scope.json', ...widths.flatMap(width => [
    imageName(width), 'frontend-result-live-geometry-' + width + '.json', 'frontend-result-live-obscured-' + width + '.png',
    ...['launched', 'exit', 'stderr'].map(stage => 'frontend-result-live-browser-' + width + '-' + stage + '.json'),
  ])];
const template = requestSha256 => ({
  schemaVersion: 'fams.frontend-result-live.v1', at: new Date().toISOString(), requestSha256,
  status: 'not_run', real: false, synthetic: false, candidate, steps: {}, images: [],
  gaps: [], denials: [], originalResponses: [], assetCounts: [], failureImages: [],
  viewportGeometry: [], viewportCleanup: [], browserProcesses: [],
  productionMutations: false, backendProcessesChanged: false, humanAcceptance: 'pending',
});
const safeCode = error => /^[A-Z][A-Z0-9_]{1,80}$/.test(error?.code ?? '') ? error.code :
  error?.name === 'TimeoutError' ? 'LIVE_TIMEOUT' : 'LIVE_CHECK_ERROR';
const observedStatus = (error, signal) => signal.aborted ? 'cancelled' :
  error?.blocked ? 'blocked' : error?.name === 'TimeoutError' ? 'timeout' : 'failed';
const gapsByCode = {
  NO_APPROVED_REAL_ALIPAY_HISTORY_IN_LIST: '当前列表没有已授权且可打开的 Alipay 历史。未创建或替换历史。',
  ALIPAY_LIST_UNAVAILABLE: '同源 Alipay 历史列表不可用，缺少可观察的后端响应。',
  ALIPAY_DETAIL_UNAVAILABLE: '已选历史的详情读取不可用，需核对审批范围及已存记录。',
  ALIPAY_STORED_STUDY_MISSING: '已选记录没有可核验的研究结果结构。',
  ALIPAY_DATE_UNAVAILABLE: '已选历史未返回可核验的截止日期。',
  ALIPAY_SELECTION_CHANGED_DURING_CHECK: '多视口之间获准历史身份或终态变化，不能合并为同一现场结果。',
  ACTIVE_PLAN_HASH_NOT_APPROVED: '页面请求成交批次，但实际活动计划的哈希未在本次只读范围中明确冻结。',
  ACTUAL_HELD_RESPONSE_UNAVAILABLE: 'Chrome 未收到可暂停的原始已存响应，无法证明晚到或取消。',
  LEGACY_VIEW_NEEDS_AN_AUTHORIZED_ENTRY: '当前只读路径未出现旧账户入口。未尝试登录、授予会话或切换其他账户。',
  SESSION_WRITE_WOULD_BE_REQUIRED: '页面尝试启用会话 POST，已在发送前拒绝。具体约束路径见 denials。',
  PERFORMANCE_SOURCE_NOT_OBSERVED: '实仓页面未出现具名能力读取或明确的会话需求。',
  PERFORMANCE_SOURCE_STATE_MISMATCH: '实仓页面来源状态与当次可核实的回包或空账户范围不符。',
  SOURCE_BOOTSTRAP_SCOPE: '会话回包未证明仅有 research-history:read，已停止后续能力读取。',
  SOURCE_BOOTSTRAP_WIRE_HEADERS_UNOBSERVED: '未核实同一会话响应的实际网络头，能力读取保持关闭。',
  SOURCE_BOOTSTRAP_COOKIE_BLOCKED: '浏览器报告会话 cookie 未接纳，能力读取保持关闭。',
  SOURCE_BOOTSTRAP_TRANSPORT: '正常只读会话请求在传输层终止，未确认服务端状态。',
  SOURCE_CAPABILITIES_SCOPE: '真实能力回包的作用域或来源状态结构与合同不符。',
  SERVED_COMPARISON_METRIC_MISMATCH: '至少一项组合指标的页面显示与当次真实回包不符。',
  SERVED_COMPARISON_METRIC_OBSCURED: '至少一项组合指标的标签或数值有遮挡或超出视口。',
};

function verifyOwnedGate(filename, requestSha, scratch, entry) {
  const args = [entry, filename, requestSha, scratch];
  assertOwnedVerificationEntry(self, args, scratch);
  requireThat(process.cwd() === native && fs.realpathSync(scratch) === scratch &&
    (fs.statSync(scratch).mode & 0o777) === 0o700, 'OWNED_SCOPE_GATE_REQUIRED');
  const config = parseJson(physicalRead(scratch + '/scope-config.json', 32 * 1024));
  const start = parseJson(physicalRead(scratch + '/scope-start.json', 8192));
  const group = fs.readFileSync('/proc/self/cgroup', 'utf8').split('\n').find(line => line.startsWith('0::'))?.slice(3);
  requireThat(group && /\/fams-owned-verification-[0-9a-f-]{36}\.scope$/.test(group) &&
    config.group === group && start.group === group && start.nonce === config.nonce &&
    config.entry === self && config.cwd === native && config.out === scratch &&
    config.entrySha256 === sha(physicalRead(self, 2 * 1024 * 1024)) &&
    JSON.stringify(config.args) === JSON.stringify(args), 'OWNED_SCOPE_GATE_REQUIRED');
}

function modeEvidence(entry) {
  if (entry === '--owned-followup-viewport-close') {
    return { diagnosticOnly: true, originalFailureSha256: viewportFollowup.failureSha };
  }
  if (entry === '--owned-recover-full-results') return { recovery: fullRecovery };
  if (isDeltaEntry(entry)) return { mode: deltaMode, reuse: deltaReuse,
    ...(entry === deltaFollowupEntry && { continuation: deltaMetricContinuation }),
    ...(entry === sourceFollowupEntry && { sourceContinuation, cookieRecovery: sourceCookieRecovery }) };
  return {};
}

async function ownedChild(filename, requestSha, scratch, signal, entry) {
  verifyOwnedGate(filename, requestSha, scratch, entry);
  const input = loadBoundInput(filename, requestSha, entry);
  const output = liveOutput(entry, filename, requestSha, input.request);
  const diagnosticOnly = entry === '--owned-followup-viewport-close';
  const delta = isDeltaEntry(entry);
  const sourceFollowup = entry === sourceFollowupEntry;
  const binding = modeEvidence(entry);
  if (entry !== '--owned-child') {
    requireThat(fs.realpathSync(output) === output && fs.lstatSync(output).isDirectory(),
      delta ? 'DELTA_OUTPUT_SCOPE' : diagnosticOnly ? 'VIEWPORT_FOLLOWUP_OUTPUT_SCOPE' : 'FULL_RECOVERY_OUTPUT_SCOPE');
    const start = parseJson(physicalRead(output + '/frontend-result-live-start.json', 8192));
    const validMode = diagnosticOnly ? start.originalFailureSha256 === binding.originalFailureSha256 &&
      start.diagnosticOnly === true : delta ? start.mode === deltaMode && same(start.reuse, deltaReuse) &&
      same(start.candidate, deltaCandidate) && same(start.installation, input.request.installation) &&
      (!sourceFollowup || same(start.sourceContinuation, sourceContinuation) && same(start.cookieRecovery, sourceCookieRecovery)) :
      same(start.recovery, binding.recovery);
    requireThat(start.requestSha256 === requestSha && validMode,
      delta ? 'DELTA_START_DRIFT' : diagnosticOnly ? 'VIEWPORT_FOLLOWUP_START_DRIFT' : 'FULL_RECOVERY_START_DRIFT');
  }
  const report = { ...template(requestSha), candidate: candidateFor(input.request), ...binding };
  if (binding.recovery || delta) report.reminders = [];
  if (delta) {
    Object.assign(report, { installation: input.request.installation, historyLists: [], metricImages: [],
      performanceViews: [], requestCounts: [] });
    report.steps.account = { status: 'blocked', evidence: sourceFollowup ?
      '只读会话仅用于研究历史身份与无账户能力状态，真实账户 grant 和事实未验' :
      '真实会话、账户授权和事实范围在本次差量范围之外' };
    if (sourceFollowup) for (const key of reusedSourceSteps) {
      report.steps[key] = { status: 'reused', evidence: '同一 088 安装的前次三宽现场收据 ' + sourceContinuation.resultSha256 };
    }
  }
  if (diagnosticOnly) {
    report.gaps.push('本次跟进仅诊断首个 1440 视口及关闭。三宽和 A/B 验收尚未执行。');
  }
  const life = servedLifecycle({ journeyMs: 210_000, closeMs: 7000 });
  const stop = () => life.fail('operator_cancel', fault('LIVE_CANCELLED'));
  if (signal.aborted) stop();
  else signal.addEventListener('abort', stop, { once: true });
  try {
    const links = await life.run('cold_index_and_assets', () => readStaticIndex(input, life.signal, true));
    report.real = true;
    report.steps.static = { status: 'passed', evidence: report.candidate.indexSha256 + ' · ' + links.length + ' 个引用资产' };
    if (!sourceFollowup) {
      const read = await life.run('actual_api_health', () => getActual(apiOrigin + health, 64 * 1024, input, life.signal));
      requireThat(read.status === 200 && read.headers.get('access-control-allow-origin') === frontendOrigin &&
        typeof parseJson(read.bytes, 'INCOMPATIBLE_API_HEALTH')?.status === 'string', 'ACTUAL_API_HEALTH_OR_CORS_UNAVAILABLE', true);
      report.steps.api = { status: 'blocked', evidence: '4000 健康与同源许可已读，待核历史详情' };
    }
    // The viewport helper owns context → connection → process release. Waiting
    // directly prevents an outer abort race from also running finish concurrently.
    await liveBrowser(input, report, life, output, diagnosticOnly);
    await life.run('post_browser_index_identity', () => readStaticIndex(input, life.signal));
    if (sourceFollowup) {
      const sessions = report.performanceViews.map(row => row.session);
      const issued = sessions.length === widths.length && sessions.every(row => row.requests === 1 && row.status === 'passed');
      report.steps.session = { status: issued ? 'passed' : 'blocked',
        evidence: issued ? '三宽均消费服务端原只读会话，单次签发，仅 research-history:read' : '至少一宽未确认正常只读会话签发' };
      const observed = issued && report.performanceViews.every(row => row.visits.length === 2 && row.visits.every(sourceVisitPassed));
      report.steps.source = { status: observed ? 'passed' : 'blocked',
        evidence: observed ? '三宽均通过原会话读到真实能力状态并与页面核对' : '会话或能力读取未达到成功终态，具体 HTTP 状态见各宽证据' };
      if (!observed) report.gaps.push('来源状态接续存在现场缺口，保留当前 HTTP 终态与复用证据。');
      report.status = observed ? 'passed' : 'blocked';
    } else if (delta) {
      const probe = await life.run('anonymous_performance_capabilities', () =>
        getActual(frontendOrigin + performanceCapabilities, 64 * 1024, input, life.signal));
      const { httpStatus, state, sha256 } = inspectPerformanceCapabilities(probe.status, probe.bytes);
      report.anonymousCapabilities = { httpStatus, state, sha256 };
      const observed = report.performanceViews.every(row => row.visits.every(visit =>
        ['missing_source', 'supported'].includes(visit.state)));
      report.steps.source = { status: observed ? 'passed' : 'blocked',
        evidence: (observed ? '实际页面能力来源状态已对照' : '页面会话／能力缺口，未证实页面读取到已获准来源') +
          ' · 独立匿名探针 HTTP ' + httpStatus + ' / ' + state };
      if (!observed) report.gaps.push('本次未建立额外会话。实仓页面挂载和离开已观察，实际账户来源读回仍为 BLOCKED。');
      report.status = observed ? 'passed' : 'blocked';
    } else {
      report.status = !diagnosticOnly && report.steps.race?.status === 'passed' ? 'passed' : 'blocked';
    }
  } catch (error) {
    const cause = life.primary ?? error;
    report.status = observedStatus(cause, signal);
    report.primary = safeCode(cause);
    report.gaps.push(gapsByCode[report.primary] ?? report.primary);
    life.fail('live_verification', cause);
  } finally {
    await life.finish();
    signal.removeEventListener('abort', stop);
    report.browserCleanup = life.cleanup.map(({ step, acquisition, status, closeKind, closeError, ownedExitConfirmed }) =>
      ({ step, acquisition, status, closeKind, closeError: closeError === undefined ? undefined : closeErrorSummary(closeError), ownedExitConfirmed }));
    report.browserCleanupVerified = report.browserCleanup.every(row => row.status === 'passed' ||
      (row.status === 'no_handle_returned' && row.acquisition === 'rejected')) &&
      report.browserProcesses.every(({ process }) => !process.persistenceErrors.length && process.exit?.code === 0 && process.exit.signal === null);
    if (!report.browserCleanupVerified) {
      report.status = 'failed';
      report.gaps.push('浏览器资源关闭未证实。');
    }
    report.diagnostic = life.diagnostic;
    save(output + '/frontend-result-live-child.json', report);
    console.log(JSON.stringify({ status: report.status, verifiedWidths: report.images.map(row => row.width),
      primary: report.primary ?? null, browserCleanupVerified: report.browserCleanupVerified }));
  }
  return report.status === 'failed' || report.status === 'timeout' ? 1 : 0;
}

async function parent(filename, requestSha, signal, entry) {
  requireThat(path.isAbsolute(filename) && isSha(requestSha), 'FIXED_LIVE_REQUEST_ARGS');
  const input = loadBoundInput(filename, requestSha, entry);
  const delta = isDeltaEntry(entry);
  const sourceFollowup = entry === sourceFollowupEntry;
  const selected = candidateFor(input.request);
  const out = liveOutput(entry, filename, requestSha, input.request);
  assertLiveOutputAvailable(entry, out);
  // Fail closed on the actual 077/stale index before creating output or starting Chromium.
  if (!delta) await readStaticIndex(input, signal);
  signal.throwIfAborted();
  const scratch = fs.mkdtempSync(scratchRoot + '/frontend-result-live-');
  if (entry !== '--owned-child') fs.mkdirSync(out, { mode: 0o700 });
  const binding = modeEvidence(entry);
  save(out + '/frontend-result-live-start.json', { requestSha256: requestSha, candidate: selected,
    stage: delta ? 'installation_proof_bound' : 'index_preflight_passed', ...binding,
    ...(delta && { installation: input.request.installation }) });
  let scope, report = { ...template(requestSha), candidate: selected, ...binding };
  if (delta) {
    report.installation = input.request.installation;
    report.steps.account = { status: 'blocked', evidence: '真实账户事实未授权验证' };
  }
  try {
    scope = await runOwnedVerification({
      entry: self, args: [entry, filename, requestSha, scratch], cwd: native, out: scratch, signal,
    });
    const evidence = [
      ['scope-result.json', 'frontend-result-live-scope.json', 512 * 1024],
      ['stdout.log', 'frontend-result-live-stdout.log', 1024 * 1024],
      ['stderr.log', 'frontend-result-live-stderr.log', 1024 * 1024],
    ];
    for (const [from, to, size] of evidence) {
      if (fs.lstatSync(scratch + '/' + from, { throwIfNoEntry: false })) exclusive(out + '/' + to, physicalRead(scratch + '/' + from, size));
    }
    const child = out + '/frontend-result-live-child.json';
    if (fs.lstatSync(child, { throwIfNoEntry: false })) {
      const observed = parseJson(physicalRead(child, 128 * 1024));
      requireThat(observed.requestSha256 === requestSha && same(observed.candidate, selected) &&
        (!binding.recovery || same(observed.recovery, binding.recovery)) &&
        (!sourceFollowup || same(observed.sourceContinuation, sourceContinuation) && same(observed.cookieRecovery, sourceCookieRecovery)) &&
        (!delta || observed.mode === deltaMode && same(observed.reuse, deltaReuse) &&
          same(observed.installation, input.request.installation)), 'LIVE_CHILD_RECEIPT_DRIFT');
      report = observed;
    }
    const fullJourney = report.status === 'passed' || delta && report.steps.performance?.status === 'passed' &&
      report.status === 'blocked';
    const verified = scope.cleanupVerified === true && report.browserCleanupVerified === true &&
      (!fullJourney || (scope.status === 'passed' && report.browserCleanup.length === 3 * widths.length &&
        report.browserCleanup.every(row => row.status === 'passed') &&
        (!(binding.recovery || delta) || recoveryCleanupPassed(scope, report))));
    report.steps.cleanup = { status: verified ? 'passed' : 'failed', evidence: '原监督器 · ' + (scope.primaryCode ?? scope.status) };
    report.supervisionLog = describeScopeLog(scope);
    if (signal.aborted) report.status = 'cancelled';
    else if (scope.status !== 'passed' && !['timeout', 'failed'].includes(report.status)) {
      report.status = 'failed';
      report.gaps.push(scope.primaryCode ?? 'LIVE_SCOPE_UNVERIFIED');
    }
    if (!verified && !signal.aborted && report.status !== 'timeout') report.status = 'failed';
    if ((binding.recovery || delta) && scope.monitorError) {
      report.primary = scope.primaryCode;
      report.gaps.push(scope.primaryCode);
    }
    report.images = report.images.filter(row => {
      if (!usableImage(row)) return false;
      try { return sha(physicalRead(out + '/' + row.file, 8 * 1024 * 1024)) === row.sha256; }
      catch { return false; }
    });
    if (!sourceFollowup && report.steps.images?.status === 'passed' && report.images.length !== 3) {
      report.steps.images = { status: 'failed', evidence: '截图文件缺失或哈希不一致' };
      report.status = 'failed';
    }
    if (delta) for (const [key, fileName] of [['metricImages', metricImageName], ['performanceViews', performanceImageName]]) {
      const kept = (report[key] ?? []).filter(row => {
        if (!usableDeltaImage(row, fileName)) return false;
        try { return sha(physicalRead(out + '/' + row.file, 8 * 1024 * 1024)) === row.sha256; }
        catch { return false; }
      });
      if (!(sourceFollowup && key === 'metricImages') && report.steps.images?.status === 'passed' &&
        !widths.every(width => kept.filter(row => row.width === width).length === 1)) {
        report.steps.images = { status: 'failed', evidence: '现场差量截图缺失或 SHA 不一致' };
        report.status = 'failed';
      }
      if (key === 'metricImages') report[key] = kept;
      else report[key] = (report[key] ?? []).map(row => kept.includes(row) ? row : { ...row, file: undefined, sha256: undefined });
    }
    report.failureImages = report.failureImages.filter(row => {
      if (!usableFailureImage(row)) return false;
      try { return sha(physicalRead(out + '/' + row.file, 8 * 1024 * 1024)) === row.sha256; } catch { return false; }
    });
  } catch (error) {
    report.status = observedStatus(error, signal);
    report.gaps.push(safeCode(error));
  }
  report.status = reportStatus(report);
  save(out + '/frontend-result-live.json', report);
  exclusive(out + '/frontend-result-live.html', renderLiveHtml(report));
  console.log(JSON.stringify({ status: report.status, requestSha256: requestSha, report: out + '/frontend-result-live.html',
    scopeCleanupVerified: scope?.cleanupVerified === true }));
  return report.status === 'passed' ? 0 : report.status === 'blocked' ? 2 : 1;
}

export function parseLiveEntry(argv) {
  const entry = publicEntries.get(argv[0]);
  if (argv.length === 3 && entry) {
    if (isDeltaEntry(entry)) {
      assertDeltaRequestPath(argv[1]);
      requireThat(isSha(argv[2]), 'FIXED_LIVE_REQUEST_ARGS');
    }
    if (entry === sourceFollowupEntry) requireThat(argv[2] === twoPageDeltaRequest.sourceRequestSha,
      'SOURCE_FOLLOWUP_REQUEST_REFUSED');
    if (entry === '--owned-recover-full-results') {
      requireThat(argv[1] === viewportFollowup.observation + '/frontend-result-live-request.json' &&
        argv[2] === viewportFollowup.requestSha, 'FULL_RECOVERY_REQUEST_REFUSED');
    }
    return { entry, owned: false };
  }
  if (argv.length === 4 && [...publicEntries.values()].includes(argv[0])) return { entry: argv[0], owned: true };
  throw fault('FIXED_LIVE_REQUEST_ARGS');
}

async function main(argv) {
  const controller = new AbortController();
  const stop = () => controller.abort(fault('LIVE_CANCELLED'));
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const { entry, owned } = parseLiveEntry(argv);
    return owned ? await ownedChild(argv[1], argv[2], argv[3], controller.signal, entry) :
      await parent(argv[1], argv[2], controller.signal, entry);
  } catch (error) {
    const status = observedStatus(error, controller.signal);
    console.error(JSON.stringify({ status, code: safeCode(error), resultWritten: false }));
    return status === 'blocked' ? 2 : 1;
  } finally {
    process.removeListener('SIGINT', stop);
    process.removeListener('SIGTERM', stop);
  }
}
if (process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url) {
  process.exitCode = await main(process.argv.slice(2));
}
