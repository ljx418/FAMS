import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { setMaxListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { captureScProcesses } from './prepare-mainline-publication.mjs';
import { assertProcessIdentity, readRegular, sha256 } from './mainline-publication-safety.mjs';
import { bodyLimit, responseBudget, servedLifecycle, verifyBrowserToolchain, within } from './mainline-served-lifecycle.mjs';

const repo = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
const target = '/mnt/c/workspace/financial-asset-manager';
const audit = `${target}/docs/audits/platform-productization-2026-11-21`;
const jobId = 'fams-mainline-integration-056';
const job = `/home/administrator/.local/share/fams-research/jobs/${jobId}`;
const base = 'http://127.0.0.1:3000';
const probeFlag = process.argv[4];
const probeCommand = probeFlag === '--probe-continue-request' ? 'Fetch.continueRequest'
  : probeFlag === '--probe-continue-response' ? 'Fetch.continueResponse' : null;
const suffix = '_20261201_ATTEMPT4';
const pins = {
  plan: '91c4b306a2475a376d2e481bd9028bfcb122718edb6467bb6bde78452f9452a2',
  receipt: '86d484c8d79c4e11e2e7f62d5bb573cb7f24287997fc57db3676602381d010ca',
  build: '4baf6ed3ad1224afaef41cbeff6ed7d60a62a121868b1b7d8b41064e74d4530b',
  source: '531c66322db04f4708137949c1fb7aee1455a1e24ba7de18cbee4419b7d00e44',
  index: '551225143cd20467133d6fd5aff3a0a0dec1446350270a2fb7d9f9bb239ba334',
  runtime: '72c8e8be220dbdcc9dcf29d78ebc50721e065513cea317525875a8fb4f9ad92c',
  inputs: 'da268ef4c6d2e6c46d27cdbe4e6990b8fe3721afe95ce05edb28add2a0da415a',
  toolchain: '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417',
};
const catalog = '/api/v1/research-history';
const session = `${catalog}/session`;
const evidencePath = (key, id) => `${catalog}/${key}/evidence/${id}`;
const strategies = [
  {
    key: 'qqq_us_index_research', status: 'accepted_report_only', label: '已接受报告（只读）',
    blocker: 'RESEARCH_NOT_PROMOTED', limitation: /独立经济证据未合格/, evidence: [
      ['qqq-rb-total-report', 'qqq-rb-report.md', 'markdown'],
      ['qqq-rb-gate-b-acceptance', 'qqq-rb-acceptance.json', 'json'],
      ['qqq-rb-consolidated-review', 'qqq-rb-review.html', 'text'],
    ],
  },
  {
    key: 'dividend_low_vol_cn', status: 'handoff_not_started', label: '交接未启动',
    blocker: 'NO_ADMITTED_DAILY_SERIES', limitation: /逐日序列未准入/, evidence: [
      ['dividend-handoff-242', 'dividend-handoff.md', 'markdown'],
      ['dividend-handoff-manifest-243', 'dividend-handoff-manifest.json', 'json'],
    ],
  },
  {
    key: 'equity_leader_policy_cycle_cn', status: 'not_admitted', label: '未准入',
    blocker: 'RESEARCH_NOT_ADMITTED', acceptance: 'NOT_ADMITTED', limitation: /未获准选股、排名或行情结果/, evidence: [
      ['leader-admission-1458', 'leader-admission.md', 'markdown'],
    ],
  },
];
const docPath = key => `/strategy-research/history?strategy=${key}`;
const documents = new Set(strategies.map(({ key }) => base + docPath(key)));
const apiGets = new Set([catalog, ...strategies.flatMap(({ key, evidence }) =>
  [`${catalog}/${key}`, ...evidence.map(([id]) => evidencePath(key, id))])]);
const locks = ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed'];
const assetPins = new Map();
const inputPins = new Map();
const requests = [], errors = [], checks = [], resources = [];
const transport = [];
const byRequest = new WeakMap(), byResponse = new WeakMap();
const streams = new Map(), fifo = new Map(), pending = new Set();
const life = servedLifecycle({ journeyMs: 90_000, closeMs: 5000 });
const { signal } = life;
setMaxListeners(0, signal);
const bounded = (action, ms, label) => within(action, ms, label, signal);
const started = performance.now();
let plan, receipt, out, downloads, page, cdp, ownershipBefore, ownershipAfter, toolchain, interruption;
let phase = 'preflight';
let transportSeq = 0, transportDropped = 0;

function safeError(error) {
  return String(error?.message ?? error).split('\n')[0]
    .replace(/https?:\/\/[^\s"'<>]+/g, value => {
      try { const url = new URL(value); return url.origin + url.pathname; }
      catch { return '[url]'; }
    }).replace(/\?[^\s"'<>]+/g, '?[redacted]').slice(0, 360);
}

function transportEvent(kind, details) {
  const seq = ++transportSeq;
  if (transport.length < 4096) {
    transport.push({ kind, seq, phase, atMs: performance.now() - started, aborted: signal.aborted, ...details });
  } else transportDropped++;
}

function transportPath(value) {
  try { return new URL(value).pathname.slice(0, 512); }
  catch { return null; }
}

signal.addEventListener('abort', () => transportEvent('lifecycle_abort', { failed: life.primary !== null }), { once: true });

function fail(source, error) {
  const reason = safeError(error);
  errors.push({ phase, source, reason });
  life.stop(new Error(`${source}: ${reason}`));
}

function observe(source, operation) {
  const watched = operation.catch(error => { fail(source, error); });
  pending.add(watched);
  void watched.then(() => pending.delete(watched));
  return watched;
}

function pinned(file, pin) {
  const bytes = readRegular(file);
  assert(sha256(bytes) === pin, `pinned file changed: ${file}`);
  return bytes;
}

function owner() {
  for (const name of ['SC_ROLLBACK_IN_PROGRESS', 'SC_ROLLBACK_RESULT']) {
    assert(!fs.lstatSync(`${audit}/${name}${suffix}.json`, { throwIfNoEntry: false }), 'ATTEMPT4 rollback state present');
  }
  const { bootId, networkNamespace, states } = captureScProcesses({ only: ['frontend'] });
  assert.equal(bootId, plan.processes.bootId);
  assert.equal(networkNamespace, plan.processes.networkNamespace);
  const [frontend] = states;
  const expected = receipt.newFrontendIdentity;
  assert(states.length === 1 && frontend.name === 'frontend' && frontend.state === 'running');
  assert(frontend.pid === 1180417 && expected.pid === frontend.pid && frontend.identity.startTime === '2258828'
    && expected.startTime === frontend.identity.startTime, 'ATTEMPT4 frontend PID or start time changed');
  assert.deepEqual(frontend.identity.command, expected.command);
  assertProcessIdentity(expected);
  assert.equal(fs.readlinkSync(`/proc/${frontend.pid}/ns/net`), networkNamespace);
  assert(frontend.listeners.length === 1 && frontend.listeners[0].table === 'tcp'
    && frontend.listeners[0].address === '0100007F:0BB8' && frontend.listeners[0].heldByExpectedPid, 'normal frontend listener changed');
  pinned(`${target}/frontend/dist/index.html`, pins.index);
  pinned(`${target}/frontend/platform-readonly/runtime.mjs`, pins.runtime);
  return { bootId, networkNamespace, pid: frontend.pid, startTime: frontend.identity.startTime,
    argv: frontend.identity.command, listeners: frontend.listeners };
}

function preflight() {
  const args = process.argv.slice(2);
  assert((args.length === 2 || args.length === 3 && probeCommand) && args[0] === '--out' && path.dirname(args[1]) === job
    && /^sc-report-only-served\.[A-Za-z0-9_-]{1,80}$/.test(path.basename(args[1])), 'expected --out with a new sc-report-only-served directory under candidate056');
  assert.equal(fs.realpathSync(job), job);
  fs.mkdirSync(args[1], { mode: 0o700 });
  out = args[1];
  downloads = `${out}/.browser-downloads`;
  fs.mkdirSync(downloads, { mode: 0o700 });
  plan = JSON.parse(pinned(`${audit}/SC_DEPLOYMENT_PLAN${suffix}.json`, pins.plan));
  receipt = JSON.parse(pinned(`${audit}/SC_DEPLOYMENT_RESULT${suffix}.json`, pins.receipt));
  assert(receipt.status === 'PUBLISHED_FINITE_READONLY_VERIFIED' && receipt.planSha256 === pins.plan && plan.target === target);
  for (const document of [plan, receipt]) {
    assert(document.jobId === jobId && document.sourceDigest === pins.source && document.buildManifestSha256 === pins.build
      && document.runtimeSha256 === pins.runtime && document.inputManifestSha256 === pins.inputs
      && document.browserToolchain.manifestSha256 === pins.toolchain, 'ATTEMPT4 plan or receipt identity mismatch');
  }
  assert.equal(receipt.servedIndexSha256, pins.index);
  for (const name of ['prepare-mainline-publication.mjs', 'mainline-publication-safety.mjs', 'mainline-served-lifecycle.mjs']) {
    const file = `${repo}/scripts/${name}`;
    const matches = plan.toolPins.filter(row => row.path === file);
    assert.equal(matches.length, 1);
    pinned(file, matches[0].sha256);
  }
  const build = JSON.parse(pinned(`${job}/results/normal-build-manifest.json`, pins.build));
  assert(build.indexSha256 === pins.index && build.sourceDigest === pins.source && build.runtime.sha256 === pins.runtime
    && build.inputManifestSha256 === pins.inputs && build.artifacts.length === 56);
  for (const row of build.artifacts) {
    assert(/^assets\/[A-Za-z0-9_.-]+$/.test(row.path) && !assetPins.has('/' + row.path));
    assetPins.set('/' + row.path, row);
  }
  const input = 'docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json';
  const { inputRows } = JSON.parse(pinned(`${repo}/${input}`, pins.inputs));
  for (const { name, sha256, bytes } of inputRows) inputPins.set(name, { sha256, bytes });
  ownershipBefore = owner();
}

function note(method, url, transport) {
  const { origin, pathname } = new URL(url);
  const row = { id: requests.length + 1, phase, method, origin, path: pathname, transport, status: null, finished: false };
  requests.push(row);
  return row;
}

async function anonymousDenial() {
  const endpoint = evidencePath(strategies[0].key, strategies[0].evidence[0][0]);
  const row = note('GET', base + endpoint, 'anonymous-http');
  row.allowed = true;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(8000)]);
  try {
    const response = await fetch(base + endpoint, { method: 'GET', redirect: 'manual', credentials: 'omit', signal: deadline });
    row.status = response.status;
    row.runtimeSha256 = response.headers.get('x-fams-readonly-runtime-sha256');
    assert(response.status === 401 && row.runtimeSha256 === pins.runtime && response.body, 'anonymous evidence must return 401 from pinned runtime');
    let size = 0;
    const chunks = [];
    for await (const chunk of response.body) {
      size += chunk.byteLength;
      assert(size <= bodyLimit, 'anonymous response exceeds byte cap');
      chunks.push(chunk);
    }
    const rejection = parseJson(Buffer.concat(chunks), 'anonymous denial');
    assert(rejection.code === 'SESSION_REQUIRED' && !Object.hasOwn(rejection, 'text') && !Object.hasOwn(rejection, 'document'),
      'anonymous rejection must contain no evidence');
    checks.push({ id: 'anonymous-evidence-denied', requestId: row.id, status: 401, noText: true });
  } catch (error) {
    row.error = safeError(error);
    throw error;
  } finally { row.finished = true; }
}

function parseJson(bytes, label) {
  try { return JSON.parse(bytes.toString('utf8')); }
  catch { throw new Error(`${label}: invalid JSON`); }
}

async function routeRequest(route) {
  const request = route.request();
  const url = new URL(request.url());
  const method = request.method();
  let frame;
  try { frame = request.frame(); } catch { /* no proven main frame */ }
  const isDocument = request.resourceType() === 'document';
  const allowed = !signal.aborted && frame && frame === page?.mainFrame() && url.origin === base
    && (method === 'GET' && isDocument && documents.has(url.href)
      || !url.search && !isDocument && (method === 'GET' && (apiGets.has(url.pathname) || assetPins.has(url.pathname))
        || method === 'POST' && url.pathname === session && request.postData() === null));
  const row = note(method, url.href, 'browser');
  row.allowed = Boolean(allowed);
  row.resourceType = request.resourceType();
  byRequest.set(request, row);
  if (!allowed) {
    fail('request guard', `${method} ${url.origin}${url.pathname}`);
    await route.abort('blockedbyclient');
  } else await route.continue();
}

async function fetchCommand(command, requestId, networkId, reason = null) {
  const identity = { command, requestId, networkId: networkId ?? null, reason };
  transportEvent('fetch_command', identity);
  try {
    const result = await cdp.send(command, reason === null ? { requestId } : { requestId, errorReason: reason });
    transportEvent('fetch_ack', identity);
    return result;
  } catch (error) {
    transportEvent('fetch_command_error', { ...identity, error: safeError(error) });
    throw error;
  }
}

async function pauseResponse(event) {
  const { requestId, networkId, request, responseStatusCode, responseErrorReason } = event;
  transportEvent('response_pause', { requestId, networkId: networkId ?? null, path: transportPath(request.url),
    status: responseStatusCode ?? null, errorReason: responseErrorReason ?? null });
  if (signal.aborted) return fetchCommand('Fetch.failRequest', requestId, networkId, 'Aborted');
  if (responseStatusCode >= 300 && responseStatusCode < 400) {
    fail('response guard', 'redirect rejected');
    return fetchCommand('Fetch.failRequest', requestId, networkId, 'BlockedByClient');
  }
  if (responseErrorReason) return fetchCommand('Fetch.failRequest', requestId, networkId, responseErrorReason);
  assert(networkId && !streams.has(networkId), 'missing or duplicate response identity');
  const budget = responseBudget({ ms: 8000, signal, onFailure: error => fail('response budget', error) });
  streams.set(networkId, budget);
  const key = `${request.method} ${request.url}`;
  const queue = fifo.get(key) ?? [];
  queue.push(budget);
  fifo.set(key, queue);
  const lengths = event.responseHeaders?.filter(row => row.name.toLowerCase() === 'content-length') ?? [];
  if (!budget.acceptLength(lengths.length > 1 ? 'duplicate' : lengths[0]?.value)) {
    return fetchCommand('Fetch.failRequest', requestId, networkId, 'Aborted');
  }
  return fetchCommand(probeCommand ?? 'Fetch.continueResponse', requestId, networkId);
}

async function responseBytes(response, label) {
  assert.equal(response.status(), 200, `${label} status`);
  const stream = byResponse.get(response);
  assert(stream, `${label}: missing bounded response`);
  const observed = await bounded(() => stream.finished, 8000, label);
  assert(observed > 0 && observed <= bodyLimit, `${label}: empty or unbounded response`);
  const bytes = await bounded(() => response.body(), 8000, label);
  assert.equal(bytes.length, observed, `${label}: stream length`);
  return bytes;
}

function trackResponse(response) {
  const request = response.request();
  const key = `${request.method()} ${response.url()}`;
  const row = byRequest.get(request);
  const queue = fifo.get(key);
  const budget = queue?.shift();
  if (!queue?.length) fifo.delete(key);
  if (!row || !budget) { fail('response tracking', 'untracked browser response'); return; }
  byResponse.set(response, budget);
  row.status = response.status();
  if (apiGets.has(row.path) || row.path === session) {
    row.runtimeSha256 = response.headers()['x-fams-readonly-runtime-sha256'] ?? null;
    if (row.status !== 200 || row.runtimeSha256 !== pins.runtime) fail('read-only API identity', row.path);
  }
  const asset = assetPins.get(row.path);
  if (asset) observe('asset identity', responseBytes(response, row.path).then(bytes => {
    const sha = sha256(bytes);
    assert(bytes.length === asset.bytes && sha === asset.sha256, `served asset mismatch: ${row.path}`);
    resources.push({ requestId: row.id, path: row.path, bytes: bytes.length, sha256: sha });
  }));
}

async function browserPage() {
  const dependencies = `${plan.browserToolchain.root}/dependencies`;
  const { chromium } = await import(`${dependencies}/playwright-core/index.mjs`);
  const browser = await life.acquire('browser', () => chromium.launch({
    executablePath: `${dependencies}/browser/headless_shell`, downloadsPath: downloads, headless: true, timeout: 15000,
    args: ['--no-proxy-server', '--no-zygote', '--in-process-gpu', '--num-raster-threads=1',
      '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'],
  }));
  const context = await life.acquire('context', () => browser.newContext({
    viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: true,
  }));
  await context.route('**/*', route => observe('route', routeRequest(route)));
  await context.routeWebSocket('**/*', socket => {
    fail('socket guard', 'WebSocket refused');
    observe('socket close', socket.close());
  });
  signal.throwIfAborted();
  page = await context.newPage();
  context.on('page', popup => {
    fail('frame guard', 'unexpected additional page');
    observe('additional page close', popup.close());
  });
  page.setDefaultTimeout(8000);
  page.on('pageerror', error => fail('page', error.name));
  page.on('console', message => {
    if (message.type() === 'error') fail('console', message.text().match(/net::ERR_[A-Z0-9_]+/)?.[0] ?? 'console error');
  });
  page.on('requestfinished', request => {
    const row = byRequest.get(request);
    if (row) row.finished = true;
  });
  page.on('requestfailed', request => {
    const row = byRequest.get(request);
    if (row) Object.assign(row, { finished: true, error: safeError(request.failure()?.errorText ?? 'request failed') });
  });
  page.on('response', trackResponse);
  cdp = await context.newCDPSession(page);
  cdp.on('Network.requestWillBeSent', event => transportEvent('network_request', {
    networkId: event.requestId, frameId: event.frameId ?? null, loaderId: event.loaderId || null,
    method: event.request.method, path: transportPath(event.request.url), timestamp: event.timestamp,
  }));
  cdp.on('Network.responseReceived', event => transportEvent('network_response', {
    networkId: event.requestId, frameId: event.frameId ?? null, loaderId: event.loaderId || null,
    status: event.response.status, protocol: event.response.protocol ?? null, timestamp: event.timestamp,
  }));
  cdp.on('Network.dataReceived', event => streams.get(event.requestId)?.chunk(event.dataLength));
  cdp.on('Network.loadingFinished', event => {
    transportEvent('network_finished', { networkId: event.requestId, timestamp: event.timestamp });
    streams.get(event.requestId)?.end();
    streams.delete(event.requestId);
  });
  cdp.on('Network.loadingFailed', event => {
    transportEvent('network_failed', { networkId: event.requestId, errorText: safeError(event.errorText),
      canceled: event.canceled ?? null, blockedReason: event.blockedReason ?? null, cors: event.corsErrorStatus?.corsError ?? null,
      timestamp: event.timestamp });
    streams.get(event.requestId)?.fail(new Error('response stream was interrupted'));
    streams.delete(event.requestId);
  });
  await cdp.send('Network.enable', { maxResourceBufferSize: bodyLimit, maxTotalBufferSize: 2 * bodyLimit });
  cdp.on('Fetch.requestPaused', event => observe('response guard', pauseResponse(event)));
  await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] });
}

function expect(method, endpoint) {
  const response = page.waitForResponse(item => item.request().method() === method && item.url() === base + endpoint, { timeout: 8000 });
  void response.catch(() => {});
  return response;
}

async function api(response, label) {
  assert.equal(response.headers()['x-fams-readonly-runtime-sha256'], pins.runtime);
  return parseJson(await responseBytes(response, label), label);
}

function checkLocks(payload) {
  for (const key of locks) assert(payload.boundary?.[key] === false, `execution boundary: ${key}`);
}

function evidenceText(payload, strategy, id, kind, pin) {
  assert(payload.strategyKey === strategy && payload.evidenceId === id && payload.kind === kind && payload.downloadedAs === 'inline'
    && payload.bytes === pin.bytes && payload.sha256 === pin.sha256, `evidence identity: ${id}`);
  assert(typeof payload.text === 'string' && payload.text.trim().length > 0);
  const projection = { bytes: Buffer.byteLength(payload.text), sha256: sha256(payload.text) };
  if (kind === 'text') {
    assert(payload.sanitized === true && payload.document === null && payload.mediaType === 'text/plain; charset=utf-8',
      'HTML evidence must be a sanitized plain text projection');
  } else {
    assert(payload.sanitized === false && projection.bytes === pin.bytes && projection.sha256 === pin.sha256,
      `raw evidence bytes differ: ${id}`);
  }
  return projection;
}

async function verifyAttachment(download, id, projection) {
  assert(download.suggestedFilename() === `${id}.txt` && new URL(download.url()).protocol === 'blob:'
    && new URL(download.url()).origin === base, 'unexpected download identity');
  assert.equal(await bounded(() => download.failure(), 5000, 'download completion'), null);
  const filename = await bounded(() => download.path(), 5000, 'download path');
  assert(path.dirname(filename) === downloads && fs.realpathSync(filename) === filename, 'download escapes owned directory');
  const stat = fs.lstatSync(filename);
  assert(stat.isFile() && stat.size === projection.bytes && stat.size <= bodyLimit, 'download length outside verified projection');
  const bytes = readRegular(filename);
  assert(bytes.length > 0 && bytes.length === projection.bytes && sha256(bytes) === projection.sha256, 'actual attachment differs from same-click API text');
  await bounded(() => download.delete(), 5000, 'delete owned attachment');
  return { name: download.suggestedFilename(), ...projection };
}

async function checkEvidence(detail, strategy, [id, source, kind]) {
  phase = `evidence:${id}`;
  const pin = inputPins.get(source);
  const refs = detail.evidence.filter(row => row.evidenceId === id);
  assert(pin && refs.length === 1 && refs[0].admitted === true && refs[0].sourceName === source && refs[0].kind === kind
    && refs[0].sha256 === pin.sha256 && refs[0].bytes === pin.bytes, `admission identity: ${id}`);
  const button = page.locator(`[data-testid="research-history-evidence-open"][data-evidence-id="${id}"][data-admitted="true"]`);
  const endpoint = evidencePath(strategy, id);
  const viewResponse = expect('GET', endpoint);
  await button.click();
  const opened = await viewResponse;
  const payload = await api(opened, id);
  const projection = evidenceText(payload, strategy, id, kind, pin);
  const viewer = page.getByTestId('research-history-evidence-viewer');
  await viewer.locator('.rh-evidence-viewer-title').filter({ hasText: payload.title }).waitFor();
  assert(await viewer.evaluate((element, { kind, text, title }) => {
    const content = element.querySelector(kind === 'markdown' ? '.rh-document' : '.rh-evidence-text');
    return element.querySelector('.rh-evidence-viewer-title')?.textContent === title && Boolean(content?.textContent?.trim())
      && (kind === 'markdown' || content.textContent === text)
      && !element.querySelector('script,iframe,frame,form,object,embed,link,base,meta,a[href],img[src],audio[src],video[src],source[src]')
      && ![...element.querySelectorAll('*')].some(node => [...node.attributes].some(attr => /^on/i.test(attr.name)));
  }, { kind, text: kind === 'markdown' ? null : payload.text, title: payload.title }), `safe visible viewer: ${id}`);
  const apiResponse = expect('GET', endpoint);
  const attachment = page.waitForEvent('download', { timeout: 8000 });
  void attachment.catch(() => {});
  await button.locator('..').locator('a[download]').click();
  const downloaded = await apiResponse;
  const downloadPayload = await api(downloaded, id);
  const downloadProjection = evidenceText(downloadPayload, strategy, id, kind, pin);
  assert.deepEqual(downloadProjection, projection, 'viewer and download text identity differs');
  const file = await verifyAttachment(await attachment, id, downloadProjection);
  checks.push({ id, strategy, kind, source, sourceIdentity: pin, sanitized: kind === 'text',
    viewerVerified: true, apiTextIdentity: projection, attachment: file, openedRequestId: byRequest.get(opened.request()).id,
    downloadedRequestId: byRequest.get(downloaded.request()).id });
}

async function drain() {
  const deadline = performance.now() + 3000;
  let count = -1, quietSince = performance.now();
  while (performance.now() < deadline) {
    signal.throwIfAborted();
    if (count !== requests.length || pending.size || streams.size || fifo.size || requests.some(row => !row.finished)) {
      count = requests.length;
      quietSince = performance.now();
    }
    if (performance.now() - quietSince >= 300) return;
    await delay(25, undefined, { signal });
  }
  throw new Error('report journey requests did not drain');
}

async function strategyScreenshot(entry, versionPanel) {
  if (probeCommand) return { screenshotSkipped: 'transport_probe' };
  const image = await versionPanel.screenshot({ animations: 'disabled', timeout: 5000 });
  const screenshot = `${entry.key}.png`;
  fs.writeFileSync(`${out}/${screenshot}`, image, { flag: 'wx', mode: 0o600 });
  return { screenshot, screenshotSha256: sha256(image) };
}

async function checkStrategy(entry) {
  phase = `strategy:${entry.key}`;
  const catalogResponse = expect('GET', catalog);
  const detailResponse = expect('GET', `${catalog}/${entry.key}`);
  const sessionResponse = expect('POST', session);
  const html = await page.goto(base + docPath(entry.key), { waitUntil: 'domcontentloaded', timeout: 8000 });
  assert(html && !html.request().redirectedFrom() && sha256(await responseBytes(html, 'served HTML')) === pins.index, 'served index mismatch');
  const [directory, detail, ticket] = await Promise.all([
    catalogResponse.then(value => api(value, 'catalog')), detailResponse.then(value => api(value, 'detail')),
    sessionResponse.then(value => api(value, 'session')),
  ]);
  [ticket, directory, detail].forEach(checkLocks);
  const row = directory.strategies.find(item => item.strategyKey === entry.key);
  assert(directory.inputs.manifestCrossCheck === 'matched' && directory.strategies.length === 5 && row
    && row.latestVersionId === detail.selectedVersionId && detail.strategyKey === entry.key, 'strategy identity differs');
  for (const [, source] of entry.evidence) {
    const pin = inputPins.get(source);
    const rows = directory.inputs.files.filter(item => item.name === source);
    assert(pin && rows.length === 1 && rows[0].sha256 === pin.sha256 && rows[0].bytes === pin.bytes, 'catalog input identity changed');
  }
  for (const value of [row, detail]) {
    assert(value.researchStatus === entry.status && value.executionEligible === false && value.seriesAvailability === 'not_available'
      && value.availabilityStatus === 'available' && value.blockers.includes(entry.blocker), 'report-only qualification or admission changed');
  }
  const version = detail.versions.find(item => item.versionId === detail.selectedVersionId);
  assert(version?.strategyKey === entry.key && version.executionEligible === false && version.scenarios.length === 0
    && version.sourceDigest === inputPins.get(entry.evidence[0][1]).sha256 && (!entry.acceptance || version.acceptanceState === entry.acceptance));
  assert(detail.scenarios.length === 0 && detail.selectedScenarioId === null && detail.observation.status === 'not_applicable');
  const active = page.locator(`[data-testid="research-history-strategy-item"][data-strategy-key="${entry.key}"][aria-current="page"]`);
  await active.getByText(entry.label, { exact: true }).waitFor();
  await active.getByText('无准入逐点数据', { exact: true }).waitFor();
  const versionPanel = page.getByTestId('research-history-version');
  await versionPanel.getByText(detail.selectedVersionId, { exact: true }).waitFor();
  await versionPanel.getByText('不可执行', { exact: true }).waitFor();
  await versionPanel.getByText(entry.limitation).waitFor();
  if (entry.acceptance) await versionPanel.getByText(entry.acceptance, { exact: true }).waitFor();
  await page.getByTestId('research-history-empty').getByText(/不补零、不插值、不合成曲线/).waitFor();
  assert.equal(await page.getByTestId('research-history-workspace').locator('canvas, [data-testid="research-history-chart"]').count(), 0);
  checks.push({ id: entry.key, researchStatus: entry.status, executionEligible: false, noCurve: true,
    selectedVersionId: version.versionId, ...await strategyScreenshot(entry, versionPanel) });
  if (!probeCommand) for (const evidence of entry.evidence) await checkEvidence(detail, entry.key, evidence);
  await drain();
}

function assertRequestLedger() {
  assert(requests.every(row => row.allowed && row.finished && !row.error && row.status === (row.transport === 'browser' ? 200 : 401)));
  assert.equal(errors.length, 0);
}

async function journey() {
  preflight();
  toolchain = await verifyBrowserToolchain(plan.browserToolchain, signal);
  phase = 'anonymous-denial';
  await anonymousDenial();
  phase = 'browser-launch';
  await browserPage();
  if (probeCommand) {
    const entry = strategies[0];
    await checkStrategy(entry);
    const [id, source, kind] = entry.evidence[0];
    const endpoint = evidencePath(entry.key, id);
    const completed = [];
    for (let index = 1; index <= 2; index++) {
      phase = `duplicate-evidence-probe:${index}`;
      const incoming = expect('GET', endpoint);
      const browserRead = page.evaluate(async endpoint => {
        const result = await fetch(endpoint, {
          method: 'GET', credentials: 'same-origin', cache: 'no-store', headers: { Accept: 'application/json' },
        });
        await result.arrayBuffer();
        return result.status;
      }, endpoint);
      void browserRead.catch(() => {});
      const response = await incoming;
      const row = byRequest.get(response.request());
      assert(row && row.phase === phase, 'probe did not observe its own request');
      const payload = await api(response, id);
      const projection = evidenceText(payload, entry.key, id, kind, inputPins.get(source));
      assert.equal(await browserRead, 200);
      await drain();
      completed.push(row.id);
      checks.push({ id: `duplicate-evidence-probe:${index}`, command: probeCommand, requestId: row.id, ...projection });
    }
    const reads = requests.filter(row => row.transport === 'browser' && row.method === 'GET' && row.path === endpoint);
    assert(completed.length === 2 && completed[0] !== completed[1], 'two distinct probe requests required');
    assert.deepEqual(reads.map(row => row.id), completed, 'extra or missing evidence request in transport probe');
    assertRequestLedger();
    return;
  }
  for (const entry of strategies) {
    signal.throwIfAborted();
    await checkStrategy(entry);
  }
  assert(checks.length === 10 && resources.some(row => row.path.endsWith('.js')) && resources.some(row => row.path.endsWith('.css')));
  assertRequestLedger();
}

function finish(forced = false) {
  const success = !forced && !errors.length && !life.primary && ownershipAfter && life.cleanup.length === 2
    && life.cleanup.every(row => row.status === 'passed');
  const status = success ? 'passed' : forced ? 'timeout' : 'failed';
  const stdout = `report-only normal frontend coverage: ${status}\n`;
  const stderr = errors.map(({ phase, source, reason }) => `${phase} ${source}: ${reason}`).join('\n');
  if (out) {
    for (const [name, content] of [
      ['report-evidence-selfcheck.json', JSON.stringify({
        status, normalFrontend: true, normalFrontendVerified: Boolean(success) && !probeCommand, productWholeStage: false,
        probeOnly: Boolean(probeCommand), probeCommand, transport, transportDropped,
        browserProcessMode: 'multi_process_without_single_process_flag',
        actualSavedRunPositive: 'blocked', actualAccountPositive: 'blocked', humanAcceptance: false,
        pins, ownershipBefore: ownershipBefore ?? null, ownershipAfter: ownershipAfter ?? null, toolchain: toolchain ?? null,
        phase, elapsedMs: performance.now() - started, forced, interruption: interruption ?? null,
        primaryError: life.primary ? safeError(life.primary) : null, checks, requests, resources, errors, cleanup: life.cleanup,
      }, null, 2) + '\n'],
      ['live-check.stdout.log', stdout], ['live-check.stderr.log', stderr ? stderr + '\n' : ''],
    ]) fs.writeFileSync(`${out}/${name}`, content, { flag: 'wx', mode: 0o600 });
  }
  process.stdout.write(stdout);
  if (stderr) process.stderr.write(stderr + '\n');
  return success;
}

for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(name, () => {
  interruption ??= { name, code };
  fail('signal', name);
});
const hard = setTimeout(() => {
  fail('deadline', 'hard cutoff reached');
  try { finish(true); } finally { process.exit(124); }
}, 102_000);
try {
  await bounded(journey, 90_000, 'report-only journey');
} catch (error) {
  fail('journey', error);
} finally {
  await life.finish();
  await life.waitForLate();
  if (ownershipBefore) {
    try {
      ownershipAfter = owner();
      assert.deepEqual(ownershipAfter, ownershipBefore, 'frontend ownership or listener changed');
    } catch (error) { fail('final frontend identity', error); }
  }
  clearTimeout(hard);
  const success = finish();
  if (!success) process.exitCode = interruption?.code ?? 1;
  if (life.cleanup.some(row => row.status === 'failed')) process.exit(process.exitCode);
}
