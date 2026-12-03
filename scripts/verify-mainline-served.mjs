import fs from 'node:fs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { bodyLimit, responseBudget, servedLifecycle, verifyBrowserToolchain, within } from './mainline-served-lifecycle.mjs';

const isolated = process.env.FAMS_RESEARCH_SANDBOX === 'mainline-integration-v1';
const explicitSc = process.argv[2] === '--sc';
let sc = explicitSc;
const repo = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
const target = '/mnt/c/workspace/financial-asset-manager';
const legacyAudit = `${repo}/docs/audits/platform-mainline-integration-2026-11-23`;
const scAudit = `${target}/docs/audits/platform-productization-2026-11-21`;
const studies = '/home/administrator/.local/share/fams-research';
const base = isolated ? 'http://127.0.0.1:4173' : 'http://127.0.0.1:3000';
const dependencies = isolated ? '/repo/dependencies' : `${studies}/imports/fip-two-strategy-toolchain/dependencies`;
const inputPath = 'docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const candidateJob = 'fams-mainline-integration-056';
const acceptanceSha256 = 'a7e58acec9f42cbfcc4e8b67c23ebcd48a03c1030a4ef0490a2a35e9c7c15495';

let build, inputManifest, out, planSha, buildManifestSha256, sourceIdentitySha256, receiptSha256;
let assertOwner = () => {};
const checks = [], gallery = [], requests = [], errors = [], resources = [], apiReads = [];
const environment = isolated ? 'isolated_candidate' : 'normal_frontend';
let browser, context, page, cdp, failed = null, phase = 'preflight', executionIdentity;
let n1 = false;
let hotObservation;
const journeyStarted = performance.now();
const n1Cases = [];
const pending = new Set();
const budgetMs = 90_000;
const closeMs = 5_000;
const lifecycle = servedLifecycle({ journeyMs: budgetMs, closeMs });
const { signal, cleanup } = lifecycle;
setMaxListeners(0, signal);
const bounded = (action, ms, label) => within(action, ms, label, signal);
const collectTransport = !isolated && explicitSc;
const transportLimit = 4096;
const transportEvents = [];
const transportNetwork = new Map();
const transportRequests = new WeakMap();
const transportBudgets = new WeakMap();
let transportSeq = 0, transportEventsDropped = 0, transportRequestSeq = 0;
let transportFirstConsoleError, transportFirstRecordError, transportFirstStopRequest, transportStop;

function transportEvent(kind, fields = {}) {
  if (!collectTransport) return null;
  const event = { seq: ++transportSeq, atMs: performance.now() - journeyStarted, phase, signalAborted: signal.aborted, kind, ...fields };
  if (transportEvents.length < transportLimit) transportEvents.push(event);
  else transportEventsDropped++;
  return event;
}

function netErrorCode(value) {
  return typeof value === 'string' ? value.match(/\bnet::ERR_[A-Z0-9_]{1,80}\b/)?.[0] ?? null : null;
}

function noteStopRequest(source) {
  const event = transportEvent('stop_requested', { source });
  transportFirstStopRequest ??= event;
}

const recordError = (message, source = 'driver') => {
  const event = transportEvent('record_error', { source, errorCode: netErrorCode(message) });
  transportFirstRecordError ??= event;
  errors.push(message);
  noteStopRequest(source);
  lifecycle.stop(new Error(message));
};
if (collectTransport) signal.addEventListener('abort', () => {
  transportStop = transportEvent('lifecycle_abort', { failed: lifecycle.primary !== null });
}, { once: true });

function write(name, value) {
  fs.writeFileSync(`${out}/${name}`, JSON.stringify(value, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}

function result(status) {
  return {
    status, environment, scope: sc ? 'S-C finite read-only frontend' : 'mainline finite read-only frontend', phase,
    n1Cases: n1Cases.map(item => ({ ...item, requests: requests.filter(row => row.phase === item.id) })),
    elapsedMs: performance.now() - journeyStarted, journeyBudgetMs: budgetMs, hotObservation: hotObservation ?? null,
    normalFrontendVerified: !isolated && status === 'passed', checks, gallery, resources, apiReads, requests, errors,
    failure: failed, cleanup, planSha256: planSha ?? null, publicationReceiptSha256: receiptSha256 ?? null,
    sourceDigest: build?.sourceDigest ?? null, sourceIdentitySha256: sourceIdentitySha256 ?? null,
    buildManifestSha256: buildManifestSha256 ?? null, inputManifestSha256: build?.inputManifestSha256 ?? null,
    runtimeSha256: build?.runtime?.sha256 ?? null, executionIdentity: executionIdentity ?? null,
    humanAcceptance: false, actualAccountPositive: 'blocked',
    actualSavedRunPositive: 'blocked', oldBusinessLive: 'not_requested',
    browserCloseVerified: cleanup.some(step => step.step === 'browser' && step.status === 'passed'),
    ...(collectTransport ? { transportEvents, transportEventLimit: transportLimit, transportEventsDropped,
      transportFirstConsoleError: transportFirstConsoleError ?? null, transportFirstRecordError: transportFirstRecordError ?? null,
      transportFirstStopRequest: transportFirstStopRequest ?? null, transportStop: transportStop ?? null } : {}),
  };
}

function observe(promise, label) {
  const tracked = promise.catch(error => { recordError(`${label}: ${error.message}`, label); });
  pending.add(tracked);
  void tracked.then(() => pending.delete(tracked));
  return tracked;
}

async function preflight() {
  if (isolated) {
    assert(!explicitSc || process.argv.length === 3, 'isolated --sc takes no live arguments');
    const sourceBytes = fs.readFileSync('/work/source-identity.json');
    const source = JSON.parse(sourceBytes);
    sc = explicitSc || source.mode === 'sc-ui';
    const output = sc ? '/work/results/sc-served' : '/work/results/served';
    fs.mkdirSync(output, { mode: 0o700 });
    out = output;
    const inputBytes = fs.readFileSync(`/repo/${inputPath}`);
    const buildBytes = fs.readFileSync('/work/results/normal-build-manifest.json');
    build = JSON.parse(buildBytes);
    buildManifestSha256 = hash(buildBytes);
    sourceIdentitySha256 = hash(sourceBytes);
    assert.equal(source.sourceDigest, build.sourceDigest);
    assert.equal(source.inputManifestSha256, build.inputManifestSha256);
    assert.equal(hash(inputBytes), build.inputManifestSha256);
    inputManifest = JSON.parse(inputBytes);
  } else {
    assert.equal(process.env.FAMS_MAINLINE_LIVE_CHECK, '669-v1');
    const args = process.argv.slice(sc ? 3 : 2);
    [planSha] = args;
    assert.equal(args.length, 1, 'expected one exact plan SHA-256');
    assert(digest(planSha), 'invalid plan SHA-256');
    const { assertProcessIdentity, listenerEvidence, readRegular } = await import('./mainline-publication-safety.mjs');
    if (sc) {
      const output = process.env.FAMS_MAINLINE_SERVED_OUT ?? '';
      const prefix = `${studies}/jobs/${candidateJob}/sc-normal-served.`;
      assert(output.startsWith(prefix) && /^[a-zA-Z0-9]{6}$/.test(output.slice(prefix.length)));
      assert.equal(fs.realpathSync(output), output);
      assert(fs.statSync(output).isDirectory());
      fs.closeSync(fs.openSync(`${output}/served-check-started`, 'wx', 0o600));
      out = output;
    }
    const audit = sc ? scAudit : legacyAudit;
    const prefix = sc ? 'SC_' : '';
    const suffix = sc ? '_20261201_ATTEMPT4' : '';
    const bytes = readRegular(`${audit}/${prefix}DEPLOYMENT_PLAN${suffix}.json`);
    assert.equal(hash(bytes), planSha, 'publication plan digest');
    const plan = JSON.parse(bytes);
    assert.match(plan.jobId, /^fams-mainline-integration-[0-9]{3}$/);
    const job = `${studies}/jobs/${plan.jobId}`;
    if (!sc) {
      if (process.env.FAMS_MAINLINE_SERVED_JOB) assert.equal(plan.jobId, process.env.FAMS_MAINLINE_SERVED_JOB);
      fs.mkdirSync(`${job}/normal-served`, { mode: 0o700 });
      out = `${job}/normal-served`;
    }
    const receiptBytes = readRegular(`${audit}/${prefix}DEPLOYMENT_RESULT${suffix}.json`);
    receiptSha256 = hash(receiptBytes);
    const receipt = JSON.parse(receiptBytes);
    assert.equal(receipt.planSha256, planSha);
    assert.equal(receipt.status, 'PUBLISHED_FINITE_READONLY_VERIFIED');
    assert(digest(plan.sourceDigest) && digest(plan.buildManifestSha256));
    assert.equal(receipt.sourceDigest, plan.sourceDigest);
    if (sc) {
      const toolPins = JSON.parse(process.env.FAMS_MAINLINE_SERVED_TOOL_PINS ?? 'null');
      assert(Array.isArray(toolPins) && toolPins.length === 4, 'verified execution tool pins required');
      for (const name of ['verify-mainline-served.mjs', 'run-mainline-served-check.sh', 'mainline-publication-safety.mjs',
        'mainline-served-lifecycle.mjs']) {
        const path = `${repo}/scripts/${name}`;
        const frozen = plan.toolPins.filter(pin => pin.path === path);
        const actual = { path, sha256: hash(readRegular(path)) };
        assert.equal(frozen.length, 1);
        assert.equal(frozen[0].sha256, actual.sha256);
        assert(toolPins.some(pin => pin.path === path && pin.sha256 === actual.sha256));
      }
      executionIdentity = { toolPins };
      executionIdentity.browserToolchain = await verifyBrowserToolchain(plan.browserToolchain, signal);
      const acceptedBytes = readRegular(`${scAudit}/SC_STABLE_CANDIDATE_ENGINEERING_ACCEPTANCE_20261201.json`);
      assert.equal(hash(acceptedBytes), acceptanceSha256);
      const { candidate } = JSON.parse(acceptedBytes);
      assert.equal(plan.jobId, candidateJob);
      for (const field of ['jobId', 'sourceDigest', 'buildManifestSha256']) {
        assert.equal(plan[field], candidate[field], `056 candidate ${field}`);
      }
      sourceIdentitySha256 = hash(readRegular(`${job}/source-identity.json`));
      assert.equal(sourceIdentitySha256, candidate.sourceIdentitySha256);
    }
    const buildBytes = readRegular(`${job}/results/normal-build-manifest.json`);
    buildManifestSha256 = hash(buildBytes);
    assert.equal(buildManifestSha256, plan.buildManifestSha256);
    build = JSON.parse(buildBytes);
    assert.equal(build.sourceDigest, plan.sourceDigest);
    if (!sc || Object.hasOwn(receipt, 'runtimeSha256')) assert.equal(receipt.runtimeSha256, build.runtime.sha256);
    if (!sc || Object.hasOwn(receipt, 'servedIndexSha256')) assert.equal(receipt.servedIndexSha256, build.indexSha256);
    const inputBytes = readRegular(`${repo}/${inputPath}`);
    assert.equal(hash(inputBytes), build.inputManifestSha256);
    inputManifest = JSON.parse(inputBytes);
    const frontend = receipt.newFrontendIdentity;
    assert(Number.isSafeInteger(frontend?.pid) && frontend.pid > 0);
    assert.match(frontend.startTime, /^[0-9]+$/);
    assert.equal(frontend.cwd, `${target}/frontend`);
    assert.deepEqual(frontend.command, [
      '/usr/bin/node', 'node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '3000', '--strictPort',
    ]);
    assertOwner = () => {
      if (sc) {
        for (const file of ['SC_ROLLBACK_IN_PROGRESS_20261201_ATTEMPT4.json', 'SC_ROLLBACK_RESULT_20261201_ATTEMPT4.json']) {
          assert(!fs.lstatSync(`${scAudit}/${file}`, { throwIfNoEntry: false }), `rollback state present: ${file}`);
        }
        const bootId = fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
        const networkNamespace = fs.readlinkSync('/proc/self/ns/net');
        assert.equal(plan.processes.bootId, bootId, 'publication boot identity');
        assert.equal(plan.processes.networkNamespace, networkNamespace, 'publication network identity');
        assert.equal(fs.readlinkSync(`/proc/${frontend.pid}/ns/net`), networkNamespace, 'frontend network identity');
        executionIdentity.platform = { bootId, networkNamespace, listener: '127.0.0.1:3000' };
      }
      assertProcessIdentity(frontend);
      const listeners = listenerEvidence(frontend.pid, 3000);
      if (sc) assert(listeners.length === 1 && listeners[0].table === 'tcp' && listeners[0].address === '0100007F:0BB8',
        'frontend listener must be exactly 127.0.0.1:3000');
      assert.equal(hash(readRegular(`${target}/frontend/dist/index.html`)), build.indexSha256);
      assert.equal(hash(readRegular(`${target}/frontend/platform-readonly/runtime.mjs`)), build.runtime.sha256);
    };
    assertOwner();
  }
  assert.equal(build.runtime.sourceDigest, build.sourceDigest);
  assert.equal(build.runtime.productionIndexImported, false);
  assert(digest(build.sourceDigest) && digest(build.runtime.sha256) && digest(build.indexSha256) && digest(build.guideSha256));
}

const history = '/api/v1/research-history';
const sessionPath = `${history}/session`;
const capabilityPath = '/api/v1/platform-performance/capabilities';
const historyEntries = [
  { strategy: 'permanent_portfolio', curveInput: 'pp-history.json', evidenceId: 'pp-acceptance-receipt', evidenceInput: 'pp-acceptance.md',
    versionId: 'legacy-pp-9a9efae15fc2', scenarioId: 'buy_and_hold', pointCount: 727 },
  { strategy: 'industry_etf_rotation_cn', curveInput: 'etf-history.json', evidenceId: 'etf-acceptance-receipt', evidenceInput: 'etf-acceptance.md',
    versionId: 'legacy-etf-55eeee0deede', scenarioId: 'adaptive_main_wave_rrg', pointCount: 728 },
];
const apiGets = new Set([history, capabilityPath, ...historyEntries.map(({ strategy }) => `${history}/${strategy}`)]);
const allowedPages = new Set(['/user-guide', '/strategy-research', '/strategy-research/history', '/backtest', '/actual-performance']);
const normalizePage = pathname => pathname.replace(/\/+$/, '').toLowerCase();
const assetHashes = new Map();
const requestReceipts = new WeakMap();
const responseReceipts = new WeakMap();
const bodyBudgets = new Map();
const unclaimedResponses = new Map();
const locks = ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed'];

function checkLocks(payload) {
  for (const lock of locks) assert.equal(payload.boundary?.[lock], false, `read-only boundary ${lock}`);
}

function recordUrl(value) {
  const { origin, pathname } = new URL(value);
  return { origin, path: pathname };
}

function transportUrl(value) {
  try {
    const { origin, path } = recordUrl(value);
    return { origin: origin.slice(0, 300), path: path.slice(0, 512) };
  } catch { return { origin: null, path: null }; }
}

function transportRequest(request, observedAt) {
  if (!collectTransport) return null;
  let identity = transportRequests.get(request);
  if (!identity) {
    let frameUrl;
    try { frameUrl = request.frame().url(); } catch { /* unresolved frame */ }
    identity = { pwRequestId: ++transportRequestSeq, framePathAtFirstObservation: transportUrl(frameUrl).path };
    transportRequests.set(request, identity);
    transportEvent('pw_request', { ...identity, observedAt, ...transportUrl(request.url()), method: request.method() });
  }
  return identity;
}

function noteNetworkRequest(event) {
  const { requestId: networkId, frameId, loaderId, request, timestamp, redirectResponse } = event;
  const identity = { frameId: frameId ?? null, loaderId: loaderId || null };
  if (transportNetwork.size < transportLimit || transportNetwork.has(networkId)) transportNetwork.set(networkId, identity);
  transportEvent('network_request', { networkId, ...identity, method: request.method, ...transportUrl(request.url),
    timestamp, redirectStatus: redirectResponse?.status ?? null });
}

function noteNetworkResponse(event) {
  const { requestId: networkId, frameId, loaderId, response, timestamp } = event;
  transportEvent('network_response', { networkId, frameId: frameId ?? null, loaderId: loaderId || null,
    ...transportUrl(response.url), timestamp, status: response.status, protocol: response.protocol ?? null,
    fromDiskCache: response.fromDiskCache ?? null, fromPrefetchCache: response.fromPrefetchCache ?? null,
    fromServiceWorker: response.fromServiceWorker ?? null });
}

async function observedFetchSend(command, params) {
  const observed = { fetchId: params.requestId, command, reason: params.errorReason ?? null };
  transportEvent('fetch_command', observed);
  try {
    const result = await cdp.send(command, params);
    transportEvent('fetch_ack', observed);
    return result;
  } catch (error) {
    const message = typeof error?.message === 'string' ? error.message : '';
    const protocolError = message.match(/Invalid InterceptionId|Invalid requestId|Invalid parameters|Invalid state|Request is not paused|Target closed|Session closed|Target page, context or browser has been closed/i);
    transportEvent('fetch_command_error', { ...observed, errorName: error?.name ?? null,
      protocolError: protocolError?.[0] ?? null, errorCode: netErrorCode(message),
      protocolErrorCode: Number.isInteger(error?.code) ? error.code : null });
    throw error;
  }
}

const sendFetch = collectTransport ? observedFetchSend : (command, params) => cdp.send(command, params);

function expectResponse(method, pathname) {
  const response = page.waitForResponse(res => {
    const url = new URL(res.url());
    return url.origin === base && url.pathname === pathname && res.request().method() === method;
  }, { timeout: 8000 });
  // Navigation can fail before its parallel response wait is awaited.
  void response.catch(() => {});
  return response;
}

async function responseBody(response, label, kind = 'body') {
  assert.equal(response.status(), 200, `${label} response status`);
  const budget = responseReceipts.get(response);
  assert(budget, `${label}: response is missing its stream budget`);
  const observed = await bounded(() => budget.finished, 8000, label);
  assert(observed > 0 && observed <= bodyLimit, `${label}: no complete bounded body observed`);
  const bytes = await bounded(() => response.body(), 8000, label);
  assert.equal(bytes.byteLength, observed, `${label}: returned body differs from observed size`);
  if (kind !== 'json') return bytes;
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error(`${label}: invalid JSON`); }
}

async function visit(route) {
  signal.throwIfAborted();
  const html = await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded', timeout: 8000 });
  assert(html && !html.request().redirectedFrom(), 'direct HTML response required');
  assert.equal(hash(await responseBody(html, 'served HTML')), build.indexSha256, 'served HTML identity');
}

async function screenshot(file, details) {
  signal.throwIfAborted();
  assert(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth + 1), 'root overflow');
  const bytes = await page.screenshot({ timeout: 5000, animations: 'disabled' });
  signal.throwIfAborted();
  fs.writeFileSync(`${out}/${file}`, bytes, { flag: 'wx', mode: 0o600 });
  gallery.push({ screenshot: file, sha256: hash(bytes), ...details });
}

async function enter(locator) {
  signal.throwIfAborted();
  await locator.focus();
  assert(await locator.evaluate(node => document.activeElement === node), 'control cannot receive keyboard focus');
  signal.throwIfAborted();
  await page.keyboard.press('Enter');
}

async function paint() {
  signal.throwIfAborted();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
}

async function configureBrowser() {
  if (sc) {
    for (const { strategy, evidenceId } of historyEntries) apiGets.add(`${history}/${strategy}/evidence/${evidenceId}`);
  }
  for (const row of build.artifacts) {
    assert.match(row.path, /^assets\/[A-Za-z0-9_.-]+$/);
    assert(digest(row.sha256) && !assetHashes.has(`/${row.path}`));
    assetHashes.set(`/${row.path}`, row.sha256);
  }
  assetHashes.set('/fams-user-guide.html', build.guideSha256);
  const downloadsPath = `${out}/.browser-downloads`;
  fs.mkdirSync(downloadsPath, { mode: 0o700 });
  const { chromium } = await import(`${dependencies}/playwright-core/index.mjs`);
  browser = await lifecycle.acquire('browser', () => chromium.launch({
    executablePath: `${dependencies}/browser/headless_shell`, downloadsPath, headless: true, timeout: 15_000,
    args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1',
      '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'],
  }));
  context = await lifecycle.acquire('context', () => browser.newContext({
    viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: true,
  }));
  signal.throwIfAborted();
  await context.route('**/*', route => observe(handleRequest(route), 'REQUEST_GUARD'));
  await context.routeWebSocket('**/*', socket => {
    recordError('FORBIDDEN_WEBSOCKET');
    observe(socket.close(), 'WEBSOCKET_CLOSE');
  });
  signal.throwIfAborted();
  page = await context.newPage();
  context.on('page', popup => observe(popup.close().then(() => {
    throw new Error('unexpected additional page');
  }), 'BROWSER_PAGE'));
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => recordError(error.message, 'pageerror'));
  page.on('console', message => {
    if (message.type() !== 'error') return;
    const text = message.text();
    if (collectTransport) {
      const entry = transportEvent('console_error', { ...transportUrl(message.location().url), errorCode: netErrorCode(text) });
      transportFirstConsoleError ??= entry;
    }
    recordError(text, 'console');
  });
  signal.throwIfAborted();
  cdp = await context.newCDPSession(page);
  if (collectTransport) {
    cdp.on('Network.requestWillBeSent', noteNetworkRequest);
    cdp.on('Network.responseReceived', noteNetworkResponse);
    cdp.on('Network.requestServedFromCache', event => transportEvent('network_served_from_cache', {
      networkId: event.requestId, ...transportNetwork.get(event.requestId),
    }));
  }
  cdp.on('Network.dataReceived', event => bodyBudgets.get(event.requestId)?.chunk(event.dataLength));
  cdp.on('Network.loadingFinished', event => {
    if (collectTransport) transportEvent('network_finished', { networkId: event.requestId, ...transportNetwork.get(event.requestId),
      timestamp: event.timestamp, encodedDataLength: event.encodedDataLength });
    bodyBudgets.get(event.requestId)?.end();
    bodyBudgets.delete(event.requestId);
  });
  cdp.on('Network.loadingFailed', event => {
    if (collectTransport) transportEvent('network_failed', { networkId: event.requestId, ...transportNetwork.get(event.requestId),
      timestamp: event.timestamp, resourceType: event.type,
      errorText: typeof event.errorText === 'string' && /^net::[A-Z0-9_]{1,100}$/.test(event.errorText) ? event.errorText : null,
      canceled: event.canceled ?? null, blockedReason: event.blockedReason ?? null, corsError: event.corsErrorStatus?.corsError ?? null });
    bodyBudgets.get(event.requestId)?.fail(new Error('response stream was interrupted'));
    bodyBudgets.delete(event.requestId);
  });
  await cdp.send('Network.enable', { maxResourceBufferSize: bodyLimit, maxTotalBufferSize: 2 * bodyLimit });
  // The context allowlist covers pages, frames and methods. The response-stage guard
  // stops redirects before Playwright can follow them without reapplying the allowlist.
  cdp.on('Fetch.requestPaused', event => observe(handleResponse(event), 'RESPONSE_GUARD'));
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] });
}

async function handleResponse({ requestId, networkId, frameId, request, responseHeaders, responseStatusCode, responseErrorReason }) {
  if (collectTransport) transportEvent('fetch_pause', { fetchId: requestId, networkId: networkId ?? null,
    frameId: frameId ?? transportNetwork.get(networkId)?.frameId ?? null, loaderId: transportNetwork.get(networkId)?.loaderId ?? null,
    method: request.method, ...transportUrl(request.url), status: responseStatusCode ?? null, responseErrorReason: responseErrorReason ?? null });
  if (signal.aborted) {
    await sendFetch('Fetch.failRequest', { requestId, errorReason: 'Aborted' });
    return;
  }
  if (Number.isInteger(responseStatusCode) && responseStatusCode >= 300 && responseStatusCode < 400) {
    const { origin, path: pathname } = recordUrl(request.url);
    const entry = requests.findLast(row => row.origin === origin && row.path === pathname
      && row.method === request.method && row.status === null);
    if (entry) entry.status = responseStatusCode;
    recordError(`FORBIDDEN_REDIRECT:${request.method}:${pathname}:${responseStatusCode}`);
    await sendFetch('Fetch.failRequest', { requestId, errorReason: 'BlockedByClient' });
    return;
  }
  if (responseErrorReason) {
    await sendFetch('Fetch.failRequest', { requestId, errorReason: responseErrorReason });
    return;
  }
  assert(networkId && !bodyBudgets.has(networkId), 'response track is missing or duplicated');
  const key = `${request.method} ${request.url}`;
  const budget = responseBudget({ ms: 8000, signal, onFailure: error => recordError(`RESPONSE_BODY: ${error.message}`) });
  bodyBudgets.set(networkId, budget);
  const waiting = unclaimedResponses.get(key) ?? [];
  waiting.push(budget);
  unclaimedResponses.set(key, waiting);
  if (collectTransport) {
    transportBudgets.set(budget, { networkId, fetchId: requestId });
    transportEvent('fifo_push', { networkId, fetchId: requestId, pendingForKey: waiting.length, ...transportUrl(request.url) });
  }
  const lengths = responseHeaders?.filter(header => header.name.toLowerCase() === 'content-length') ?? [];
  if (!budget.acceptLength(lengths.length > 1 ? 'duplicate' : lengths[0]?.value)) {
    await sendFetch('Fetch.failRequest', { requestId, errorReason: 'Aborted' });
    return;
  }
  await sendFetch('Fetch.continueResponse', { requestId });
}

async function handleRequest(route) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  const resourceType = request.resourceType();
  let frame;
  try { frame = request.frame(); }
  catch { /* A navigation with no owning frame is outside this journey. */ }
  const mainFrame = Boolean(frame && frame === page?.mainFrame());
  const localDocument = resourceType === 'document' && allowedPages.has(normalizePage(url.pathname));
  const allowedGet = phase === 'hot-navigation' ? url.pathname === history : apiGets.has(url.pathname);
  const api = !n1 && !url.search && (method === 'POST' && url.pathname === sessionPath && request.postData() === null
    || method === 'GET' && allowedGet);
  const allowed = !signal.aborted && mainFrame && url.origin === base
    && (api || method === 'GET' && (localDocument || !url.search && assetHashes.has(url.pathname)));
  const n1Owner = n1 && !localDocument && n1Cases.find(item => item.url === frame?.url());
  const entry = { ...recordUrl(request.url()), method, status: null, finished: false, allowed,
    phase: n1Owner?.id ?? phase, resourceType };
  if (collectTransport) {
    Object.assign(entry, transportRequest(request, 'route'));
    transportEvent('pw_route_decision', { pwRequestId: entry.pwRequestId, ...transportUrl(request.url()), method, allowed });
  }
  requests.push(entry);
  requestReceipts.set(request, entry);
  if (!allowed) {
    recordError(`FORBIDDEN_REQUEST:${method}:${entry.origin}${entry.path}`);
    await route.abort('blockedbyclient');
    return;
  }
  await route.continue();
}

async function drainRequests(label) {
  const deadline = performance.now() + 3000;
  let count = -1;
  let quietSince = performance.now();
  while (performance.now() < deadline) {
    signal.throwIfAborted();
    if (count !== requests.length || pending.size || bodyBudgets.size || requests.some(row => !row.finished)) {
      count = requests.length;
      quietSince = performance.now();
    }
    if (performance.now() - quietSince >= 300) return;
    await delay(25, undefined, { signal });
  }
  throw new Error(`${label}: requests did not drain before the phase deadline`);
}

async function hotNavigation() {
  signal.throwIfAborted();
  phase = 'hot-navigation';
  hotObservation = { startedAtJourneyMs: performance.now() - journeyStarted, warmupCompleted: 0, durations: [], p95Ms: null };
  const start = requests.length;
  await visit('/user-guide');
  await page.getByTestId('user-guide-page').waitFor();
  const steps = [
    { node: 'strategy-research', path: '/strategy-research', testId: 'research-history-strategy-item' },
    { node: 'strategy-backtest', path: '/backtest', testId: 'backtest-view-selection' },
    { path: '/user-guide', testId: 'user-guide-page' },
  ];
  const { durations } = hotObservation;
  for (let index = 0; index < 33; index++) {
    signal.throwIfAborted();
    const step = steps[index % steps.length];
    const started = performance.now();
    if (step.node) await page.locator(`[data-flow-node="${step.node}"]`).click();
    else await page.getByRole('menuitem').filter({ hasText: '使用说明' }).click();
    await page.waitForFunction(expected => location.pathname === expected, step.path);
    const ready = page.getByTestId(step.testId);
    await ready.first().waitFor();
    if (step.node === 'strategy-research') assert.equal(await ready.count(), 5);
    if (index >= steps.length) durations.push({ path: step.path, ms: performance.now() - started });
    else hotObservation.warmupCompleted++;
  }
  await drainRequests('hot navigation');
  const receipts = requests.slice(start);
  const api = receipts.filter(row => row.path.startsWith('/api/'));
  const sorted = durations.map(row => row.ms).sort((a, b) => a - b);
  const p95Ms = sorted[Math.ceil(sorted.length * 0.95) - 1];
  hotObservation.p95Ms = p95Ms;
  assert.equal(durations.length, 30);
  assert(p95Ms <= 1000, `readonly hot navigation p95 ${p95Ms}ms exceeds 1000ms`);
  assert.equal(receipts.filter(row => row.resourceType === 'document').length, 1, 'hot routes reloaded the document');
  assert(receipts.every(row => row.allowed && row.status === 200));
  assert(api.every(row => row.method === 'POST' && row.path === sessionPath || row.method === 'GET' && row.path === history),
    'hot routes made an API request outside session/catalog');
  checks.push({ id: 'served-hot-readonly-navigation', status: 'passed', warmup: 3, durations, p95Ms, budgetMs: 1000,
    documentLoads: 1, taskRequests: 0, api: api.map(({ method, path, status }) => ({ method, path, status })) });
}

async function verifyDownloadedFile(download, pin) {
  const file = await bounded(() => download.path(), 5000, 'download path');
  const directory = `${out}/.browser-downloads/`;
  assert(file.startsWith(directory) && fs.realpathSync(file) === file, 'download is outside its owned directory');
  const handle = await fs.promises.open(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  const digest = crypto.createHash('sha256');
  try {
    const stat = await handle.stat();
    assert(stat.isFile() && stat.size === pin.bytes && stat.size <= bodyLimit, 'download file size mismatch');
    const size = await bounded(async () => {
      const buffer = Buffer.alloc(64 * 1024);
      let total = 0;
      for (;;) {
        signal.throwIfAborted();
        const { bytesRead } = await handle.read(buffer, 0, buffer.length, total);
        if (!bytesRead) return total;
        total += bytesRead;
        assert(total <= pin.bytes, 'download exceeded sealed size');
        digest.update(buffer.subarray(0, bytesRead));
      }
    }, 5000, 'actual download bytes');
    assert.equal(size, pin.bytes);
    assert.equal(digest.digest('hex'), pin.sha256, 'actual download bytes differ from admitted evidence');
  } finally { await handle.close(); }
}

async function journey() {
  await preflight();
  signal.throwIfAborted();
  phase = 'browser-launch';
  await configureBrowser();
  signal.throwIfAborted();
  if (collectTransport) page.on('request', request => transportRequest(request, 'request_event'));
  page.on('requestfinished', request => {
    const entry = requestReceipts.get(request);
    if (entry) entry.finished = true;
    if (collectTransport) transportEvent('pw_finished', { ...transportRequest(request, 'finished'), ...transportUrl(request.url()) });
  });
  page.on('requestfailed', request => {
    const entry = requestReceipts.get(request);
    if (entry) {
      entry.finished = true;
      entry.error = request.failure()?.errorText ?? 'request failed';
    }
    if (collectTransport) transportEvent('pw_failed', { ...transportRequest(request, 'failed'), ...transportUrl(request.url()),
      errorText: netErrorCode(request.failure()?.errorText) });
  });
  page.on('response', response => {
    if (new URL(response.url()).origin !== base) return;
    const entry = requestReceipts.get(response.request());
    if (entry) entry.status = response.status();
    const { path: pathname } = recordUrl(response.url());
    const method = response.request().method();
    const key = `${method} ${response.url()}`;
    const waiting = unclaimedResponses.get(key);
    const budget = waiting?.shift();
    if (!waiting?.length) unclaimedResponses.delete(key);
    if (collectTransport) transportEvent('fifo_claim', { ...transportRequest(response.request(), 'response'), ...transportUrl(response.url()),
      status: response.status(), responseNetworkId: null, claimedBudget: budget ? transportBudgets.get(budget) ?? null : null });
    if (!budget || !entry) {
      recordError(`UNTRACKED_RESPONSE:${method}:${pathname}`);
      return;
    }
    responseReceipts.set(response, budget);
    if (assetHashes.has(pathname)) {
      observe(responseBody(response, 'asset body').then(bytes => {
        const sha256 = hash(bytes);
        assert.equal(sha256, assetHashes.get(pathname), `asset identity: ${pathname}`);
        resources.push({ path: pathname, sha256 });
      }), 'ASSET_IDENTITY');
    }
    if (apiGets.has(pathname) || pathname === sessionPath) {
      apiReads.push({ method, path: pathname, status: response.status(),
        runtimeSha256: response.headers()['x-fams-readonly-runtime-sha256'] ?? null });
    }
  });

  for (const { strategy, curveInput, evidenceId, evidenceInput, versionId, scenarioId, pointCount } of historyEntries) {
    signal.throwIfAborted();
    phase = `history-${strategy}`;
    assertOwner();
    const started = Date.now();
    const session = expectResponse('POST', sessionPath);
    const catalog = expectResponse('GET', history);
    const detail = expectResponse('GET', `${history}/${strategy}`);
    await visit(`/strategy-research/history?strategy=${strategy}`);
    const [ticket, directory, data] = await Promise.all([
      session.then(res => responseBody(res, 'read-only session', 'json')),
      catalog.then(res => responseBody(res, 'research directory', 'json')),
      detail.then(res => responseBody(res, 'strategy detail', 'json')),
    ]);
    assert(Number.isSafeInteger(ticket.generation) && ticket.generation > 0, 'read-only session generation required');
    checkLocks(ticket);
    checkLocks(directory);
    checkLocks(data);
    assert.equal(directory.inputs.manifestCrossCheck, 'matched');
    assert.equal(directory.strategies.length, 5);
    assert(directory.strategies.some(row => row.strategyKey === strategy));
    const inputIdentities = rows => rows.map(({ name, bytes, sha256 }) => [name, bytes, sha256]).sort();
    assert.deepEqual(inputIdentities(directory.inputs.files), inputIdentities(inputManifest.inputRows), 'catalog input identities');
    assert.equal(data.strategyKey, strategy);
    if (sc) {
      assert.equal(data.selectedVersionId, versionId, 'sealed version');
      assert.equal(data.selectedScenarioId, scenarioId, 'sealed scenario');
    }
    const input = inputManifest.inputRows.find(row => row.name === curveInput);
    const version = data.versions.find(row => row.versionId === data.selectedVersionId);
    assert(version && input && version.sourceDigest === input.sha256, 'history source digest mismatch');
    const chart = page.getByTestId('research-history-chart');
    await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="research-history-chart"]')?.__famsG1EChartsInstance));
    const coldChartMs = Date.now() - started;
    assert(coldChartMs <= 3000, `cold history chart ${coldChartMs}ms exceeds 3000ms`);
    await page.locator(`[data-testid="research-history-strategy-item"][data-strategy-key="${strategy}"][aria-current="page"]`).waitFor();
    const scenario = data.scenarios.find(row => row.scenarioId === data.selectedScenarioId);
    const rendered = await chart.evaluate(node => {
      const option = node.__famsG1EChartsInstance.getOption();
      return { dates: option.xAxis[0].data, values: option.series[0].data, drawdowns: option.series[1].data };
    });
    const points = scenario?.storedCurve;
    if (sc) assert.equal(points?.length, pointCount, 'sealed curve point count');
    assert(points?.length && rendered.dates.length === points.length && rendered.values.length === points.length,
      'ECharts point count does not match same-navigation API response');
    assert(points.every(({ date, value }, index) => rendered.dates[index] === date && rendered.values[index] === value),
      'ECharts points do not match same-navigation API response');
    assert(rendered.drawdowns.length === points.length && points.every(({ drawdown }, index) => rendered.drawdowns[index] === drawdown),
      'ECharts drawdowns do not match same-navigation API response');
    checks.push({ id: `served-${strategy}`, status: 'passed', points: points.length, coldChartMs,
      selectedVersionId: version.versionId, selectedScenarioId: scenario.scenarioId,
      sourceDigest: version.sourceDigest, sessionCatalogAndDetail: 'passed' });
    for (const width of [1440, 390, 768]) {
      await page.setViewportSize({ width, height: 1000 });
      await paint();
      await chart.scrollIntoViewIfNeeded();
      await screenshot(`${strategy}-${width}.png`, { strategy, width });
    }
    if (!sc) continue;
    phase = `evidence-${strategy}`;
    await page.setViewportSize({ width: 1440, height: 1000 });
    const evidence = expectResponse('GET', `${history}/${strategy}/evidence/${evidenceId}`);
    await enter(page.locator(`[data-testid="research-history-evidence-open"][data-evidence-id="${evidenceId}"][data-admitted="true"]`));
    const file = await responseBody(await evidence, 'admitted evidence', 'json');
    const pin = inputManifest.inputRows.find(row => row.name === evidenceInput);
    assert(pin && file.strategyKey === strategy && file.evidenceId === evidenceId && file.downloadedAs === 'inline',
      'admitted evidence identity mismatch');
    assert(file.kind === 'markdown' && typeof file.text === 'string' && file.sha256 === pin.sha256
      && file.bytes === pin.bytes && Buffer.byteLength(file.text) === pin.bytes && hash(file.text) === pin.sha256,
    'admitted evidence content digest mismatch');
    const viewer = page.getByTestId('research-history-evidence-viewer');
    await viewer.locator('.rh-evidence-viewer-title').filter({ hasText: file.title }).waitFor();
    const attachment = page.waitForEvent('download', { timeout: 8000 });
    void attachment.catch(() => {});
    const download = page.locator(`[data-evidence-id="${evidenceId}"]`).locator('..').locator('a[download]');
    await enter(download);
    const delivered = await attachment;
    assert.equal(delivered.suggestedFilename(), `${evidenceId}.txt`);
    assert.equal(new URL(delivered.url()).protocol, 'blob:');
    assert.equal(new URL(delivered.url()).origin, base);
    assert.equal(await bounded(() => delivered.failure(), 5000, 'admitted evidence download'), null);
    await verifyDownloadedFile(delivered, pin);
    await bounded(() => delivered.delete(), 5000, 'remove owned temporary attachment');
    checks.push({ id: `served-evidence-${strategy}`, status: 'passed', evidenceId, sha256: pin.sha256, keyboard: true,
      browserDownload: delivered.suggestedFilename(), browserDownloadBytes: pin.bytes, browserDownloadSha256: pin.sha256 });
  }

  phase = 'workflow';
  assertOwner();
  await page.setViewportSize({ width: 1440, height: 1000 });
  await visit('/user-guide');
  await page.getByTestId('user-guide-page').waitFor();
  await screenshot('user-guide-workflow.png', { width: 1440, journey: '使用说明及工作流' });
  const workflow = page.getByTestId('global-workflow-map');
  await workflow.scrollIntoViewIfNeeded();
  await enter(workflow.locator('[data-flow-node="strategy-backtest"]'));
  await page.getByTestId('backtest-view-selection').waitFor();
  assert.equal(new URL(page.url()).pathname, '/backtest');
  checks.push({ id: 'served-workflow-backtest-selection', status: 'passed', keyboard: true });
  await enter(page.getByTestId('backtest-view-open').filter({ hasText: '实仓绩效' }));
  await page.getByTestId('actual-performance-capability-missing').waitFor();
  assert.equal(await page.getByTestId('actual-performance-page').locator('canvas').count(), 0);
  await screenshot('actual-capability-missing.png', { width: 1440, journey: '实仓缺件而非零收益' });
  checks.push({ id: 'served-actual-unavailable-not-zero', status: 'passed', keyboard: true });

  if (sc) {
    await drainRequests('workflow');
    await hotNavigation();
    n1 = true;
  }
  for (const route of sc ? ['/backtest', '/BaCKTeST/'] : []) {
    for (const modes of ['mode=portfolio&mode=history', 'mode=history&mode=portfolio']) {
      signal.throwIfAborted();
      phase = `N1 ${route}?${modes}`;
      const n1Case = { id: phase, url: `${base}${route}?${modes}`, outcome: 'in_progress' };
      n1Cases.push(n1Case);
      await visit(`${route}?${modes}`);
      await page.getByTestId('legacy-backtest-scope-unavailable').getByText('回测模式只能指定一次').waitFor();
      await paint();
      await drainRequests('duplicate mode');
      assert.equal(await page.getByTestId('system-readiness-modal').isVisible(), false, 'readiness mask is visible');
      assert.equal(await page.locator([
        'portfolio-backtest-workspace', 'scenario-review-workspace', 'backtest-history-workspace',
        'backtest-view-selection', 'research-backtest-selection',
      ].map(id => `[data-testid="${id}"]`).join(',')).count(), 0, 'a backtest workspace was mounted');
      assert(requests.filter(row => row.phase === phase).every(row => row.allowed && (row.resourceType === 'document' || assetHashes.has(row.path))),
        'duplicate mode issued a non-document or non-asset request');
      n1Case.outcome = 'passed';
      checks.push({ id: 'served-n1-duplicate-mode-rejected', status: 'passed', route, modes,
        businessRequests: 0, workbenchMounted: false, readinessMaskVisible: false });
    }
  }

  phase = 'final-verification';
  await drainRequests('final verification');
  assert(resources.some(row => row.path.endsWith('.js')) && resources.some(row => row.path.endsWith('.css')),
    'served JS and CSS identity evidence is required');
  assert(apiReads.some(row => row.path === capabilityPath), 'capability response required');
  assert(apiReads.every(row => row.status === 200 && row.runtimeSha256 === build.runtime.sha256), 'read-only runtime response mismatch');
  assert(requests.every(row => row.allowed && row.status === 200), 'request allowlist or status failure');
  assert.deepEqual(errors, []);
  assertOwner();
}

let interruption = null;
for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(name, () => {
    interruption ??= { name, code };
    noteStopRequest(name);
    lifecycle.stop(new Error(`served journey interrupted by ${name}`));
  });
}

const hardDeadline = setTimeout(() => {
  failed ??= lifecycle.primary?.stack ?? 'served check hard deadline reached';
  try { if (out) write('served-selfcheck.json', { ...result('timeout'), interruption, hardDeadlineReached: true }); }
  finally { process.exit(124); }
}, budgetMs + 2 * closeMs + 2000);
try {
  await bounded(journey, budgetMs, 'served check');
} catch (error) {
  noteStopRequest('journey_catch');
  lifecycle.stop(error);
} finally {
  transportEvent('cleanup_begin');
  await lifecycle.finish();
  await lifecycle.waitForLate();
  transportEvent('cleanup_end');
  failed = lifecycle.primary?.stack ?? null;
  if (!failed && !isolated && sc) {
    try { assertOwner(); }
    catch (error) { failed = error.stack; }
  }
  const status = failed || errors.length || cleanup.some(step => step.status === 'failed') ? 'failed' : 'passed';
  try { if (out) write('served-selfcheck.json', { ...result(status), interruption }); }
  catch (error) {
    console.error(`EVIDENCE_WRITE: ${error.message}`);
    process.exitCode = interruption?.code ?? 1;
  }
  if (status === 'failed') {
    console.error(failed ?? 'served check failed during network or cleanup observation');
    if (errors.length) console.error(JSON.stringify(errors));
    if (cleanup.some(step => step.status === 'failed')) console.error(JSON.stringify(cleanup));
    process.exitCode = interruption?.code ?? 1;
  } else {
    console.log(`${checks.length} served checks passed (${environment}); human acceptance remains pending`);
  }
  // Failed client-side teardown still has a separate hard scope cleanup and receipt.
  clearTimeout(hardDeadline);
  if (process.exitCode && cleanup.some(step => step.status === 'failed')) process.exit(process.exitCode);
}
