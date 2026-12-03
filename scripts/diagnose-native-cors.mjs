import fs from 'node:fs';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { servedLifecycle, within } from './mainline-served-lifecycle.mjs';
import { normalAppOrigin, normalApiOrigin, preheatCorsPolicy } from './native-candidate-artifacts.mjs';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
assert.equal(process.cwd(), '/repo/backend');
assert.deepEqual(fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
  .filter(row => row.includes(':')).map(row => row.split(':')[0].trim()), ['lo']);
for (const file of ['/mnt/c', '/repo/backend/data', '/repo/docs/g1-input', '/repo/frontend/.env']) assert(!fs.existsSync(file));
const out = '/work/results/native-cors-minimal.json';
const life = servedLifecycle({ journeyMs: 35_000, closeMs: 5000 });
const requests = [], observations = [], errors = [];
const suffix = '/api/v1/alerts/unread?userId=default&limit=30';
let phase = 'setup', failure = null;
const wait = (action, label, ms = 8000) => within(action, ms, label, life.signal);

function serve(port, handler) {
  return new Promise((resolve, reject) => {
    const server = createServer(handler);
    server.once('error', reject);
    server.listen({ host: '::', port, ipv6Only: false }, () => {
      server.removeListener('error', reject);
      server.on('error', error => life.stop(error));
      resolve({ close: () => new Promise((done, fail) => {
        server.close(error => error ? fail(error) : done());
        server.closeAllConnections();
      }) });
    });
  });
}

try {
  await life.acquire('probe-document-server', () => serve(4173, (request, response) => {
    if (request.method !== 'GET' || !['/', '/favicon.ico'].includes(request.url)) {
      errors.push('unexpected probe document request'); response.writeHead(403).end(); return;
    }
    response.writeHead(request.url === '/' ? 200 : 404, { 'Content-Type': 'text/html', 'Cache-Control': 'no-store' });
    response.end(request.url === '/' ? '<!doctype html><html><head><title>Private CORS probe</title></head><body></body></html>' : '');
  }));
  await life.acquire('synthetic-api', () => serve(4000, (request, response) => {
    const row = { phase, method: request.method, suffix: request.url, host: request.headers.host,
      origin: request.headers.origin, requestedMethod: request.headers['access-control-request-method'],
      requestedHeaders: request.headers['access-control-request-headers'], deniedHeaderPresent: request.headers['x-fams-denied'] !== undefined };
    const policy = preheatCorsPolicy(row);
    row.status = row.deniedHeaderPresent ? 403 : policy.status;
    requests.push(row);
    const headers = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
    if ([200, 204].includes(row.status)) headers['Access-Control-Allow-Origin'] = normalAppOrigin;
    if (row.status === 204) Object.assign(headers, { 'Access-Control-Allow-Methods': 'GET', 'Access-Control-Allow-Headers': 'Content-Type' });
    response.writeHead(row.status, headers);
    response.end(row.status === 204 ? undefined : JSON.stringify(row.status === 200 ? [] : { error: policy.reason }));
  }));
  const { chromium } = await import('/repo/dependencies/playwright-core/index.mjs');
  const browser = await life.acquire('browser', () => chromium.launch({
    executablePath: '/repo/dependencies/browser/headless_shell', headless: true, timeout: 15000,
    args: ['--no-proxy-server', '--no-zygote', '--in-process-gpu', '--num-raster-threads=1',
      '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'],
  }));
  for (const routed of [true, false]) {
    phase = routed ? 'routed-context' : 'fresh-unrouted-context';
    const context = await life.acquire(phase, () => browser.newContext({ serviceWorkers: 'block' }));
    const page = await context.newPage();
    page.on('pageerror', error => errors.push(error.message));
    if (routed) await context.route('**/*', route => route.continue());
    await page.goto(normalAppOrigin + '/', { waitUntil: 'load', timeout: 5000 });
    const start = requests.length;
    const result = await wait(() => page.evaluate(async url => {
      const response = await fetch(url, { headers: { 'Content-Type': 'application/json' } });
      const body = await response.json();
      let denied = false;
      try { await fetch(url, { headers: { 'X-FAMS-Denied': '1' } }); }
      catch (error) { denied = error instanceof TypeError; }
      return { status: response.status, body, denied };
    }, normalApiOrigin + suffix), phase + ' requests');
    assert.deepEqual(result, { status: 200, body: [], denied: true });
    const rows = requests.slice(start);
    const observation = { phase, result, options: rows.filter(row => row.method === 'OPTIONS').length,
      forbiddenGetReachedServer: rows.some(row => row.method === 'GET' && row.deniedHeaderPresent) };
    observations.push(observation);
    if (routed) {
      try { await wait(() => context.unrouteAll({ behavior: 'wait' }), 'unrouteAll', 3000); observation.unrouteAll = 'resolved'; }
      catch (error) { observation.unrouteAll = error.message; }
    } else {
      assert(rows.some(row => row.method === 'OPTIONS' && row.requestedHeaders === 'content-type' && row.status === 204));
      assert(rows.some(row => row.method === 'OPTIONS' && row.requestedHeaders === 'x-fams-denied' && row.status === 403));
      assert.equal(observation.forbiddenGetReachedServer, false);
    }
    await wait(() => context.close(), phase + ' close', 5000);
  }
  assert.deepEqual(errors, []);
} catch (error) { failure = error.message; }
finally {
  await life.finish();
  fs.writeFileSync(out, JSON.stringify({ status: failure ? 'failed' : 'passed', phase, failure, observations, requests,
    errors, cleanup: life.cleanup, syntheticOnly: true, productAcceptance: false, productionCorsVerified: false }, null, 2));
}
if (failure || life.cleanup.some(row => row.status !== 'passed')) process.exitCode = 1;
