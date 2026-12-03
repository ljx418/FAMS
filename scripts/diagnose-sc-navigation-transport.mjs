import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { createHash } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { bodyLimit, responseBudget, servedLifecycle, within } from './mainline-served-lifecycle.mjs';

const fixtures = '/repo/scripts/sc-transport-fixtures';
const output = '/work/results/navigation-transport-diagnostic.json';
const manifestSha256 = '4baf6ed3ad1224afaef41cbeff6ed7d60a62a121868b1b7d8b41064e74d4530b';
const oldPath = '/user-guide';
const newPath = '/backtest?mode=portfolio&mode=history';
const actualIndexOnly = process.argv.length === 3 && process.argv[2] === '--actual-index-only';
const modes = actualIndexOnly ? ['actual-index'] : ['A', 'B', 'injected'];
let assetPaths = [
  '/assets/vendor-utils-R4nLoBCc.js', '/assets/vendor-zrender-y-wjHE-C.js', '/assets/vendor-echarts-core-DBjqqg7e.js',
  '/assets/vendor-react-D1DgNzYO.js', '/assets/index-DuL8A8pM.js', '/assets/vendor-antd-CBANc4Lx.js',
  '/assets/vendor-echarts-react-C_x-qb-T.js', '/assets/index-C8TiSIel.css',
];
const requiredInitialAssets = [...assetPaths];
const targetAsset = assetPaths[0];
const css = assetPaths.at(-1);
const marker = 'x-sc-transport-overlap';
const responseIdHeader = 'x-sc-transport-id';
const headerNames = ['content-type', 'content-length', 'content-encoding', 'cache-control', 'etag', responseIdHeader];
const nonce = 'c2MtdHJhbnNwb3J0';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const startTime = performance.now();
const journeyMs = 90_000;
const hardMs = 102_000;
const main = servedLifecycle({ journeyMs, closeMs: 5000 });
const branches = [];
let isolation, assets, documents, base, browserVersion, dispatch, outputFd, interrupted;
let chromium;
let seq = 0;

function routeName(url) {
  if (url === 'about:blank') return 'about:blank';
  for (const route of [oldPath, newPath, ...assetPaths]) if (base && url === base + route) return route;
  return 'unknown';
}

function safeDetail(error) {
  return (error?.message ?? String(error)).split('\n')[0]
    .replace(/https?:\/\/[^\s"'<>]+/g, url => routeName(url))
    .replace(/\?[^\s"'<>]+/g, '?[redacted]').slice(0, 400);
}

function readRegular(file, maxBytes) {
  assert.equal(fs.realpathSync(file), file, 'fixture path must be direct');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    assert(stat.isFile() && stat.size <= maxBytes, 'fixture byte limit');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

function preflight() {
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
  assert.equal(process.cwd(), '/repo/backend');
  assert(process.argv.length === 2 || actualIndexOnly, 'only --actual-index-only is accepted');
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
    .filter(row => row.includes(':')).map(row => row.split(':')[0].trim());
  assert.deepEqual(interfaces, ['lo']);
  const absent = ['/mnt/c', '/home/administrator/.local/share/fams-research', '/repo/backend/data',
    '/repo/.git', '/repo/frontend/.env', '/repo/docs/g1-input'];
  for (const file of absent) assert(!fs.lstatSync(file, { throwIfNoEntry: false }), `protected path present: ${file}`);
  isolation = { interfaces, protectedPathsAbsent: absent, productionPortUsed: false };
  assert.equal(fs.realpathSync('/work/results'), '/work/results');
  outputFd = fs.openSync(output, 'wx', 0o600);
  const bytes = readRegular(`${fixtures}/normal-build-manifest.json`, 1024 * 1024);
  assert.equal(sha256(bytes), manifestSha256);
  const { artifacts } = JSON.parse(bytes);
  if (actualIndexOnly) {
    assetPaths = artifacts.map(row => {
      assert(/^assets\/[A-Za-z0-9_.-]+\.(js|css)$/.test(row.path), 'unexpected sealed asset path');
      return '/' + row.path;
    });
    assert.equal(new Set(assetPaths).size, assetPaths.length);
  }
  assets = new Map(assetPaths.map(asset => {
    const rows = artifacts.filter(row => '/' + row.path === asset);
    assert.equal(rows.length, 1, `manifest asset count: ${asset}`);
    const [{ bytes, sha256: expected }] = rows;
    assert(Number.isSafeInteger(bytes) && bytes > 0 && bytes <= bodyLimit);
    const body = readRegular(fixtures + asset, bytes);
    assert(body.length === bytes && sha256(body) === expected, `fixture identity: ${asset}`);
    return [asset, { body, bytes, sha256: expected, type: asset.endsWith('.css') ? 'text/css' : 'text/javascript' }];
  }));
}

function configureDocuments() {
  if (actualIndexOnly) {
    const body = readRegular(`${fixtures}/actual-index.html`, 1024 * 1024);
    assert.equal(sha256(body), '551225143cd20467133d6fd5aff3a0a0dec1446350270a2fb7d9f9bb239ba334');
    documents = new Map([[newPath, { body, bytes: body.length, sha256: sha256(body), type: 'text/html; charset=utf-8' }]]);
    return;
  }
  const scriptSources = assetPaths.filter(asset => asset !== css).map(asset => base + asset).join(' ');
  const preload = assetPaths.map(asset => `<link rel="preload" as="${asset === css ? 'style' : 'script'}" href="${asset}">`).join('');
  const csp = `default-src 'none'; script-src 'nonce-${nonce}' ${scriptSources}; style-src ${base + css}; connect-src ${base + targetAsset}; base-uri 'none'; form-action 'none'`;
  const late = `<script nonce="${nonce}">window.scTransportOverlap = () => {
    void fetch(${JSON.stringify(targetAsset)}, {cache:'no-store',headers:{${JSON.stringify(marker)}:'1'}}).catch(()=>{});
  };</script>`;
  documents = new Map([oldPath, newPath].map(route => {
    const body = Buffer.from(`<!doctype html><meta charset="utf-8"><title>Synthetic navigation transport</title>${preload}<h1>Synthetic transport fixture</h1>${route === oldPath ? late : ''}`);
    return [route, { body, bytes: body.length, sha256: sha256(body), type: 'text/html; charset=utf-8', csp }];
  }));
}

function openServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      // All requests must belong to the single currently observed branch.
      if (!dispatch) { req.socket.destroy(); return; }
      dispatch(req, res);
    });
    server.on('upgrade', (_req, socket) => socket.destroy());
    server.on('connect', (_req, socket) => socket.destroy());
    server.on('clientError', (_error, socket) => socket.destroy());
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.removeListener('error', reject);
      server.on('error', error => main.stop(error));
      const address = server.address();
      resolve({
        address,
        close() {
          return new Promise((done, fail) => {
            server.close(error => error ? fail(error) : done());
            server.closeAllConnections();
          });
        },
      });
    });
  });
}

function headerPairs(value) {
  return Array.isArray(value) ? value.map(({ name, value }) => [name.toLowerCase(), value])
    : Object.entries(value ?? {}).map(([name, value]) => [name.toLowerCase(), value]);
}

function selectHeaders(value) {
  return headerPairs(value).filter(([name]) => headerNames.includes(name))
    .map(([name, value]) => [name, String(value).slice(0, 160)]);
}

function responseId(headers) {
  const ids = headers.filter(([name]) => name === responseIdHeader);
  return ids.length === 1 && /^(A|B|injected|actual-index)-[1-9]\d*$/.test(ids[0][1]) ? ids[0][1] : null;
}

function requestMarks(headers) {
  const rows = headerPairs(headers);
  return {
    overlap: rows.some(([key, value]) => key === marker && value === '1'),
    referer: routeName(rows.find(([key]) => key === 'referer')?.[1]),
  };
}

async function runBranch(mode) {
  main.signal.throwIfAborted();
  const life = servedLifecycle({ journeyMs: 24_000, closeMs: 5000 });
  setMaxListeners(0, life.signal);
  const report = { mode, synthetic: true, injection: mode === 'injected' ? 'server disconnect before target response headers' : null,
    events: [], cleanup: life.cleanup, correlations: [] };
  branches.push(report);
  const { events } = report;
  const requests = new Map(), requestObjects = new WeakMap(), network = new Map(), servers = new Map();
  const watched = new Map(), fifo = new Map(), pending = new Set(), captures = [];
  const commits = new Map();
  let page, cdp, phase = 'setup', stopSeq, pendingOverlap, targetId, released = false;
  const localSession = `cdp-${mode}`;
  const note = (kind, detail = {}) => {
    if (events.length >= 4000) {
      if (!life.signal.aborted) life.stop(new Error('trace event limit reached'));
      return { seq: ++seq };
    }
    const event = { seq: ++seq, atMs: performance.now() - startTime, phase, kind, ...detail };
    events.push(event);
    return event;
  };
  const stop = (kind, error) => {
    if (!life.signal.aborted) note('stop_requested', { source: kind, reason: safeDetail(error) });
    life.stop(error instanceof Error ? error : new Error(error));
  };
  life.signal.addEventListener('abort', () => {
    stopSeq = note('lifecycle_stop', { reason: safeDetail(life.signal.reason) }).seq;
  }, { once: true });
  const abortFromMain = () => stop('overall', main.signal.reason);
  main.signal.addEventListener('abort', abortFromMain, { once: true });
  const cdpEvent = (kind, fields) => note(kind, { session: localSession, targetId: targetId ?? null, ...fields });
  const monitor = (kind, fn) => {
    let work;
    try { work = fn(); } catch (error) { work = Promise.reject(error); }
    const operation = Promise.resolve(work).catch(error => {
      note('callback_error', { source: kind, error: safeDetail(error) });
      if (!life.signal.aborted) stop(kind, error);
    });
    pending.add(operation);
    void operation.then(() => pending.delete(operation));
    return operation;
  };
  const documentCommit = route => commits.get(route) ?? null;

  const sendResponse = (res, id, route, fixture) => {
    const headers = {
      'content-type': fixture.type, 'content-length': String(fixture.bytes), 'cache-control': 'no-store',
      'etag': `"${fixture.sha256}"`, 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin',
      [responseIdHeader]: id,
      ...(fixture.csp ? { 'content-security-policy': fixture.csp } : {}),
    };
    servers.get(id).responseBytes = fixture.bytes;
    note('server_response', { serverId: id, route, status: 200, headers: selectHeaders(headers), bytes: fixture.bytes });
    res.writeHead(200, headers);
    res.end(fixture.body);
  };
  const releaseOverlap = reason => {
    if (!pendingOverlap || released) return;
    released = true;
    clearTimeout(pendingOverlap.timer);
    const { res, id } = pendingOverlap;
    const disconnected = res.destroyed || Boolean(servers.get(id).closed) || Boolean(res.socket?.destroyed);
    note('server_release_overlap', { serverId: id, reason, disconnected });
    if (!disconnected) {
      if (reason === 'new_document_commit' && !life.signal.aborted) sendResponse(res, id, targetAsset, assets.get(targetAsset));
      else res.destroy();
    }
  };

  dispatch = (req, res) => {
    const route = routeName(base + req.url);
    const valid = req.method === 'GET' && req.headers.host === new URL(base).host
      && (documents.has(route) || assets.has(route));
    const id = `${mode}-${servers.size + 1}`;
    const marks = requestMarks(req.headers);
    const serverRequest = note('server_request', { serverId: id, route, method: req.method, ...marks, allowed: valid });
    const record = { seq: serverRequest.seq, route, ...marks };
    servers.set(id, record);
    res.on('finish', () => {
      record.finished = note('server_finish', { serverId: id, route, responseBytes: record.responseBytes ?? null }).seq;
    });
    res.on('close', () => {
      record.closed = note('server_close', { serverId: id, route, finished: res.writableFinished, overlap: marks.overlap }).seq;
    });
    if (!valid || life.signal.aborted) {
      if (!life.signal.aborted) stop('server_guard', 'unexpected private HTTP request');
      req.socket.destroy();
      return;
    }
    if (marks.overlap) {
      if (mode !== 'B' || route !== targetAsset || marks.referer !== oldPath || pendingOverlap || phase !== 'overlap-handshake') {
        stop('server_guard', 'unexpected overlap request');
        req.socket.destroy();
        return;
      }
      record.held = note('server_hold_overlap', { serverId: id, route }).seq;
      const timer = setTimeout(() => {
        releaseOverlap('hold_deadline');
        stop('overlap_deadline', 'held old request did not see a new document commit');
      }, 5000);
      pendingOverlap = { id, res, timer };
      return;
    }
    if (mode === 'injected' && route === targetAsset && marks.referer === newPath) {
      record.injected = note('server_injected_disconnect', { serverId: id, route, beforeHeaders: !res.headersSent, synthetic: true }).seq;
      req.socket.destroy();
      return;
    }
    sendResponse(res, id, route, documents.get(route) ?? assets.get(route));
  };

  function localRequest(request) {
    if (requestObjects.has(request)) return requestObjects.get(request);
    let owner;
    try { owner = request.frame(); } catch { /* no proven main frame */ }
    const row = { pwId: `pw-${requests.size + 1}`, route: routeName(request.url()), method: request.method(),
      resourceType: request.resourceType(), frameAtFirstEvent: routeName(owner?.url()), mainFrame: owner === page?.mainFrame() && Boolean(owner),
      ...requestMarks(request.headers()) };
    requests.set(row.pwId, row);
    requestObjects.set(request, row);
    note('pw_request', row);
    return row;
  }

  async function responseCommand(command, fetch, errorReason) {
    const id = { fetchId: fetch.requestId, networkId: fetch.networkId ?? null };
    cdpEvent('cdp_fetch_command', { ...id, command, errorReason: errorReason ?? null });
    try {
      await cdp.send(command, { requestId: fetch.requestId, ...(errorReason ? { errorReason } : {}) });
      cdpEvent('cdp_fetch_ack', { ...id, command });
    } catch (error) {
      cdpEvent('cdp_fetch_command_error', { ...id, command, error: safeDetail(error) });
      throw error;
    }
  }

  async function onPause(event) {
    const { networkId, request, responseStatusCode: status, responseErrorReason: errorReason, frameId } = event;
    const route = routeName(request.url);
    const headers = selectHeaders(event.responseHeaders);
    const responseKey = responseId(headers);
    const row = network.get(networkId);
    const pause = cdpEvent('cdp_fetch_pause', { stage: 'Response', fetchId: event.requestId, networkId: networkId ?? null,
      frameId, loaderId: row?.loaderId ?? null, route, method: request.method, status: status ?? null,
      errorReason: errorReason ?? null, headers, serverId: responseKey });
    if (life.signal.aborted) return responseCommand('Fetch.failRequest', event, 'Aborted');
    if (route === 'unknown' || request.method !== 'GET' || status >= 300 && status < 400) {
      stop('response_guard', 'unexpected response or redirect');
      return responseCommand('Fetch.failRequest', event, 'BlockedByClient');
    }
    if (errorReason) return responseCommand('Fetch.failRequest', event, errorReason);
    assert(networkId && !watched.has(networkId), 'missing or duplicate budget identity');
    const data = { networkId, fetchId: event.requestId, serverId: responseKey, pauseSeq: pause.seq };
    const budget = responseBudget({ ms: 8000, signal: life.signal, onFailure: error => stop('response_budget', error) });
    const item = { ...data, budget };
    watched.set(networkId, item);
    const key = request.method + ' ' + route;
    const waiting = fifo.get(key) ?? [];
    waiting.push(item);
    fifo.set(key, waiting);
    cdpEvent('fifo_push', { ...data, route, candidates: waiting.map(slot => slot.networkId) });
    const lengths = headers.filter(([name]) => name === 'content-length');
    if (!budget.acceptLength(lengths.length > 1 ? 'duplicate' : lengths[0]?.[1])) {
      return responseCommand('Fetch.failRequest', event, 'Aborted');
    }
    return responseCommand('Fetch.continueResponse', event);
  }

  async function captureResponse(response) {
    const row = localRequest(response.request());
    const headers = selectHeaders(response.headers());
    const serverId = responseId(headers);
    row.serverId = serverId;
    row.status = response.status();
    note('pw_response', { pwId: row.pwId, route: row.route, status: row.status, serverId, headers });
    const key = row.method + ' ' + row.route;
    const waiting = fifo.get(key);
    const candidates = waiting?.map(({ networkId, serverId }) => ({ networkId, serverId })) ?? [];
    const chosen = waiting?.shift();
    if (!waiting?.length) fifo.delete(key);
    const claim = note('fifo_claim', { pwId: row.pwId, route: row.route, serverId, candidates,
      claimedNetworkId: chosen?.networkId ?? null, claimedServerId: chosen?.serverId ?? null });
    captures.push({ row, claim });
    assert(chosen && row.status === 200, 'untracked or unsuccessful browser response');
    const expected = documents.get(row.route) ?? assets.get(row.route);
    assert(expected, 'unexpected response identity');
    const observed = await within(() => chosen.budget.finished, 8000, 'response terminal', life.signal);
    assert(observed > 0 && observed <= bodyLimit, 'response stream size missing or outside bound');
    const body = await within(() => response.body(), 8000, 'response bytes', life.signal);
    row.hashOk = observed === body.length && body.length === expected.bytes && sha256(body) === expected.sha256;
    note('pw_body_identity', { pwId: row.pwId, serverId, networkIdClaimed: chosen.networkId,
      observed, bytes: body.length, sha256: sha256(body), matches: row.hashOk });
    assert(row.hashOk, 'HTTP body identity failed');
  }

  function snapshot() {
    return {
      pwPending: [...requests.values()].filter(row => !row.terminal).map(row => row.pwId),
      networkPending: [...network.values()].filter(row => !row.terminal).map(row => row.networkId),
      watched: [...watched.keys()], pendingCallbacks: pending.size,
      fifo: [...fifo].map(([key, slots]) => ({ key, networkIds: slots.map(slot => slot.networkId) })),
    };
  }

  async function drain(boundary) {
    note('drain_enter', { boundary, snapshot: snapshot() });
    const deadline = performance.now() + 3000;
    let count = -1, quietSince = performance.now();
    while (performance.now() < deadline) {
      life.signal.throwIfAborted();
      if (count !== requests.size || watched.size || pending.size || [...requests.values()].some(row => !row.terminal)) {
        count = requests.size;
        quietSince = performance.now();
      }
      if (performance.now() - quietSince >= 300) return note('drain_exit', { boundary, snapshot: snapshot(), completed: true });
      await delay(25, undefined, { signal: life.signal });
    }
    note('drain_exit', { boundary, snapshot: snapshot(), completed: false });
    throw new Error(`drain exceeded 3000ms: ${boundary}`);
  }

  async function configure() {
    const browser = await life.acquire(`browser-${mode}`, () => chromium.launch({
      executablePath: '/repo/dependencies/browser/headless_shell', headless: true, timeout: 15000,
      args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1',
        '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'],
    }));
    browserVersion = browser.version();
    const context = await life.acquire(`context-${mode}`, () => browser.newContext({
      viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: false,
    }));
    await context.route('**/*', route => monitor('request_guard', async () => {
      const request = route.request();
      const row = localRequest(request);
      const document = documents.has(row.route) && row.resourceType === 'document';
      const asset = assets.has(row.route) && ['script', 'stylesheet', 'fetch'].includes(row.resourceType);
      const allowed = !life.signal.aborted && row.mainFrame && row.method === 'GET' && (document || asset);
      row.allowed = allowed;
      const decision = { pwId: row.pwId, route: row.route, allowed, frameAtRoute: routeName(row.mainFrame ? request.frame().url() : undefined) };
      note('pw_route_decision', decision);
      if (!allowed) {
        stop('request_guard', 'request outside fixed main-frame GET allowlist');
        await route.abort('blockedbyclient');
        return;
      }
      await route.continue();
      note('pw_route_continue_ack', decision);
    }));
    await context.routeWebSocket('**/*', socket => monitor('websocket_guard', async () => {
      stop('websocket_guard', 'unexpected WebSocket');
      await socket.close();
    }));
    life.signal.throwIfAborted();
    page = await context.newPage();
    context.on('page', extra => monitor('page_guard', async () => {
      stop('page_guard', 'unexpected popup');
      await extra.close();
    }));
    page.on('request', request => localRequest(request));
    page.on('requestfinished', request => {
      const row = localRequest(request);
      row.terminal = note('pw_finished', { pwId: row.pwId, route: row.route }).seq;
    });
    page.on('requestfailed', request => {
      const row = localRequest(request);
      row.terminal = note('pw_failed', { pwId: row.pwId, route: row.route, error: safeDetail(request.failure()?.errorText) }).seq;
    });
    page.on('response', response => monitor('pw_response', () => captureResponse(response)));
    page.on('console', message => {
      if (message.type() !== 'error') return;
      const error = message.text().match(/net::ERR_[A-Z0-9_]+/)?.[0] ?? 'other console error';
      note('console_error', { error, route: routeName(message.location().url) });
      stop('console', error);
    });
    page.on('pageerror', error => {
      note('page_error', { errorName: error.name });
      stop('page_error', 'fixture page error');
    });
    cdp = await context.newCDPSession(page);
    targetId = (await cdp.send('Target.getTargetInfo')).targetInfo.targetId;
    cdpEvent('cdp_session_attached', {});
    cdp.on('Page.frameNavigated', ({ frame }) => {
      const route = routeName(frame.url + (frame.urlFragment ?? ''));
      const commit = cdpEvent('cdp_document_commit', { route, frameId: frame.id, loaderId: frame.loaderId, mainFrame: !frame.parentId });
      if (!frame.parentId && documents.has(route)) {
        commits.set(route, commit);
        if (route === newPath) releaseOverlap('new_document_commit');
      }
    });
    cdp.on('Network.requestWillBeSent', event => {
      const { request, requestId: networkId, frameId, loaderId, timestamp, initiator, type, redirectResponse } = event;
      const route = routeName(request.url);
      const row = { networkId, frameId: frameId ?? null, loaderId, route, method: request.method, timestamp,
        initiator: { type: initiator.type, route: routeName(initiator.url) }, resourceType: type ?? null, ...requestMarks(request.headers) };
      const previous = network.get(networkId);
      if (previous?.overlap) row.overlap = true;
      network.set(networkId, row);
      cdpEvent('cdp_request', { ...row, redirectStatus: redirectResponse?.status ?? null });
      if (redirectResponse) stop('network_redirect', 'unexpected redirected hop');
    });
    cdp.on('Network.requestWillBeSentExtraInfo', ({ requestId, headers }) => {
      const marks = requestMarks(headers);
      const row = network.get(requestId);
      if (row && marks.overlap) row.overlap = true;
      if (!row && marks.overlap) network.set(requestId, { networkId: requestId, overlap: true });
      cdpEvent('cdp_request_wire_markers', { networkId: requestId, ...marks });
    });
    cdp.on('Network.responseReceived', event => {
      const { response, requestId: networkId, loaderId, frameId, timestamp } = event;
      const headers = selectHeaders(response.headers);
      cdpEvent('cdp_response', { networkId, loaderId, frameId: frameId ?? null, timestamp, route: routeName(response.url),
        status: response.status, protocol: response.protocol, headers, serverId: responseId(headers),
        fromDiskCache: response.fromDiskCache ?? false, fromPrefetchCache: response.fromPrefetchCache ?? false,
        fromServiceWorker: response.fromServiceWorker ?? false });
    });
    cdp.on('Network.dataReceived', ({ requestId, timestamp, dataLength, encodedDataLength }) => {
      cdpEvent('cdp_data', { networkId: requestId, timestamp, dataLength, encodedDataLength });
      watched.get(requestId)?.budget.chunk(dataLength);
    });
    cdp.on('Network.loadingFinished', ({ requestId, timestamp, encodedDataLength }) => {
      const row = network.get(requestId);
      const event = cdpEvent('cdp_finished', { networkId: requestId, timestamp, encodedDataLength,
        loaderId: row?.loaderId ?? null, frameId: row?.frameId ?? null, route: row?.route ?? 'unknown' });
      if (row) row.terminal = event;
      watched.get(requestId)?.budget.end();
      if (watched.delete(requestId)) cdpEvent('budget_release', { networkId: requestId, terminalSeq: event.seq });
    });
    cdp.on('Network.loadingFailed', data => {
      const { requestId, timestamp, type, errorText, canceled, blockedReason, corsErrorStatus } = data;
      const row = network.get(requestId);
      const event = cdpEvent('cdp_failed', { networkId: requestId, timestamp, type, error: safeDetail(errorText),
        loaderId: row?.loaderId ?? null, frameId: row?.frameId ?? null, route: row?.route ?? 'unknown',
        canceled: canceled ?? null, blockedReason: blockedReason ?? null,
        cors: corsErrorStatus ? { error: corsErrorStatus.corsError, parameter: safeDetail(corsErrorStatus.failedParameter) } : null });
      if (row) row.terminal = event;
      watched.get(requestId)?.budget.fail(new Error('response stream was interrupted'));
      if (watched.delete(requestId)) cdpEvent('budget_release', { networkId: requestId, terminalSeq: event.seq });
    });
    await cdp.send('Page.enable');
    life.signal.throwIfAborted();
    await cdp.send('Network.enable', { maxResourceBufferSize: bodyLimit, maxTotalBufferSize: 2 * bodyLimit });
    life.signal.throwIfAborted();
    cdp.on('Fetch.requestPaused', event => monitor('response_guard', () => onPause(event)));
    await cdp.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Response' }] });
  }

  async function navigate(route) {
    life.signal.throwIfAborted();
    const begin = note('navigate_begin', { route, snapshot: snapshot(),
      heldServerId: pendingOverlap?.id ?? null, heldOpen: Boolean(pendingOverlap && !released && !pendingOverlap.res.destroyed) });
    await page.goto(base + route, { waitUntil: 'domcontentloaded', timeout: 8000 });
    note('navigate_dom_content_loaded', { route, navigationBeginSeq: begin.seq });
  }

  async function journey() {
    await configure();
    if (!actualIndexOnly) {
      phase = 'old_document';
      await navigate(oldPath);
      report.oldDrain = await drain('old_document');
    }
    if (mode === 'B') {
      phase = 'overlap-handshake';
      note('browser_overlap_trigger', { route: targetAsset });
      await page.evaluate(() => window.scTransportOverlap());
      await within(async () => {
        while (!pendingOverlap) await delay(15, undefined, { signal: life.signal });
      }, 3000, 'server overlap handshake', life.signal);
    }
    phase = 'new_document';
    await navigate(newPath);
    if (actualIndexOnly) {
      await page.getByTestId('legacy-backtest-scope-unavailable').getByText('回测模式只能指定一次').waitFor({ timeout: 8000 });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      assert.equal(await page.getByTestId('system-readiness-modal').isVisible(), false);
      assert.equal(await page.locator([
        'portfolio-backtest-workspace', 'scenario-review-workspace', 'backtest-history-workspace',
        'backtest-view-selection', 'research-backtest-selection',
      ].map(id => `[data-testid="${id}"]`).join(',')).count(), 0);
      report.actualIndexDuplicateModeRendered = true;
    }
    report.newDrain = await drain('new_document');
  }

  function summarize() {
    report.failure = life.primary ? safeDetail(life.primary) : null;
    report.stopSeq = stopSeq ?? null;
    const rawTerminals = events.filter(row => ['cdp_failed', 'cdp_fetch_command_error', 'server_injected_disconnect'].includes(row.kind)
      || row.kind === 'server_close' && !row.finished || row.kind === 'cdp_fetch_pause' && row.errorReason);
    report.firstTerminalBeforeStop = rawTerminals.find(row => row.seq < stopSeq) ?? null;
    report.terminalsAfterStop = rawTerminals.filter(row => row.seq >= stopSeq).map(({ seq, kind }) => ({ seq, kind }));
    report.cancellationsAfterStop = rawTerminals.filter(row => row.seq > stopSeq && row.kind === 'cdp_failed'
      && (row.canceled || row.error === 'net::ERR_ABORTED'))
      .map(({ seq, networkId, loaderId, route }) => ({ seq, networkId, loaderId, route }));
    for (const { row, claim } of captures) {
      const ids = [...new Set(events.filter(event => row.serverId && event.serverId === row.serverId
        && (event.kind === 'cdp_fetch_pause' || event.kind === 'cdp_response') && event.networkId)
        .map(event => event.networkId))];
      const known = ids.length === 1 && servers.has(row.serverId);
      report.correlations.push({ pwId: row.pwId, serverId: row.serverId ?? null, claimSeq: claim.seq,
        route: row.route, possibleNetworkIds: ids, networkId: known ? ids[0] : null,
        loaderId: known ? network.get(ids[0])?.loaderId ?? null : null,
        status: !known ? 'unknown' : claim.claimedNetworkId === ids[0] ? 'matched' : 'mismatch',
        hashOk: row.hashOk ?? false });
    }
    const claimed = new Set(captures.map(({ row }) => row.pwId));
    for (const row of requests.values()) {
      if (!claimed.has(row.pwId)) {
        report.correlations.push({ pwId: row.pwId, serverId: null, networkId: null, loaderId: null,
          route: row.route, possibleNetworkIds: [], status: 'unknown', reason: 'no identifiable response claim' });
      }
    }
    report.fifoMismatchesBeforeStop = report.correlations.filter(row => row.status === 'mismatch' && row.claimSeq < stopSeq);
    // A loader identity comes from Page, and a completed transfer is joined through a
    // unique diagnostic response header. An unjoined response is never inferred by URL.
    const complete = route => {
      const loader = documentCommit(route)?.loaderId;
      if (!loader) return false;
      const observed = [...network.values()].filter(row => row.loaderId === loader && !row.overlap);
      if (observed.length !== 1 + assetPaths.length) return false;
      const matching = report.correlations.filter(row => row.loaderId === loader && !servers.get(row.serverId)?.overlap);
      return [route, ...assetPaths].every(asset => {
        const copies = matching.filter(row => row.route === asset);
        return copies.length === 1 && copies[0].status === 'matched' && copies[0].hashOk
          && Boolean(servers.get(copies[0].serverId)?.finished)
          && network.get(copies[0].networkId)?.terminal?.kind === 'cdp_finished';
      });
    };
    const old = documentCommit(oldPath);
    const next = documentCommit(newPath);
    report.fanout = { old: complete(oldPath), new: complete(newPath), oldLoaderId: old?.loaderId ?? null, newLoaderId: next?.loaderId ?? null };
    const start = events.find(row => row.kind === 'navigate_begin' && row.route === newPath);
    const holds = [...servers].filter(([, row]) => row.held);
    const oldNetwork = [...network.values()].filter(row => row.overlap && row.route === targetAsset && row.loaderId === old?.loaderId);
    const oldPw = [...requests.values()].filter(row => row.overlap && row.route === targetAsset && row.frameAtFirstEvent === oldPath);
    const held = mode === 'B' && holds.length === 1 && start?.heldOpen && start.heldServerId === holds[0][0]
      && holds[0][1].held < start.seq;
    const oldTerminal = oldNetwork.length === 1 ? oldNetwork[0].terminal : null;
    report.overlap = { held: Boolean(held), serverId: held ? holds[0][0] : null,
      oldNetworkId: oldNetwork.length === 1 ? oldNetwork[0].networkId : null,
      oldPwId: oldPw.length === 1 ? oldPw[0].pwId : null, oldTerminalSeq: oldTerminal?.seq ?? null,
      relation: held && oldNetwork.length === 1 && oldPw.length === 1 ? 'unique_synthetic_overlap_marker' : 'unknown' };
    const oldControlled = report.overlap.relation !== 'unknown' && oldTerminal && oldTerminal.seq > start.seq;
    const firstAfterStart = rawTerminals.find(row => row.seq > (start?.seq ?? Infinity) && row.seq < stopSeq);
    const failedNew = [...network.values()].filter(row => next && row.loaderId === next.loaderId && row.route === targetAsset);
    const injected = [...servers].filter(([, row]) => row.injected && row.injected < stopSeq);
    const rawInjected = failedNew.length === 1 && injected.length && rawTerminals.find(row => row.networkId === failedNew[0].networkId
      && row.seq > injected[0][1].injected && row.seq < stopSeq
      && (row.kind === 'cdp_failed' || row.kind === 'cdp_fetch_pause' && row.errorReason));
    report.disconnectControl = mode === 'injected' ? {
      serverAttemptsBeforeStop: injected.map(([serverId, row]) => ({ serverId, seq: row.injected })),
      rawNewTerminalBeforeStop: rawInjected || null, wireAssociation: 'unknown_before_headers',
    } : null;
    const oldClean = report.fanout.old && report.oldDrain && !report.oldDrain.snapshot.networkPending.length
      && !report.oldDrain.snapshot.fifo.length;
    const newClean = report.fanout.new && report.newDrain && !report.newDrain.snapshot.networkPending.length
      && !report.newDrain.snapshot.fifo.length;
    const cleanClose = report.cleanup.length === 2 && report.cleanup.every(row => row.status === 'passed');
    if (actualIndexOnly) {
      const observed = report.correlations.filter(row => row.loaderId === next?.loaderId);
      const matched = [newPath, ...requiredInitialAssets].every(route => observed.some(row => row.route === route && row.status === 'matched' && row.hashOk));
      const allMatched = report.correlations.length === requests.size && report.correlations.every(row => row.status === 'matched' && row.hashOk);
      const drained = report.newDrain && !report.newDrain.snapshot.networkPending.length && !report.newDrain.snapshot.fifo.length;
      report.status = cleanClose && matched && allMatched && drained && !report.failure && report.actualIndexDuplicateModeRendered
        ? 'actual_index_n1_completed_without_failure' : 'inconclusive';
      return;
    }
    const traceValid = cleanClose && events.length < 4000 && Boolean(oldClean && start);
    report.status = 'inconclusive';
    if (!traceValid || mode === 'B' && !oldControlled) report.status = 'invalid';
    else if (mode === 'A' && newClean && !report.failure) report.status = 'completed_without_failure';
    else if (mode === 'B' && newClean && !report.failure) report.status = 'overlap_completed_without_new_failure';
    else if (mode === 'B' && report.failure && oldTerminal.kind === 'cdp_failed' && oldTerminal.seq < stopSeq
      && (firstAfterStart?.networkId === oldNetwork[0].networkId || firstAfterStart?.serverId === holds[0][0])) {
      report.status = 'old_overlap_terminal_preceded_stop';
    }
    else if (mode === 'injected' && injected.length && rawInjected && report.failure) report.status = 'injected_pre_stop_terminal_observed';
  }

  try { await within(journey, 24_000, mode, life.signal); }
  catch (error) { stop('driver', error); }
  finally {
    releaseOverlap('branch_bounded_terminal');
    note('context_cleanup_begin', { snapshot: snapshot() });
    await life.finish();
    await life.waitForLate();
    note('context_cleanup_end', { snapshot: snapshot() });
    dispatch = null;
    main.signal.removeEventListener('abort', abortFromMain);
    summarize();
  }
  if (life.cleanup.some(row => row.status !== 'passed')) main.stop(new Error(`context cleanup failed: ${mode}`));
}

function save(hardDeadline = false) {
  const comparison = modes.map(mode => {
    const branch = branches.find(row => row.mode === mode);
    if (!branch) return { mode, status: 'not_run' };
    const { status, stopSeq, firstTerminalBeforeStop, fanout, overlap, disconnectControl, fifoMismatchesBeforeStop } = branch;
    return { mode, status: status ?? 'inconclusive', stopSeq, firstTerminalBeforeStop, fanout, overlap, disconnectControl, fifoMismatchesBeforeStop };
  });
  const a = comparison.find(row => row.mode === 'A')?.status;
  const b = comparison.find(row => row.mode === 'B')?.status;
  const control = comparison.find(row => row.mode === 'injected')?.status;
  let outcome = 'inconclusive';
  if (actualIndexOnly && !hardDeadline && !main.primary && main.cleanup.length === 1
    && main.cleanup.every(row => row.status === 'passed') && comparison[0]?.status === 'actual_index_n1_completed_without_failure') {
    outcome = 'actual_index_n1_passed_in_private_static_fixture';
  }
  if (!hardDeadline && !main.primary && control === 'injected_pre_stop_terminal_observed'
    && main.cleanup.length === 1 && main.cleanup.every(row => row.status === 'passed')) {
    if (a === 'completed_without_failure' && b === 'overlap_completed_without_new_failure') outcome = 'narrowed_under_fixture';
    if (a === 'completed_without_failure' && b === 'old_overlap_terminal_preceded_stop') outcome = 'old_overlap_mechanism_observed_under_fixture';
  }
  if (outputFd !== undefined) {
    try {
      fs.writeFileSync(outputFd, JSON.stringify({
        outcome, rootCause: 'not_established', synthetic_document: !actualIndexOnly, productAcceptance: false, n1Acceptance: false,
        actualIndexOnly, normalFrontendVerified: false,
        isolation, base: base ?? null, manifestSha256, browserVersion: browserVersion ?? null,
        fixtureServer: 'HTTP/1.1 loopback, fixed identity-encoded bodies, no-store',
        assets: assets ? [...assets].map(([path, { bytes, sha256 }]) => ({ path, bytes, sha256 })) : [],
        elapsedMs: performance.now() - startTime, hardDeadline, interrupted: interrupted ?? null,
        failure: main.primary ? safeDetail(main.primary) : null, cleanup: main.cleanup, comparison, branches,
      }, null, 2) + '\n');
    } finally { fs.closeSync(outputFd); outputFd = undefined; }
  }
  console.log(`navigation transport diagnostic: ${outcome}`);
  return outcome;
}

for (const name of ['SIGINT', 'SIGTERM']) process.on(name, () => {
  interrupted ??= name;
  main.stop(new Error(`interrupted by ${name}`));
});
const cutoff = setTimeout(() => {
  main.stop(new Error('hard cutoff reached'));
  try { save(true); } finally { process.exit(124); }
}, hardMs);
try {
  preflight();
  const server = await main.acquire('server', openServer);
  assert.equal(server.address.address, '127.0.0.1');
  assert(server.address.port !== 3000);
  base = `http://127.0.0.1:${server.address.port}`;
  configureDocuments();
  ({ chromium } = await within(() => import('/repo/dependencies/playwright-core/index.mjs'), 8000, 'sealed Playwright import', main.signal));
  for (const mode of modes) await within(() => runBranch(mode), 35_000, mode, main.signal);
} catch (error) {
  main.stop(error);
  console.error(safeDetail(error));
} finally {
  await main.finish();
  await main.waitForLate();
  clearTimeout(cutoff);
  const outcome = save();
  if (interrupted) process.exitCode = interrupted === 'SIGINT' ? 130 : 143;
  else if (outcome === 'inconclusive') process.exitCode = 1;
}
