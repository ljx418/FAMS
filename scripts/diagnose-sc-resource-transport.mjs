import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { bodyLimit, responseBudget, servedLifecycle, toolchainPin, verifyBrowserToolchain, within } from './mainline-served-lifecycle.mjs';

const base = 'http://127.0.0.1:3000';
const documentUrl = `${base}/user-guide`;
const manifestPath = '/home/administrator/.local/share/fams-research/jobs/fams-mainline-integration-056/results/normal-build-manifest.json';
const manifestSha256 = '4baf6ed3ad1224afaef41cbeff6ed7d60a62a121868b1b7d8b41064e74d4530b';
const targets = ['/assets/vendor-utils-R4nLoBCc.js', '/assets/vendor-zrender-y-wjHE-C.js', '/assets/vendor-echarts-core-DBjqqg7e.js'];
const paths = [...targets, '/assets/vendor-react-D1DgNzYO.js'];
const variants = ['baseline', 'Fetch.continueResponse', 'Fetch.continueRequest'];
const headerNames = new Set(['content-type', 'content-length', 'cache-control', 'etag']);
const rounds = 4;
const budgetMs = 90_000;
const sha256 = value => createHash('sha256').update(value).digest('hex');
const nonce = 'SC-resource-transport-fixture';
const csp = `default-src 'none'; script-src 'nonce-${nonce}' ${paths.map(url => base + url).join(' ')}; base-uri 'none'; form-action 'none'`;
const html = `<!doctype html><meta charset="utf-8"><title>Synthetic S-C resource transport fixture</title>
<h1>Synthetic resource transport fixture</h1>
<script type="module" nonce="${nonce}">
const targets = ${JSON.stringify(targets)};
Promise.allSettled(targets.map(path => import(path))).then(results => {
  window.__scTransport = results.map(({status}, index) => ({path: targets[index], status}));
});
</script>`;

const lifecycle = servedLifecycle({ journeyMs: budgetMs, closeMs: 5000 });
const { signal } = lifecycle;
const observations = [];
const browserInfo = { toolchain: null, version: null };
let chromium;
const started = performance.now();
let out, interrupted;

function errorText(error) {
  const text = error instanceof Error ? error.message : String(error);
  // Protocol errors may include browser logging. Keep only a bounded first line.
  return text.split('\n')[0].slice(0, 350);
}

function safeUrl(value) {
  try {
    const { origin, pathname } = new URL(value);
    return { origin, path: pathname };
  } catch { return { origin: null, path: null }; }
}

function responseHeaders(headers) {
  const entries = Array.isArray(headers) ? headers.map(({ name, value }) => [name, value]) : Object.entries(headers ?? {});
  return entries.filter(([name]) => headerNames.has(name.toLowerCase()))
    .map(([name, value]) => [name.toLowerCase(), String(value).slice(0, 512)]);
}

function prepare() {
  const args = process.argv.slice(2);
  assert(args.length === 2 && args[0] === '--out' && path.isAbsolute(args[1]) && path.normalize(args[1]) === args[1]
    && args[1] === args[1].replace(/\/$/, ''), 'usage: node scripts/diagnose-sc-resource-transport.mjs --out /absolute/new-directory');
  assert.equal(fs.realpathSync(path.dirname(args[1])), path.dirname(args[1]), 'output parent must be direct');
  fs.mkdirSync(args[1], { mode: 0o700 });
  out = args[1];
  const manifestBytes = fs.readFileSync(manifestPath);
  assert.equal(sha256(manifestBytes), manifestSha256, '056 build manifest digest');
  const { artifacts } = JSON.parse(manifestBytes);
  return new Map(paths.map(url => {
    const matching = artifacts.filter(row => '/' + row.path === url);
    assert.equal(matching.length, 1, `missing or duplicated manifest asset: ${url}`);
    const [{ bytes, sha256 }] = matching;
    assert(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= bodyLimit && /^[a-f0-9]{64}$/.test(sha256));
    return [url, { bytes, sha256 }];
  }));
}

async function runVariant(mode, expected) {
  const life = servedLifecycle({ journeyMs: 26_000, closeMs: 5000 });
  const abort = () => life.stop(signal.reason);
  signal.addEventListener('abort', abort, { once: true });
  setMaxListeners(0, life.signal);
  const currentlyAllowed = new Set([documentUrl, ...paths.map(url => base + url)]);
  const report = { mode, rounds: [], requests: [], pauses: [], network: [], events: [], cleanup: life.cleanup };
  observations.push(report);
  const elapsed = () => Math.round((performance.now() - started) * 100) / 100;
  let page, cdp, round = 0;
  const watchers = new Map(), byRequest = new WeakMap(), byResponse = new Map(), pending = new Set();
  const issue = (type, error, requestRound = round) => report.events.push({ type, error, round: requestRound, atMs: elapsed() });
  const observe = (label, action) => {
    const work = Promise.resolve().then(action).catch(error => issue(label, errorText(error)));
    pending.add(work);
    void work.then(() => pending.delete(work));
    return work;
  };

  function startBudget(id, url, method, headers) {
    assert(id && !watchers.has(id), 'response stream identity missing or duplicated');
    const existing = report.network.findLast(row => row.id === id);
    const responseRound = existing?.round ?? round;
    const budget = responseBudget({
      ms: 8000, signal: life.signal,
      onFailure(error) {
        issue('body-budget', errorText(error), responseRound);
        if (/byte bound|deadline reached/.test(error.message)) life.stop(error);
      },
    });
    watchers.set(id, budget);
    const length = headers.filter(([name]) => name === 'content-length');
    const accepted = budget.acceptLength(length.length > 1 ? 'duplicate' : length[0]?.[1]);
    const key = `${method} ${url}`;
    const queue = byResponse.get(key) ?? [];
    queue.push(budget);
    byResponse.set(key, queue);
    return accepted;
  }

  async function onPause(event) {
    const { requestId, networkId, request, responseStatusCode, responseErrorReason, responseHeaders: headers } = event;
    const responseStage = responseStatusCode !== undefined || responseErrorReason !== undefined;
    const row = { requestId, networkId: networkId ?? null, ...safeUrl(request.url), method: request.method, round, atMs: elapsed(),
      stage: responseStage ? 'Response' : 'Request',
      status: responseStatusCode ?? null, errorReason: responseErrorReason ?? null, headers: responseHeaders(headers) };
    report.pauses.push(row);
    if (life.signal.aborted || request.method !== 'GET' || !currentlyAllowed.has(request.url) || responseErrorReason
      || responseStatusCode >= 300 && responseStatusCode < 400) {
      row.command = 'Fetch.failRequest';
      row.policyAbort = !responseErrorReason && !life.signal.aborted;
      const errorReason = life.signal.aborted ? 'Aborted' : responseErrorReason || 'BlockedByClient';
      if (row.policyAbort) issue('response-blocked', row.path);
      await cdp.send(row.command, { requestId, errorReason });
      return;
    }
    if (!responseStage) {
      row.command = 'Fetch.continueRequest';
      await cdp.send(row.command, { requestId });
      return;
    }
    if (request.url !== documentUrl && !startBudget(networkId, request.url, request.method, row.headers)) {
      row.command = 'Fetch.failRequest';
      await cdp.send(row.command, { requestId, errorReason: 'Aborted' });
      return;
    }
    row.command = mode;
    try { await cdp.send(mode, { requestId }); row.commandCompletedMs = elapsed(); }
    catch (error) {
      row.commandError = errorText(error);
      // Release the paused request if the contrast command is unsupported or failed.
      try { await cdp.send('Fetch.failRequest', { requestId, errorReason: 'Aborted' }); }
      catch (abortError) { row.abortCommandError = errorText(abortError); }
      throw error;
    }
  }

  async function configure() {
    const dependencies = `${toolchainPin.root}/dependencies`;
    const browser = await life.acquire(`browser:${mode}`, () => chromium.launch({
      executablePath: `${dependencies}/browser/headless_shell`, downloadsPath: out, headless: true, timeout: 15_000,
      args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1',
        '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'],
    }));
    browserInfo.version = browser.version();
    const context = await life.acquire(`context:${mode}`, () => browser.newContext({
      viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: false,
    }));
    await context.route('**/*', route => observe('route-error', async () => {
      const req = route.request();
      let mainFrame = false;
      try { mainFrame = req.frame() === page?.mainFrame(); } catch { /* disallow unknown frame */ }
      const document = req.url() === documentUrl && req.resourceType() === 'document';
      const asset = paths.some(url => req.url() === base + url) && req.resourceType() === 'script';
      const allowed = !life.signal.aborted && mainFrame && req.method() === 'GET' && (document || asset);
      const row = { ...safeUrl(req.url()), method: req.method(), resourceType: req.resourceType(), allowed, round, atMs: elapsed() };
      report.requests.push(row);
      byRequest.set(req, row);
      if (!allowed) {
        issue('request-blocked', `${row.method} ${row.origin}${row.path}`);
        await route.abort('blockedbyclient');
        life.stop(new Error('request guard rejected an unexpected request'));
      } else if (document) {
        await route.fulfill({ status: 200, headers: { 'content-type': 'text/html; charset=utf-8',
          'cache-control': 'no-store', 'content-security-policy': csp, 'x-content-type-options': 'nosniff' }, body: html });
      } else {
        await route.continue();
      }
    }));
    await context.routeWebSocket('**/*', socket => observe('websocket-close', async () => {
      issue('websocket-blocked', 'WebSocket refused');
      await socket.close();
      life.stop(new Error('WebSocket guard rejected an unexpected connection'));
    }));
    page = await context.newPage();
    context.on('page', extra => observe('other-page-close', async () => {
      issue('other-page-blocked', 'additional page refused');
      await extra.close();
      life.stop(new Error('additional page refused'));
    }));
    page.on('console', message => {
      if (message.type() === 'error') issue('console-error', message.text().match(/net::ERR_[A-Z0-9_]+/)?.[0] ?? 'other-console-error');
    });
    page.on('pageerror', error => issue('page-error', error.name));
    page.on('requestfailed', request => {
      const row = byRequest.get(request);
      if (row) Object.assign(row, { finishedMs: elapsed(), error: request.failure()?.errorText ?? null });
    });
    page.on('requestfinished', request => {
      const row = byRequest.get(request);
      if (row) row.finishedMs = elapsed();
    });
    page.on('response', response => observe('asset-observation', async () => {
      const req = response.request();
      const row = byRequest.get(req);
      if (!row) {
        issue('untracked-response', safeUrl(response.url()).path);
        return;
      }
      row.status = response.status();
      row.responseMs = elapsed();
      row.headers = responseHeaders(response.headers());
      if (req.url() === documentUrl || !row.allowed) return;
      if (row.status !== 200) { issue('non-200-asset', row.path, row.round); return; }
      const key = `${req.method()} ${response.url()}`;
      // Baseline Network and Playwright callbacks come from separate CDP clients.
      // At the response pause in the other two variants the budget already exists.
      if (mode === 'baseline') {
        const until = performance.now() + 1000;
        while (!byResponse.has(key) && performance.now() < until) await delay(15, undefined, { signal: life.signal });
      }
      const queue = byResponse.get(key);
      const budget = queue?.shift();
      if (!queue?.length) byResponse.delete(key);
      assert(budget, `missing response budget for ${row.path}`);
      const observed = await within(() => budget.finished, 8000, row.path, life.signal);
      assert(observed > 0 && observed <= bodyLimit, 'unbounded or empty monitored response');
      const bytes = await within(() => response.body(), 8000, row.path, life.signal);
      const expectedAsset = expected.get(row.path);
      row.body = { bytes: bytes.byteLength, decodedBytesObserved: observed, sha256: sha256(bytes), expected: expectedAsset };
      row.body.matches = observed === row.body.bytes && row.body.bytes === expectedAsset.bytes && row.body.sha256 === expectedAsset.sha256;
      if (!row.body.matches) issue('asset-identity-mismatch', row.path, row.round);
    }));
    cdp = await context.newCDPSession(page);
    const network = new Map();
    cdp.on('Network.requestWillBeSent', event => {
      const row = { id: event.requestId, ...safeUrl(event.request.url), method: event.request.method, round, atMs: elapsed(),
        type: event.type ?? null, loaderId: event.loaderId, timestamp: event.timestamp, decodedBytes: 0,
        redirectedFrom: event.redirectResponse ? { ...safeUrl(event.redirectResponse.url), status: event.redirectResponse.status } : null };
      report.network.push(row);
      network.set(event.requestId, row);
      if (event.redirectResponse) {
        issue('redirect-observed', row.path);
        life.stop(new Error('asset redirect outside the diagnostic contract'));
      }
      if (!currentlyAllowed.has(event.request.url) || row.method !== 'GET') {
        issue('network-attempt-outside-allowlist', row.path);
        life.stop(new Error('network attempt outside the diagnostic allowlist'));
      }
    });
    cdp.on('Network.requestServedFromCache', ({ requestId }) => {
      const row = network.get(requestId);
      if (row) row.servedFromCacheEvent = true;
    });
    cdp.on('Network.responseReceived', event => {
      const row = network.get(event.requestId);
      const { response } = event;
      if (row) {
        Object.assign(row, { status: response.status, protocol: response.protocol, headers: responseHeaders(response.headers),
          responseMs: elapsed(), responseTimestamp: event.timestamp,
          fromDiskCache: response.fromDiskCache ?? false, fromPrefetchCache: response.fromPrefetchCache ?? false,
          fromServiceWorker: response.fromServiceWorker ?? false });
      }
      if (mode === 'baseline' && paths.some(url => response.url === base + url) && response.status === 200) {
        try { startBudget(event.requestId, response.url, 'GET', responseHeaders(response.headers)); }
        catch (error) { life.stop(error); }
      }
    });
    cdp.on('Network.dataReceived', event => {
      const row = network.get(event.requestId);
      if (row) row.decodedBytes += event.dataLength;
      watchers.get(event.requestId)?.chunk(event.dataLength);
    });
    cdp.on('Network.loadingFinished', event => {
      const row = network.get(event.requestId);
      if (row) Object.assign(row, { finishedMs: elapsed(), finishedTimestamp: event.timestamp, encodedBytes: event.encodedDataLength });
      watchers.get(event.requestId)?.end();
      watchers.delete(event.requestId);
    });
    cdp.on('Network.loadingFailed', event => {
      const row = network.get(event.requestId);
      const failure = { errorText: event.errorText, type: event.type, canceled: event.canceled ?? false,
        blockedReason: event.blockedReason ?? null, corsErrorStatus: event.corsErrorStatus ?? null };
      if (row) Object.assign(row, { finishedMs: elapsed(), finishedTimestamp: event.timestamp, failure });
      else report.network.push({ id: event.requestId, round, finishedMs: elapsed(), finishedTimestamp: event.timestamp, failure });
      watchers.get(event.requestId)?.fail(new Error('response stream was interrupted'));
      watchers.delete(event.requestId);
    });
    await cdp.send('Network.enable', { maxResourceBufferSize: bodyLimit, maxTotalBufferSize: 2 * bodyLimit });
    // The pinned Chromium does not honor the newer Network URLPattern exceptions.
    // Request-stage Fetch fencing checks every hop, including redirects, in all modes.
    cdp.on('Fetch.requestPaused', event => observe('fetch-guard', () => onPause(event)));
    await cdp.send('Fetch.enable', { patterns: [
      { urlPattern: '*', requestStage: 'Request' },
      ...(mode === 'baseline' ? [] : [{ urlPattern: '*', requestStage: 'Response' }]),
    ] });
  }

  async function run() {
    await configure();
    for (round = 1; round <= rounds; round++) {
      life.signal.throwIfAborted();
      const entry = { round, kind: round === 1 ? 'cold' : 'hard-reload', startedMs: elapsed(), imports: null };
      report.rounds.push(entry);
      try {
        const options = { waitUntil: 'domcontentloaded', timeout: 5000 };
        const response = round === 1 ? await page.goto(documentUrl, options) : await page.reload(options);
        assert.equal(response?.url(), documentUrl);
        assert.equal(response?.status(), 200);
        await page.waitForFunction(() => Array.isArray(window.__scTransport), null, { timeout: 4000 });
        entry.imports = await page.evaluate(() => window.__scTransport);
      } catch (error) { entry.error = errorText(error); }
      const deadline = performance.now() + 2000;
      while (!life.signal.aborted && performance.now() < deadline && (pending.size || watchers.size
        || report.requests.some(row => row.round === round && row.finishedMs === undefined))) {
        await delay(25, undefined, { signal: life.signal });
      }
      entry.finishedMs = elapsed();
      entry.drained = !pending.size && !watchers.size
        && report.requests.filter(row => row.round === round).every(row => row.finishedMs !== undefined);
      if (!entry.drained) {
        entry.error ??= 'round did not drain within its finite observation window';
        break;
      }
    }
  }

  try { await within(run, 26_000, mode, life.signal); }
  catch (error) { life.stop(error); }
  finally {
    await life.finish();
    await life.waitForLate();
    report.failure = life.primary ? errorText(life.primary) : null;
    signal.removeEventListener('abort', abort);
  }
  if (life.cleanup.some(row => row.status !== 'passed')) lifecycle.stop(new Error(`unverified cleanup: ${mode}`));
}

function summarize() {
  for (const variant of observations) {
    for (const round of variant.rounds) {
      const rows = variant.requests.filter(row => row.round === round.round);
      round.targetNetFailed = targets.filter(asset => rows.some(row => row.allowed && row.path === asset && row.error === 'net::ERR_FAILED')
        && variant.network.some(row => row.round === round.round && row.path === asset && row.failure?.errorText === 'net::ERR_FAILED'
          && !row.failure.canceled && !row.failure.blockedReason && !row.failure.corsErrorStatus)
        && !variant.pauses.some(row => row.round === round.round && row.path === asset
          && (row.policyAbort || row.commandError || row.command === 'Fetch.failRequest' && !row.errorReason)));
      round.allAssetsVerified = paths.every(asset => rows.some(row => row.path === asset && row.body?.matches)
        && !rows.some(row => row.path === asset && row.body?.matches !== true));
      round.importsSettled = round.imports?.length === targets.length && round.imports.every(row => row.status === 'fulfilled');
    }
    variant.matchingRounds = variant.rounds.filter(round => round.kind === 'hard-reload' && round.targetNetFailed.length === targets.length)
      .map(round => round.round);
    variant.repeatedMatch = variant.matchingRounds.length >= 2;
    variant.partialRounds = variant.rounds.filter(round => round.targetNetFailed.length > 0 && !variant.matchingRounds.includes(round.round))
      .map(round => round.round);
    variant.completeAndClean = !variant.failure && variant.rounds.length === rounds
      && variant.rounds.every(round => round.drained && round.allAssetsVerified && round.importsSettled && !round.error)
      && !variant.events.length && variant.cleanup.every(row => row.status === 'passed');
  }
  if (observations.some(variant => variant.matchingRounds.length)) return 'matching_failure_observed';
  if (observations.some(variant => variant.partialRounds.length)) return 'partial_pattern_observed';
  if (!lifecycle.primary && observations.length === variants.length && observations.every(variant => variant.completeAndClean)) {
    return 'not_reproduced_under_fixture';
  }
  return 'inconclusive';
}

function save(forced = false) {
  const disposition = summarize();
  const result = {
    disposition, synthetic_document: true, productAcceptance: false, n1Acceptance: false, rootCause: 'not_established',
    base, document: '/user-guide', documentSha256: sha256(html), manifestPath, manifestSha256, targets, allowedAssets: paths,
    cachePolicy: 'Playwright context routing (HTTP cache disabled); observe Chromium cache flags and server headers',
    journeyBudgetMs: budgetMs, elapsedMs: performance.now() - started, interrupted: interrupted ?? null,
    failure: lifecycle.primary ? errorText(lifecycle.primary) : null, hardDeadline: forced,
    browser: browserInfo, cleanup: lifecycle.cleanup,
    comparison: observations.map(({ mode, matchingRounds, partialRounds, repeatedMatch, completeAndClean, failure }) =>
      ({ mode, matchingRounds, partialRounds, repeatedMatch, completeAndClean, failure })),
    observations,
  };
  if (out) fs.writeFileSync(`${out}/resource-transport-diagnostic.json`, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(`resource transport diagnostic: ${disposition}`);
  return disposition;
}

for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => {
  interrupted ??= name;
  lifecycle.stop(new Error(`diagnostic interrupted by ${name}`));
});
const hardDeadline = setTimeout(() => {
  lifecycle.stop(new Error('diagnostic hard deadline reached'));
  try { save(true); } finally { process.exit(124); }
}, budgetMs + 12_000);
try {
  const expected = prepare();
  browserInfo.toolchain = await within(() => verifyBrowserToolchain(toolchainPin, signal), 15_000, 'sealed browser toolchain', signal);
  const dependencies = `${toolchainPin.root}/dependencies`;
  ({ chromium } = await within(() => import(`${dependencies}/playwright-core/index.mjs`), 8000, 'Playwright import', signal));
  for (const mode of variants) {
    signal.throwIfAborted();
    await within(() => runVariant(mode, expected), 39_000, mode, signal);
  }
} catch (error) {
  lifecycle.stop(error);
  console.error(errorText(error));
} finally {
  await lifecycle.finish();
  await lifecycle.waitForLate();
  const disposition = save();
  clearTimeout(hardDeadline);
  if (lifecycle.cleanup.some(row => row.status === 'failed')) process.exit(1);
  if (interrupted) process.exitCode = interrupted === 'SIGINT' ? 130 : 143;
  else if (lifecycle.primary || disposition === 'inconclusive') process.exitCode = 1;
}
