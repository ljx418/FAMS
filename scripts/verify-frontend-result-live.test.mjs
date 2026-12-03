import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import {
  assertOwnedVerificationEntry, resourceFailure, twoPageDeltaRequest, verificationProfile,
} from './mainline-owned-verification-scope.mjs';
import { servedLifecycle } from './mainline-served-lifecycle.mjs';
import {
  apiOrigin, assertComparisonMetric, assertLiveOutputAvailable, browserTransport, candidate, closeBrokerReminder, closeViewportContext,
  comparisonMetricValues, createResponseClosures, deltaCandidate, describeScopeLog, followupOutput, frontendOrigin, getActual, inspectBootstrap, inspectHistory,
  inspectPerformanceCapabilities, isPerformanceSessionAttempt, liveOutput, measureViewportTarget, observeBrowserProcess,
  parseLiveEntry, parseLiveRequest, performanceCapabilities, renderLiveHtml, reportStatus, requestDecision, requestFileFor,
  responseStageDecision, selectHistory, validateBootstrapResponseHeaders, verifyDeltaInstallBinding, verifyDeltaMetricPredecessor,
  verifyInstallReceipt, verifyInstallation, verifySourceCookieFailure, verifySourcePredecessor,
} from './verify-frontend-result-live.mjs';

const sha = content => createHash('sha256').update(content).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value));
const [A, B, foreign] = [1, 2, 3].map(n => n + '0000000-0000-4000-8000-000000000000');
const planHash = 'a'.repeat(64);
const observation = '/mnt/c/Users/Administrator/AppData/Local/FAMS/native-publication-recovery/observation-frontend-install-synthetic';
const installPlan = encode({ syntheticFixture: 'code-plan bytes' });
const binding = 'b'.repeat(64);
const scope = { userId: 'default', family: 'alipay-comparison', activePlanHash: planHash, operationIds: [A, B] };
const model = () => ({
  schemaVersion: 'fams.frontend-result-live-request.v1', status: 'active', frontendOrigin, apiOrigin,
  target: '/mnt/c/workspace/financial-asset-manager', candidate: { ...candidate }, scope: structuredClone(scope),
  observation, installation: { bindingSha256: binding, planSha256: sha(installPlan), resultSha256: 'c'.repeat(64) },
});
function request(overrides = {}) {
  const bytes = encode({ ...model(), ...overrides });
  return parseLiveRequest(bytes, sha(bytes));
}
const install = () => ({
  schemaVersion: 'fams.native.maintenance.result.v1', synthetic: false, status: 'CODE_INSTALLED_SELF_CHECK_PENDING',
  code: 'CODE_INSTALLED_SELF_CHECK_PENDING', planSha: sha(installPlan), releaseBindingSha: binding,
  recovery: { observation }, primary: null, secondary: [], databaseNotTouched: true,
  services: { status: 'NO_PROCESS_ACTIONS', effects: [] },
  profile: { status: 'CODE_INSTALLED_SELF_CHECK_PENDING', synthetic: false, planSha: sha(installPlan),
    codeBackup: { kind: 'frontend_code_only', recoverable: true } },
  served: { status: 'pending', identityVerified: true, assetsVerified: true, indexSha: candidate.indexSha256, staticAssets: 8 },
});
const proofRequest = bytes => request({ installation: { ...model().installation, resultSha256: sha(bytes) } });

test('exact request hash binds 086 and future authorized scope', () => {
  assert.deepEqual(request().scope, scope);
  assert.throws(() => parseLiveRequest(encode(model()), 'a'.repeat(64)), { code: 'LIVE_REQUEST_SHA_MISMATCH' });
  assert.throws(() => request({ status: 'pending' }), { code: 'LIVE_REQUEST_PENDING', blocked: true });
  assert.throws(() => request({ installation: null }), { code: 'LIVE_INSTALLATION_PROOF_REQUIRED', blocked: true });
});
test('host, ports, candidate, observation and user cannot drift', () => {
  for (const override of [
    { target: '/tmp/elsewhere' }, { frontendOrigin: 'http://localhost:3000' }, { apiOrigin: 'http://localhost:4001' },
    { candidate: { ...candidate, jobId: 'fams-mainline-integration-077' } },
  ]) assert.throws(() => request(override), { code: 'LIVE_TARGET_OR_CANDIDATE_MISMATCH' });
  assert.throws(() => request({ observation: observation + '/../any' }), { code: 'LIVE_INSTALLATION_PROOF_REQUIRED' });
  for (const change of [{ userId: 'other' }, { family: 'portfolio.strategy_backtest' }, { operationIds: [A, A] },
    { operationIds: [A, B, foreign] }, { operationIds: ['latest'] }, { activePlanHash: 'anything' },
    { operationIds: ['ac3e3a1b-57ca-4794-8ecf-5ad3a95e3e5a'] }]) {
    assert.throws(() => request({ scope: { ...scope, ...change } }), { code: 'LIVE_SCOPE_REFUSED' });
  }
});
test('installed-and-static receipt required, not a success claim for browser', () => {
  const good = encode(install());
  assert.equal(verifyInstallReceipt(proofRequest(good), good).served.status, 'pending');
  assert.throws(() => verifyInstallReceipt(request(), good), { code: 'INSTALLATION_RECEIPT_SHA_MISMATCH' });
  for (const change of [{ status: 'NOT_STARTED' }, { status: 'CODE_ROLLBACK_COMPLETE' }, { synthetic: true },
    { secondary: [{ code: 'IO' }] }, { databaseNotTouched: false }, { recovery: { observation: observation + '-other' } },
    { services: { status: 'NO_PROCESS_ACTIONS', effects: ['service mutation'] } },
    { served: { ...install().served, indexSha: 'd'.repeat(64) } },
    { served: { ...install().served, assetsVerified: false } }]) {
    const bytes = encode({ ...install(), ...change });
    assert.throws(() => verifyInstallReceipt(proofRequest(bytes), bytes), { code: 'INSTALLATION_NOT_PROVEN' });
  }
});
test('wrong plan and candidate manifest hashes refuse before any transport', () => {
  const resultBytes = encode(install());
  assert.throws(() => verifyInstallation(proofRequest(resultBytes), { resultBytes, planBytes: encode({}) }),
    { code: 'INSTALLATION_PLAN_SHA_MISMATCH' });
  assert.throws(() => verifyInstallation(proofRequest(resultBytes), { resultBytes, planBytes: installPlan, manifestBytes: encode({}) }),
    { code: 'CANDIDATE_MANIFEST_SHA_MISMATCH' });
});

const detail = id => '/api/v1/portfolio-backtest/alipay-comparison/runs/' + id + '?userId=default';
const assets = new Map([['/assets/index-A.js', {}]]);
const decision = (address, extra = {}) => requestDecision({ method: 'GET', address, scope, assets, channel: 'browser', ...extra });
test('actual GET reader accepts a valid stream with the real responseBudget helper', async t => {
  let calls = 0;
  t.mock.method(globalThis, 'fetch', async (address, options) => {
    calls++;
    assert.equal(address, apiOrigin + '/health');
    assert.equal(options.redirect, 'manual');
    assert.equal(options.cache, 'no-store');
    return new Response('ok', { status: 200, headers: { 'Content-Length': '2' } });
  });
  const got = await getActual(apiOrigin + '/health', 8, { request: request(), assets }, new AbortController().signal);
  assert.equal(got.status, 200);
  assert.equal(got.bytes.toString(), 'ok');
  assert.equal(calls, 1);
});
test('actual GET reader refuses oversized declared and decoded bodies without network', async t => {
  let reply;
  t.mock.method(globalThis, 'fetch', async () => reply);
  const read = () => getActual(apiOrigin + '/health', 2, { request: request(), assets }, new AbortController().signal);
  reply = new Response('oversized', { status: 200, headers: { 'Content-Length': '9' } });
  await assert.rejects(read, { code: 'LIVE_RESPONSE_LIMIT' });
  reply = new Response('oversized', { status: 200 });
  await assert.rejects(read, { code: 'LIVE_RESPONSE_LIMIT' });
});
test('browser allows only declared main-frame route, static pin, shell and exact business GETs', () => {
  assert.equal(decision(frontendOrigin + '/strategy-run/portfolio', { mainFrame: true, navigation: true }), 'allowed');
  assert.equal(decision(frontendOrigin + '/strategy-run/portfolio', { mainFrame: false, navigation: true }), 'document_scope');
  assert.equal(decision(frontendOrigin + '/strategy-run/portfolio?userId=other', { mainFrame: true, navigation: true }), 'document_scope');
  const valid = ['/assets/index-A.js', detail(A), detail(B), '/api/v1/platform-workflow/v2/capabilities',
    '/api/v1/investment-policy/current?userId=default', '/api/v1/portfolio-backtest/alipay-comparison/runs?userId=default&limit=10'];
  for (const value of valid) assert.equal(decision(frontendOrigin + value), 'allowed', value);
  assert.equal(decision(apiOrigin + '/health'), 'allowed');
  assert.equal(decision(apiOrigin + '/api/v1/alerts/unread?userId=default&limit=30'), 'allowed');
  assert.equal(decision(apiOrigin + detail(A)), 'api_scope');
  assert.equal(decision(apiOrigin + detail(A), { channel: 'technical' }), 'allowed');
  assert.notEqual(decision(apiOrigin + detail(foreign), { channel: 'technical' }), 'allowed');
});
test('allowlist rejects write verbs, method overrides, noncanonical URLs, user or query drift', () => {
  for (const method of ['POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS', 'HEAD']) {
    assert.equal(decision(frontendOrigin + detail(A), { method }), 'method_or_override');
  }
  assert.equal(decision(frontendOrigin + detail(A), { header: true }), 'method_or_override');
  for (const denied of [
    'https://example.invalid/health', 'http://127.0.0.1:4000/health', 'http://other@localhost:4000/health',
    frontendOrigin + '/assets/index-A.js?cache=1', frontendOrigin + '/assets/../assets/index-A.js',
    frontendOrigin + detail(A) + '&userId=other', frontendOrigin + detail(A).replace('default', 'other'),
    frontendOrigin + detail(A) + '&download=true', frontendOrigin + detail(foreign), frontendOrigin + detail(A) + '#f',
    frontendOrigin + '/api/v1/research-history/session', frontendOrigin + '/api/v1/operations/' + A,
    frontendOrigin + '/api/v1/portfolio-backtest/runs/' + A + '?userId=default',
  ]) assert.notEqual(decision(denied), 'allowed', denied);
});
test('execution batches needs preselected active plan and fixed query', () => {
  const route = plan => frontendOrigin + '/api/v1/portfolio-execution/batches?userId=default&planHash=' + plan + '&limit=50';
  assert.equal(decision(route(planHash)), 'allowed');
  assert.equal(decision(route('b'.repeat(64))), 'unbound_active_plan');
  assert.equal(decision(route(planHash), { scope: { ...scope, activePlanHash: null } }), 'unbound_active_plan');
  assert.equal(decision(route(planHash).replace('limit=50', 'limit=51')), 'unbound_active_plan');
});
test('network response pause refuses redirects before any new hop', () => {
  for (const status of [301, 302, 303, 307, 308]) assert.equal(responseStageDecision(status), 'redirect');
  for (const status of [200, 401, 404, 500]) assert.equal(responseStageDecision(status), 'continue_original');
  assert.equal(responseStageDecision(undefined), 'unavailable');
});

const summary = (id, status = 'completed') => ({ operationId: id, status });
test('selection preserves approved order and blocked missing instead of selecting another record', () => {
  const list = { runs: [summary(foreign), summary(B), summary(A, 'partial')] };
  assert.deepEqual(selectHistory(list, scope), { available: [{ id: A, status: 'partial' }, { id: B, status: 'completed' }], missing: [] });
  assert.deepEqual(selectHistory([summary(foreign), summary(B, 'failed')], scope), { available: [], missing: [A, B] });
  assert.deepEqual(selectHistory([summary(A)], scope), { available: [{ id: A, status: 'completed' }], missing: [B] });
  assert.throws(() => selectHistory([summary(A), summary(A)], scope), { code: 'DUPLICATE_ALIPAY_OPERATION' });
  assert.throws(() => selectHistory([{ ...summary(A), userId: 'foreign' }], scope), { code: 'ALIPAY_USER_IDENTITY' });
  assert.throws(() => selectHistory([summary(A), summary(A.slice(0, -1) + '8')], scope), { code: 'ALIPAY_TABLE_ID_AMBIGUOUS' });
  assert.throws(() => selectHistory({}, scope), { code: 'INCOMPATIBLE_ALIPAY_LIST' });
});
test('inspect actual comparison DTO identity, status, date and unavailable evidence', () => {
  const row = { id: A, status: 'partial' };
  const json = { schemaVersion: 'portfolio.alipay_comparison.saved_run_detail.v1', operationId: A, status: 'partial',
    study: { userId: 'default', period: { startDate: '2000-01-01', endDate: '2000-01-02' }, strategies: [{ strategyId: 'synthetic' }] },
    tradeAdvice: null };
  assert.equal(inspectHistory(200, encode(json), row).day, '2000-01-02');
  assert.throws(() => inspectHistory(404, encode({}), row), { code: 'ALIPAY_DETAIL_UNAVAILABLE', blocked: true });
  for (const change of [{ operationId: B }, { status: 'completed' }, { schemaVersion: 'portfolio.strategy_backtest.saved_run.v1' },
    { study: { ...json.study, userId: 'foreign' } }]) {
    assert.throws(() => inspectHistory(200, encode({ ...json, ...change }), row), { code: 'ALIPAY_DETAIL_IDENTITY' });
  }
  assert.throws(() => inspectHistory(200, encode({ ...json, study: null }), row), { code: 'ALIPAY_STORED_STUDY_MISSING' });
  assert.throws(() => inspectHistory(200, encode({ ...json, tradeAdvice: {} }), row), { code: 'ALIPAY_PARTIAL_ADVICE_CONFLICT' });
});
test('HTML escapes values, limits image links, and refuses green on missing or failed evidence', () => {
  const report = { status: 'passed', real: true, synthetic: false, requestSha256: '<svg onload="bad()">', gaps: ['<script>bad()</script>'],
    steps: Object.fromEntries(['static', 'api', 'history', 'race', 'cancel', 'images', 'cleanup'].map(key =>
      [key, { status: 'passed', evidence: '<img onerror=bad()>' }])),
    images: [390, 768, 1440].map(width => ({ width, file: 'frontend-result-live-' + width + '.png',
      operationId: A, day: '2000-01-02', collapsed: true, sha256: planHash })) };
  const rendered = renderLiveHtml(report);
  assert.match(rendered, /class="passed"/);
  assert.match(rendered, /href="frontend-result-live-390\.png"/);
  assert.doesNotMatch(rendered, /<script|<svg|<img onerror/);
  assert.match(rendered, /&lt;script&gt;/);
  assert.equal(reportStatus({ ...report, images: report.images.slice(1) }), 'blocked');
  assert.equal(reportStatus({ ...report, synthetic: true }), 'blocked');
  assert.equal(reportStatus({ ...report, steps: { ...report.steps, race: { status: 'blocked' } } }), 'blocked');
  const unsafe = renderLiveHtml({ ...report, status: 'failed', images: [{ ...report.images[0], file: 'https://example.invalid/' }] });
  assert.match(unsafe, /class="failed"/);
  assert.doesNotMatch(unsafe, /class="passed"|example\.invalid/);
  for (const status of ['timeout', 'cancelled', 'not_run']) assert.doesNotMatch(renderLiveHtml({ ...report, status }), /class="passed"/);
});
test('fixed new supervisor argv, old entries maintain prior decisions', () => {
  const native = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
  const entry = native + '/scripts/verify-frontend-result-live.mjs';
  const out = '/home/administrator/.local/share/fams-platform/frontend-result-live-Ab32Cd';
  const args = ['--owned-child', observation + '/frontend-result-live-request.json', planHash, out];
  assert.doesNotThrow(() => assertOwnedVerificationEntry(entry, args, out));
  for (const bad of [
    args.slice(0, -1), ['--request', ...args.slice(1)], [args[0], '/tmp/unapproved.json', ...args.slice(2)],
    [args[0], args[1], 'bad-sha', out], [...args.slice(0, -1), out + '-x'], [...args, '--extra'],
  ]) assert.throws(() => assertOwnedVerificationEntry(entry, bad, out));
  assert.throws(() => assertOwnedVerificationEntry('/usr/bin/node', args, out));
  assert.doesNotThrow(() => assertOwnedVerificationEntry(native + '/scripts/mainline-native-maintenance.mjs', ['--resume', 'existing'], out));
  assert.doesNotThrow(() => assertOwnedVerificationEntry(native + '/scripts/verify-mainline-owned-verification-scope.mjs', ['--smoke-child'], out));
  assert.doesNotThrow(() => assertOwnedVerificationEntry('/mnt/c/workspace/financial-asset-manager/docs/audits/platform-productization-2026-11-21/SC_CONTROLLED_INTEGRATION_CAPTURE_20261202.mjs', ['existing'], out));
});

test('incident drain rejects held response and redirect after freeze, preserves untouched positive response', async () => {
  const sent = [];
  const broker = createResponseClosures(async (method, fields) => sent.push([method, fields]), () => false);
  broker.register('ordinary', 'n0');
  assert.equal(await broker.settle('ordinary', false), 'original_response_resumed');
  broker.register('held', 'n1');
  broker.register('redirect', 'n2');
  broker.freeze();
  const raced = broker.settle('redirect', false);
  await broker.drain();
  assert.equal(await raced, 'blocked');
  assert.equal(broker.pending, 0);
  assert.deepEqual(sent, [
    ['Fetch.continueResponse', { requestId: 'ordinary' }],
    ['Fetch.failRequest', { requestId: 'redirect', errorReason: 'BlockedByClient' }],
    ['Fetch.failRequest', { requestId: 'held', errorReason: 'BlockedByClient' }],
  ]);
});

test('incident drain distinguishes confirmed cancelled ID from protocol failure and still drains other slots', async () => {
  const sent = [];
  const broker = createResponseClosures(async (method, { requestId }) => {
    sent.push(requestId);
    if (requestId === 'retired') throw new Error('Protocol error (Fetch.continueResponse): Invalid InterceptionId.');
    if (requestId === 'bad') throw new Error('WebSocket disconnected');
  }, id => id === 'net-retired' || id === 'net-bad');
  broker.register('retired', 'net-retired');
  assert.equal(await broker.settle('retired', false), 'original_request_already_retired');
  broker.register('bad', 'net-bad');
  broker.register('next', 'net-next');
  await assert.rejects(() => broker.drain(), /WebSocket disconnected/);
  assert.deepEqual(sent, ['retired', 'bad', 'next']);
  assert.equal(broker.pending, 1);
});

test('incident context teardown drains before closing page and records failing context without masking it', async () => {
  const seen = [], evidence = [];
  const page = { isClosed: () => false, async close(options) { seen.push(options.runBeforeUnload); } };
  const context = { async close() { seen.push('context'); throw new Error('context close refused\nunused text'); } };
  await assert.rejects(() => closeViewportContext({ context, page, drain: async () => seen.push('drain'), evidence }),
    /context close refused/);
  assert.deepEqual(seen, ['drain', false, 'context']);
  assert.equal(evidence[2].status, 'failed');
  assert.equal(evidence[2].closeError, 'context close refused');
  assert.equal(evidence[2].closeKind, 'action_error');
});

test('incident actual capture helper retains close order and primary error after journey abort', async () => {
  const { captureViewport } = await import('/mnt/c/workspace/financial-asset-manager/docs/audits/platform-productization-2026-11-21/SC_CONTROLLED_INTEGRATION_CAPTURE_20261202.mjs');
  const life = servedLifecycle({ journeyMs: 2000, closeMs: 1000 });
  const events = [];
  const evidence = [];
  const expected = new Error('viewport synthetic failure');
  try {
    await assert.rejects(() => captureViewport(life, 1440, {
      launch: async () => ({ close: async () => { events.push('process'); } }),
      connect: async () => ({
        close: async () => { events.push('connection'); },
        newContext: async () => ({
          close: () => closeViewportContext({
            context: { close: async () => { events.push('context'); } },
            page: { isClosed: () => false, close: async () => { events.push('page'); } },
            drain: async () => { assert(life.signal.aborted); await Promise.resolve(); events.push('drain'); },
            evidence,
          }),
        }),
      }),
    }, async () => { life.fail('test_viewport', expected); throw expected; }), error => error === expected);
  } finally { await life.finish(); }
  assert.deepEqual(events, ['drain', 'page', 'context', 'connection', 'process']);
  assert(evidence.every(row => row.status === 'passed'));
  assert(life.cleanup.every(row => row.status === 'passed'));
});

test('incident browser process observes owned PID, signal and bounded technical stderr', () => {
  const child = new EventEmitter();
  child.pid = 1234;
  child.stderr = new EventEmitter();
  child.exitCode = child.signalCode = null;
  const written = [];
  const evidence = observeBrowserProcess(child, (stage, row) => { written.push([stage, row]); });
  child.stderr.emit('data', Buffer.from('private body\nReceived sig'));
  child.stderr.emit('data', Buffer.from('nal 5 private content\n[12:34:1202/191235.1:WARNING:process.cc(23)] account data\n'));
  for (let i = 0; i < 25; i++) child.stderr.emit('data', Buffer.from('#1 0x1234 private content\n'));
  child.emit('exit', null, 'SIGTRAP');
  child.emit('close');
  assert.deepEqual(written.map(([stage]) => stage), ['launched', 'exit', 'stderr']);
  assert.equal(written[1][1].pid, 1234);
  assert.equal(evidence.exit.signal, 'SIGTRAP');
  assert.equal(evidence.stderr.technical.length, 24);
  assert.doesNotMatch(JSON.stringify(written), /private|account data/);
});

test('incident geometry records obstruction ancestry and keeps exact center hit assertion', () => {
  const style = { position: 'sticky', overflowX: 'clip', overflowY: 'visible' };
  const box = { top: 52, bottom: 66, left: 20, right: 120, height: 14, width: 100 };
  const header = { tagName: 'HEADER', parentElement: null, getAttribute: () => null, getBoundingClientRect: () => box, scrollTop: 38 };
  const el = { parentElement: header, getBoundingClientRect: () => box, contains: hit => hit === el };
  const state = {
    innerWidth: 1440, innerHeight: 1000, scrollX: 0, scrollY: 100, getComputedStyle: () => style,
    document: { querySelector: () => header, elementFromPoint: (x, y) => { assert.deepEqual([x, y], [70, 59]); return header; } },
  };
  const restore = Object.fromEntries(Object.keys(state).map(key => [key, Object.getOwnPropertyDescriptor(globalThis, key)]));
  try {
    Object.assign(globalThis, state);
    const blocked = measureViewportTarget(el);
    assert.equal(blocked.exposed, false);
    assert.deepEqual(blocked.hitAncestors, [{ tag: 'HEADER', target: null, position: 'sticky' }]);
    assert.equal(blocked.containers[0].scrollTop, 38);
    Object.assign(el, { tagName: 'DIV', getAttribute: () => 'portfolio-result-source' });
    document.elementFromPoint = () => el;
    assert.equal(measureViewportTarget(el).exposed, true);
  } finally {
    for (const [key, descriptor] of Object.entries(restore)) {
      if (descriptor) Object.defineProperty(globalThis, key, descriptor);
      else delete globalThis[key];
    }
  }
});

test('incident followup binds exact original request and observation in both entry points', () => {
  const native = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
  const entry = native + '/scripts/verify-frontend-result-live.mjs';
  const original = observation.replace(/-synthetic$/, '-mainline-front-results-20261203');
  const file = original + '/frontend-result-live-request.json';
  const originalSha = 'c1fac338632aa112efc8917286ba660fe8608787de58e46472c1dd2a7756e092';
  const installSha = 'ba05c73568fb380f73f18696e52cc48c8be32879f54ef3a33f92fce1be86e7dd';
  const out = '/home/administrator/.local/share/fams-platform/frontend-result-live-Ab32Cd';
  const args = ['--owned-followup-viewport-close', file, originalSha, out];
  const proof = { observation: original, installation: { resultSha256: installSha } };
  assert.equal(followupOutput(file, originalSha, proof), original + '/followup-viewport-close');
  assert.doesNotThrow(() => assertOwnedVerificationEntry(entry, args, out));
  assert.throws(() => followupOutput(file, planHash, proof), { code: 'VIEWPORT_FOLLOWUP_REFUSED' });
  assert.throws(() => followupOutput(file, originalSha, { ...proof, installation: { resultSha256: planHash } }),
    { code: 'VIEWPORT_FOLLOWUP_REFUSED' });
  assert.throws(() => assertOwnedVerificationEntry(entry, [args[0], observation + '/frontend-result-live-request.json', ...args.slice(2)], out));
  assert.throws(() => assertOwnedVerificationEntry(entry, [args[0], file, planHash, out], out));
});

function reminderPage(items, { modal = false, closes = true } = {}) {
  const clicks = [];
  const title = (text, field) => ({ text, field, and: locator => title(locator.text, field) });
  const notices = (choose = () => true) => {
    const visible = () => items.filter(item => item.visible && choose(item));
    return {
      count: async () => visible().length,
      filter: ({ has }) => notices(item => item[has.field] === has.text),
      async waitFor(options) {
        assert.deepEqual(options, { state: 'hidden', timeout: 2000 });
        if (visible().length) throw new Error('still visible');
      },
      locator(selector) {
        assert.equal(selector, 'a.ant-notification-notice-close[aria-label="Close"]:visible');
        return {
          count: async () => visible().filter(item => item.hasClose).length,
          isEnabled: async () => !visible()[0].disabled,
          async click(options) {
            assert.deepEqual(options, { timeout: 2000 });
            const [item] = visible();
            clicks.push(item.title);
            if (closes) item.visible = false;
          },
        };
      },
    };
  };
  return {
    clicks,
    locator(selector) {
      if (selector === '.ant-notification-notice:visible') return notices();
      if (selector === '.ant-notification-notice-message') return title(undefined, 'title');
      assert(selector.includes('[role="dialog"]:visible'));
      return { count: async () => Number(modal) };
    },
    getByText(text, options) {
      assert.deepEqual(options, { exact: true });
      return title(text);
    },
  };
}

const brokerTitle = '券商波动交易复盘提醒';
const notice = (overrides = {}) => ({ title: brokerTitle, visible: true, hasClose: true, ...overrides });

test('recovery closes the exact visible broker reminder with its UI control', async () => {
  const item = notice();
  const page = reminderPage([item, notice({ title: '其他提醒', visible: false })]);
  const evidence = { appeared: null, closed: false };
  await closeBrokerReminder(page, evidence);
  assert.deepEqual(evidence, { appeared: true, closed: true });
  assert.deepEqual(page.clicks, [brokerTitle]);
  assert.equal(item.visible, false);
});

test('recovery records absent reminder without a synthetic close', async () => {
  const page = reminderPage([notice({ visible: false })]);
  const evidence = { appeared: null, closed: false };
  await closeBrokerReminder(page, evidence);
  assert.deepEqual(evidence, { appeared: false, closed: false });
  assert.deepEqual(page.clicks, []);
});

test('recovery refuses lookalikes, description matches, duplicate notices and risk overlays without a click', async () => {
  for (const page of [
    reminderPage([notice({ title: brokerTitle + '（其他）' })]),
    reminderPage([notice({ title: '其他提醒', description: brokerTitle })]),
    reminderPage([notice(), notice({ title: '未知提醒' })]),
    reminderPage([notice(), notice()]),
    reminderPage([notice()], { modal: true }),
  ]) {
    const evidence = { appeared: null, closed: false };
    await assert.rejects(() => closeBrokerReminder(page, evidence), { code: 'UNEXPECTED_RESULT_OVERLAY' });
    assert.equal(evidence.closed, false);
    assert.deepEqual(page.clicks, []);
  }
});

test('recovery refuses a missing, disabled or ineffective close control', async () => {
  for (const item of [notice({ hasClose: false }), notice({ disabled: true })]) {
    const page = reminderPage([item]);
    const evidence = { appeared: null, closed: false };
    await assert.rejects(() => closeBrokerReminder(page, evidence), { code: 'BROKER_REMINDER_CLOSE_UNAVAILABLE' });
    assert.deepEqual(evidence, { appeared: true, closed: false });
    assert.deepEqual(page.clicks, []);
  }
  const page = reminderPage([notice()], { closes: false });
  const evidence = { appeared: null, closed: false };
  await assert.rejects(() => closeBrokerReminder(page, evidence), { code: 'BROKER_REMINDER_NOT_CLOSED' });
  assert.deepEqual(page.clicks, [brokerTitle]);
  assert.deepEqual(evidence, { appeared: true, closed: false });
});

test('recovery accepts only the original request and denies a pre-existing append directory', () => {
  const native = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
  const entry = native + '/scripts/verify-frontend-result-live.mjs';
  const original = observation.replace(/-synthetic$/, '-mainline-front-results-20261203');
  const file = original + '/frontend-result-live-request.json';
  const pin = 'c1fac338632aa112efc8917286ba660fe8608787de58e46472c1dd2a7756e092';
  const installSha = 'ba05c73568fb380f73f18696e52cc48c8be32879f54ef3a33f92fce1be86e7dd';
  const owned = '--owned-recover-full-results';
  const scratch = '/home/administrator/.local/share/fams-platform/frontend-result-live-Ab32Cd';
  const out = original + '/followup-full-results';
  assert.deepEqual(parseLiveEntry(['--recover-full-results', file, pin]), { entry: owned, owned: false });
  assert.deepEqual(parseLiveEntry([owned, file, pin, scratch]), { entry: owned, owned: true });
  assert.doesNotThrow(() => assertOwnedVerificationEntry(entry, [owned, file, pin, scratch], scratch));
  for (const [address, digest] of [[observation + '/frontend-result-live-request.json', pin], [file, planHash]]) {
    assert.throws(() => parseLiveEntry(['--recover-full-results', address, digest]), { code: 'FULL_RECOVERY_REQUEST_REFUSED' });
    assert.throws(() => assertOwnedVerificationEntry(entry, [owned, address, digest, scratch], scratch));
  }
  assert.throws(() => assertOwnedVerificationEntry(entry, [owned, file, pin, out], out));
  assert.throws(() => assertLiveOutputAvailable(owned, out, path => path === out), { code: 'LIVE_OUTPUT_EXISTS' });
  assert.doesNotThrow(() => assertLiveOutputAvailable(owned, out, path => path === original + '/followup-viewport-close'));
  assert.deepEqual(parseLiveEntry(['--request', observation + '/frontend-result-live-request.json', planHash]),
    { entry: '--owned-child', owned: false });
  assert.deepEqual(parseLiveEntry(['--followup-viewport-close', file, pin]),
    { entry: '--owned-followup-viewport-close', owned: false });
  assert.equal(liveOutput('--owned-child', file, pin, { observation: original }, assert.fail), original);
  const proof = { observation: original, installation: { resultSha256: installSha } };
  assert.throws(() => liveOutput(owned, file, pin, proof, () => encode({ status: 'failed' })),
    { code: 'VIEWPORT_FAILURE_RECEIPT_DRIFT' });
});

test('recovery cannot report passed without per-width visibility and both browser cancellation outcomes', () => {
  const widths = [1440, 768, 390];
  const response = { heldOperationId: A, browserAbort: { cancelled: true, errAborted: true },
    originalStatus: 200, originalHeadersSha256: planHash, replacement: false, state: 'original_request_already_retired' };
  const report = {
    status: 'passed', real: true, synthetic: false,
    steps: Object.fromEntries(['static', 'api', 'history', 'race', 'cancel', 'images', 'cleanup'].map(key => [key, { status: 'passed' }])),
    recovery: {
      folder: 'followup-full-results',
      originalFailureSha256: '9cb98a9cf0bdfecadf00e89d47d37fae2a20dc4b401ad9bdce2ee4297edfb69d',
      originalScopeSha256: 'ce1aac2ff03cd2b98b0a7946054199170da8e7c0b1e5abd5d41a5743317687e4',
      diagnosticResultSha256: '12e12e00e40232ab3f32017ca62b0baf1a5eec45525b2dd7d4a9bcacb2cba6af',
      diagnosticScopeSha256: '02f49992a2437f37445167e712b3bc0c96a342722148fbbb7cb5d17fe90286ec',
    },
    images: widths.map(width => ({ width, file: 'frontend-result-live-' + width + '.png',
      operationId: A, day: '2000-01-02', sha256: planHash, collapsed: true })),
    reminders: widths.map(width => ({ width, appeared: width === 1440, closed: width === 1440,
      visible: { source: true, operation: true, date: true } })),
    originalResponses: [
      { ...response, scenario: 'A_to_B', successorOperationId: B, successorSha256: planHash, successorVisibleAfterRelease: true },
      { ...response, scenario: 'leave_legacy', reentryEmptyAfterRelease: true },
    ],
  };
  assert.equal(reportStatus(report), 'passed');
  for (const change of [
    value => { value.reminders[0].closed = false; },
    value => { value.reminders[1].visible.date = false; },
    value => { value.originalResponses[0].browserAbort = undefined; },
    value => { value.originalResponses[0].successorVisibleAfterRelease = false; },
    value => { value.originalResponses[1].reentryEmptyAfterRelease = false; },
    value => { value.originalResponses.pop(); },
  ]) {
    const copy = structuredClone(report);
    change(copy);
    assert.equal(reportStatus(copy), 'blocked');
  }
});

const deltaScope = {
  userId: 'default', family: 'alipay-comparison',
  operationIds: ['36679dec-3d04-4539-ab82-a78e43958b9f', '57f70aca-ea79-4b36-8a62-eb2b4f2d52a2'],
  activePlanHash: 'e655a8c2d019ce5bfc9ad6ab2cff7976c662c46dcc149e6ffae724505d9c2d6f',
};
const deltaProof = {
  bindingSha256: '9a76dcbd97ddd53947e976a8834a4162f83379916ce68fd45e69f4377610dd84',
  planSha256: '0ee7de85a2359436f362e1fcbda105f14e4ccab6677d36dba743ac9044ad0f07',
  resultSha256: 'd2e2374738c49a4c19d2af4e4f464753fb121b5a1e48561b434581432d1f1e60',
};
const deltaModel = () => ({ ...model(), schemaVersion: 'fams.two-page-served-delta-request.v1',
  candidate: { ...deltaCandidate }, observation: twoPageDeltaRequest.observation,
  installation: { ...deltaProof }, scope: structuredClone(deltaScope) });
const deltaRequest = overrides => {
  const bytes = encode({ ...deltaModel(), ...overrides });
  return parseLiveRequest(bytes, sha(bytes), twoPageDeltaRequest.entry);
};

test('088 delta request binds its candidate, exact installed identities and only the two named stored IDs', () => {
  assert.deepEqual(deltaRequest(), deltaModel());
  for (const [field, value, code] of [
    ['candidate', candidate, 'LIVE_TARGET_OR_CANDIDATE_MISMATCH'],
    ['candidate', { ...deltaCandidate, indexSha256: candidate.indexSha256 }, 'LIVE_TARGET_OR_CANDIDATE_MISMATCH'],
    ['installation', null, 'LIVE_INSTALLATION_PROOF_REQUIRED'],
    ['observation', observation, 'DELTA_OBSERVATION_REFUSED'],
    ['scope', { ...deltaScope, operationIds: [A, B] }, 'LIVE_SCOPE_REFUSED'],
    ['scope', { ...deltaScope, operationIds: [...deltaScope.operationIds].reverse() }, 'LIVE_SCOPE_REFUSED'],
    ['scope', { ...deltaScope, activePlanHash: planHash }, 'LIVE_SCOPE_REFUSED'],
  ]) assert.throws(() => deltaRequest({ [field]: value }), { code });
  for (const field of Object.keys(deltaProof)) {
    assert.throws(() => deltaRequest({ installation: { ...deltaProof, [field]: planHash } }),
      { code: 'DELTA_INSTALLATION_IDENTITY_REFUSED' });
  }
  const encoded = encode(deltaModel());
  assert.throws(() => parseLiveRequest(encoded, sha(encoded)), { code: 'LIVE_REQUEST_SCHEMA' });
  assert.throws(() => deltaRequest({ schemaVersion: model().schemaVersion }), { code: 'LIVE_REQUEST_SCHEMA' });
  assert.deepEqual(request().candidate, candidate);
});

test('088 delta exact named supervisor entry and exclusive output reject other receipts and paths', () => {
  const { entry, file, observation: installObservation } = twoPageDeltaRequest;
  const requestFile = installObservation + '/' + file;
  const scratch = '/home/administrator/.local/share/fams-platform/frontend-result-live-aAbB12';
  const script = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1/scripts/verify-frontend-result-live.mjs';
  assert.deepEqual(parseLiveEntry(['--two-page-served-delta', requestFile, planHash]), { entry, owned: false });
  assert.doesNotThrow(() => assertOwnedVerificationEntry(script, [entry, requestFile, planHash, scratch], scratch));
  for (const bad of [observation + '/' + file, installObservation + '/frontend-result-live-request.json',
    installObservation + '/../' + file, '/tmp/' + file, requestFile + '\n']) {
    assert.throws(() => parseLiveEntry(['--two-page-served-delta', bad, planHash]), { code: 'DELTA_REQUEST_PATH_SCOPE' });
    assert.throws(() => assertOwnedVerificationEntry(script, [entry, bad, planHash, scratch], scratch));
  }
  assert.throws(() => assertOwnedVerificationEntry(script, ['--owned-child', requestFile, planHash, scratch], scratch));
  assert.throws(() => assertOwnedVerificationEntry(script, [entry, requestFile, planHash, scratch + '/elsewhere'], scratch));
  const output = liveOutput(entry, requestFile, planHash, deltaRequest(), assert.fail);
  assert.equal(output, installObservation + '/two-page-served-delta');
  assert.throws(() => assertLiveOutputAvailable(entry, output, address => address === output), { code: 'LIVE_OUTPUT_EXISTS' });
});

test('088 delta refuses synthetic, stale index, process effects and backup DB changes even with matching receipt hashes', () => {
  const syntheticShape = install();
  syntheticShape.recovery.observation = twoPageDeltaRequest.observation;
  syntheticShape.served.indexSha = deltaCandidate.indexSha256;
  syntheticShape.profile.codeBackup.databaseNotTouched = true;
  const inspect = receipt => {
    const bytes = encode(receipt);
    return verifyInstallReceipt({ ...deltaModel(), installation: { ...model().installation, resultSha256: sha(bytes) } }, bytes);
  };
  assert.equal(inspect(syntheticShape).served.status, 'pending');
  for (const change of [
    { synthetic: true }, { databaseNotTouched: false }, { code: 'CODE_ROLLBACK_COMPLETE' },
    { served: { ...syntheticShape.served, indexSha: candidate.indexSha256 } },
    { services: { status: 'NO_PROCESS_ACTIONS', effects: ['restart'] } },
    { profile: { ...syntheticShape.profile, codeBackup: { ...syntheticShape.profile.codeBackup, databaseNotTouched: false } } },
  ]) assert.throws(() => inspect({ ...syntheticShape, ...change }), { code: 'INSTALLATION_NOT_PROVEN' });
  assert.throws(() => verifyInstallation(deltaRequest(), { resultBytes: encode(syntheticShape) }),
    { code: 'INSTALLATION_RECEIPT_SHA_MISMATCH' });
});

test('088 delta release binding refuses alternate location, byte drift, DB and non-frontend declarations', () => {
  const rows = Array.from({ length: 64 }, (_, index) => ({ path: 'frontend/dist/asset-' + index }));
  const binding = {
    schemaVersion: 'fams.native.publication.release-binding.v1', notAnExecutionApproval: true, target: model().target,
    components: ['frontend'], processActions: 'none', baseline: { frontend: {} },
    candidates: { frontend: { jobId: deltaCandidate.jobId, manifestSha: deltaCandidate.manifestSha256,
      mode: 'preheat-package', count: 74 } },
    allowlist: { frontend: rows.map(row => row.path) },
  };
  const check = (changes = {}, planChanges = {}, location = model().target +
    '/docs/audits/platform-productization-2026-11-21/SF_TWO_PAGE_FRONTEND_BINDING_20261203.json') => {
    const document = { ...binding, ...changes };
    const bytes = encode(document);
    return verifyDeltaInstallBinding({ databaseSchemaVerified: false, generatedClientModels: null, rows,
      releaseBinding: { path: location, document: bytes.toString() }, ...planChanges }, bytes, document);
  };
  assert.doesNotThrow(() => check());
  for (const changes of [{ components: ['frontend', 'backend'] }, { target: '/tmp/fake' }, { processActions: 'restart' },
    { candidates: { frontend: { ...binding.candidates.frontend, jobId: candidate.jobId } } },
    { allowlist: { frontend: [...binding.allowlist.frontend.slice(1), 'backend/dist/extra.js'] } },
  ]) assert.throws(() => check(changes), { code: 'DELTA_INSTALLATION_BINDING_SCOPE' });
  assert.throws(() => check({}, {}, '/tmp/passing-binding.json'), { code: 'DELTA_INSTALLATION_BINDING_SCOPE' });
  for (const changes of [{ databaseSchemaVerified: true }, { generatedClientModels: 99 }, { lifecycleScopeSha: planHash },
    { releaseBinding: { path: model().target +
      '/docs/audits/platform-productization-2026-11-21/SF_TWO_PAGE_FRONTEND_BINDING_20261203.json', document: '{}' } },
  ]) assert.throws(() => check({}, changes), { code: 'DELTA_INSTALLATION_BINDING_SCOPE' });
});

test('088 delta only permits the named same-origin capabilities GET and identifies a session attempt without allowing it', () => {
  const url = frontendOrigin + performanceCapabilities;
  const visit = { delta: true, performance: true };
  const nav = { delta: true, navigation: true, mainFrame: true };
  const session = { method: 'POST', address: frontendOrigin + '/api/v1/research-history/session', resourceType: 'fetch' };
  assert.equal(decision(url, visit), 'allowed');
  assert.equal(decision(url, { delta: true, channel: 'technical' }), 'allowed');
  assert.notEqual(decision(url, { delta: true }), 'allowed');
  assert.notEqual(decision(url), 'allowed');
  assert.notEqual(decision(url, { channel: 'technical' }), 'allowed');
  for (const denied of [url + '?userId=default', url + '/', url + '#x', apiOrigin + performanceCapabilities,
    frontendOrigin + '/api/v1/platform-performance/actual', frontendOrigin + detail(A), session.address,
    frontendOrigin + '/api/v1/platform-workflow/v2/capabilities']) {
    assert.notEqual(decision(denied, visit), 'allowed', denied);
  }
  for (const method of ['POST', 'HEAD', 'PUT', 'DELETE', 'OPTIONS']) {
    assert.equal(decision(url, { ...visit, method }), 'method_or_override');
  }
  assert.equal(decision(url, { ...visit, header: true }), 'method_or_override');
  assert.equal(decision(frontendOrigin + '/actual-performance', nav), 'allowed');
  for (const address of [frontendOrigin + '/actual-performance?accountId=other', frontendOrigin + '/assets']) {
    assert.equal(decision(address, nav), 'document_scope');
  }
  assert.equal(decision(frontendOrigin + '/actual-performance', { ...nav, mainFrame: false }), 'document_scope');
  assert.equal(isPerformanceSessionAttempt(session), true);
  assert.equal(decision(session.address, { ...visit, method: session.method }), 'method_or_override');
  for (const variation of [{ redirected: true }, { header: true }, { resourceType: 'document' },
    { address: session.address + '?' }, { address: frontendOrigin + '/api/v1/platform-workflow/v2/session/local' },
  ]) assert.equal(isPerformanceSessionAttempt({ ...session, ...variation }), false);
});

test('088 delta compares actual market-independent display shape and refuses false zero', () => {
  const metrics = comparisonMetricValues({ strategies: [
    { strategyId: 'baseline', group: 'baseline', metrics: { annualizedReturnPercent: 99 } },
    { strategyId: 'current_alipay_buy_hold', metrics: { annualizedReturnPercent: null, maxDrawdownPercent: 0,
      monthlyMaxDrawdownPercent: 23 } },
    { strategyId: 'target', group: 'target', metrics: { annualizedReturnPercent: 1270.1234, monthlyMaxDrawdownPercent: -12.5551 } },
  ] });
  assert.deepEqual(metrics, [null, 0, 1270.1234, -12.5551]);
  assert.equal(assertComparisonMetric(metrics[0], '未提供', ''), 'missing');
  assert.equal(assertComparisonMetric(metrics[1], '0.00', '%'), 'zero');
  assert.equal(assertComparisonMetric(metrics[2], '1,270.12', '%'), 'present');
  assert.equal(assertComparisonMetric(metrics[3], '-12.55', '%'), 'present');
  for (const wrong of [[null, '0.00', '%'], [0, '未提供', ''], [1.5, '0.00', '%'], [1, '1.00', '']]) {
    assert.throws(() => assertComparisonMetric(...wrong), { code: 'SERVED_COMPARISON_METRIC_MISMATCH' });
  }
  assert.deepEqual(comparisonMetricValues({ strategies: [{ strategyId: 'only', metrics: { annualizedReturnPercent: '0' } }] }),
    [null, null, null, null]);
});

test('088 comparison metrics match the pinned real Ant Statistic renderer, not rounding assumptions', async () => {
  const file = '/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain/frontend/node_modules/antd/es/statistic/Number.js';
  assert.equal(sha(readFileSync(file)), 'c7d9c8c71adb1f812462fa53d302ad1b6a8852af7e755a669598994900ea3d7e');
  const { default: NumberView } = await import(file);
  const text = node => Array.isArray(node) ? node.map(text).join('') : node == null || node === false ? '' :
    typeof node === 'object' ? text(node.props.children) : String(node);
  for (const value of [6.6615, -13.6835, 11.057, -14.9877, 0, 1.999, -1.999, 12345.6789, 1e-7, -1e-7, 1e21]) {
    const actual = text(NumberView({ value, precision: 2, decimalSeparator: '.', groupSeparator: ',', prefixCls: 'ant-statistic' }));
    assert.equal(assertComparisonMetric(value, actual, '%'), value === 0 ? 'zero' : 'present');
    assert.throws(() => assertComparisonMetric(value, actual + '0', '%'), { code: 'SERVED_COMPARISON_METRIC_MISMATCH' });
  }
});

test('088 absent current strategy cannot borrow another baseline metric', () => {
  assert.deepEqual(comparisonMetricValues({ strategies: [
    { strategyId: 'other', group: 'baseline', metrics: { annualizedReturnPercent: 99, maxDrawdownPercent: -9 } },
    { strategyId: 'target', group: 'target', metrics: { annualizedReturnPercent: 20, maxDrawdownPercent: -2 } },
  ] }), [null, null, 20, -2]);
});

test('088 delta capabilities distinguish a missing source from denied access and malformed returns', () => {
  const payload = { schemaVersion: 'fams.mainline.actual-performance.schema.v1', supported: false,
    reason: 'Synthetic missing source', missing: ['synthetic_grant'] };
  assert.equal(inspectPerformanceCapabilities(200, encode(payload)).state, 'missing_source');
  assert.equal(inspectPerformanceCapabilities(200, encode({ ...payload, supported: true, reason: null, missing: [] })).state, 'supported');
  for (const status of [401, 403, 404]) {
    assert.deepEqual(inspectPerformanceCapabilities(status, Buffer.from('<html/>')), { httpStatus: status, state: 'unavailable' });
  }
  assert.throws(() => inspectPerformanceCapabilities(200, encode({ ...payload, schemaVersion: 'other' })),
    { code: 'PERFORMANCE_CAPABILITIES_SCHEMA' });
  assert.throws(() => inspectPerformanceCapabilities(200, Buffer.from('<html/>')), { code: 'PERFORMANCE_CAPABILITIES_SCHEMA' });
  assert.throws(() => inspectPerformanceCapabilities(500, encode(payload)), { code: 'PERFORMANCE_CAPABILITIES_HTTP' });
});

test('088 metric followup requires the same clean failed predecessor, not a resource retry', () => {
  const request = deltaRequest();
  const previous = { requestSha256: planHash, candidate: deltaCandidate, installation: request.installation,
    mode: 'two-page-served-delta', status: 'failed', primary: 'SERVED_COMPARISON_METRIC_MISMATCH', browserCleanupVerified: true };
  const scope = { cleanupVerified: true, monitorError: null, primaryCode: 'VERIFICATION_COMMAND_FAILED', hostDumpBaseline: [],
    observations: [{ pidsMax: 0, oom: 0, oomKill: 0, memoryMaxEvents: 0, memoryHighEvents: 0, relatedDumps: [] }] };
  const check = (result, resource) => {
    const resultBytes = encode(result), scopeBytes = encode(resource);
    return verifyDeltaMetricPredecessor(request, planHash, resultBytes, scopeBytes,
      { resultSha256: sha(resultBytes), scopeSha256: sha(scopeBytes) });
  };
  assert.doesNotThrow(() => check(previous, scope));
  for (const change of [{ requestSha256: binding }, { candidate }, { primary: 'APP_PAGE_CRASH' },
    { status: 'passed' }, { browserCleanupVerified: false }, { installation: {} }]) {
    assert.throws(() => check({ ...previous, ...change }, scope), { code: 'DELTA_METRIC_PREDECESSOR_NOT_CLEAN' });
  }
  for (const change of [{ cleanupVerified: false }, { monitorError: 'OWNED_MEMORY_LIMIT_EVENT' },
    { observations: [] }, { observations: [{ ...scope.observations[0], memoryMaxEvents: 1 }] },
    { observations: [{ ...scope.observations[0], relatedDumps: [{ name: 'new' }] }] }]) {
    assert.throws(() => check(previous, { ...scope, ...change }), { code: 'DELTA_METRIC_PREDECESSOR_NOT_CLEAN' });
  }
  assert.throws(() => verifyDeltaMetricPredecessor(request, planHash, encode(previous), encode(scope)),
    { code: 'DELTA_METRIC_PREDECESSOR_DRIFT' });
});

test('088 metric followup keeps the fixed request and owned profile without replacing old output', () => {
  const request = deltaRequest();
  const filename = request.observation + '/' + twoPageDeltaRequest.file;
  assert.equal(requestFileFor(twoPageDeltaRequest.entry), twoPageDeltaRequest.file);
  assert.equal(requestFileFor(twoPageDeltaRequest.followupEntry), twoPageDeltaRequest.file);
  assert.equal(requestFileFor('--owned-child'), 'frontend-result-live-request.json');
  assert.deepEqual(parseLiveEntry(['--two-page-served-delta-metric-followup', filename, planHash]),
    { entry: twoPageDeltaRequest.followupEntry, owned: false });
  const entry = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1/scripts/verify-frontend-result-live.mjs';
  const scratch = '/home/administrator/.local/share/fams-platform/frontend-result-live-Ab32Cd';
  assert.doesNotThrow(() => assertOwnedVerificationEntry(entry,
    [twoPageDeltaRequest.followupEntry, filename, planHash, scratch], scratch));
  assert.throws(() => assertOwnedVerificationEntry(entry,
    [twoPageDeltaRequest.followupEntry, '/tmp/two-page-served-delta-request.json', planHash, scratch], scratch));
  assert.throws(() => liveOutput(twoPageDeltaRequest.followupEntry, filename, planHash, request, () => encode({})),
    { code: 'DELTA_METRIC_PREDECESSOR_DRIFT' });
});

test('088 delta source blockade stays visible in rendered evidence and unknown image paths are excluded', () => {
  const report = {
    mode: 'two-page-served-delta', status: 'passed', real: true, synthetic: false,
    candidate: deltaCandidate, steps: { account: { status: 'blocked' }, performance: { status: 'passed' },
      source: { status: 'blocked' } },
    originalResponses: [], performanceViews: [{ width: 1440, file: 'https://example.invalid/external.png',
      sha256: planHash, visits: [{ state: 'session_required' }] }],
  };
  assert.equal(reportStatus(report), 'blocked');
  const html = renderLiveHtml(report);
  assert.match(html, /088 两页现场差量/);
  assert.match(html, /f5cc5f5ee41638a852ba1e1a77e118cd4cd102c85953ceb0a56ebaef9e1316e3/);
  assert.match(html, /会话被本地拦截/);
  assert.match(html, /真实账户绩效与曲线/);
  assert.doesNotMatch(html, /example\.invalid/);
});

test('088 delta completion requires every width, both actual source visits, request bounds and an explicit account blockade', () => {
  const widths = [1440, 768, 390];
  const titles = ['当前持仓研究年化', '当前持仓研究最大回撤', '目标策略研究年化', '目标策略研究最大回撤'];
  const steps = Object.fromEntries(['static', 'api', 'history', 'metrics', 'performance', 'source', 'images', 'cleanup']
    .map(step => [step, { status: 'passed' }]));
  steps.account = { status: 'blocked' };
  const report = {
    mode: 'two-page-served-delta', status: 'passed', real: true, synthetic: false, steps,
    candidate: deltaCandidate, originalResponses: [], denials: [],
    reuse: { history086: 'f5cc5f5ee41638a852ba1e1a77e118cd4cd102c85953ceb0a56ebaef9e1316e3',
      app089: 'dafadc5d93fbdfd5490d1789257ba5d8adaaa6732e19ab1e3af2ed002576c38e' },
    images: widths.map(width => ({ width, file: 'frontend-result-live-' + width + '.png',
      operationId: A, day: '2000-01-02', collapsed: true, sha256: planHash })),
    metricImages: widths.map(width => ({ width, file: 'frontend-result-live-metrics-' + width + '.png',
      sha256: planHash, responseSha256: planHash, metrics: titles.map(title => ({ title, state: 'present' })) })),
    performanceViews: widths.map(width => ({ width, file: 'actual-performance-live-' + width + '.png', detached: true,
      sha256: planHash, visits: ['missing_source', 'supported'].map(state =>
        ({ state, sha256: planHash, sessionDenied: 0, capabilityRequests: 1 })) })),
    requestCounts: widths.map(width => ({ width, cdpEvents: 50 })),
  };
  assert.equal(reportStatus(report), 'passed');
  for (const change of [
    { steps: { ...steps, account: { status: 'passed' } } },
    { metricImages: report.metricImages.slice(1) },
    { performanceViews: report.performanceViews.map(view => ({ ...view, detached: false })) },
    { performanceViews: report.performanceViews.map(view => ({ ...view, visits: [{ state: 'session_required' }] })) },
    { requestCounts: report.requestCounts.map(row => ({ ...row, cdpEvents: 241 })) },
    { denials: [{ method: 'POST', blockedBeforeNetwork: true }] },
  ]) assert.equal(reportStatus({ ...report, ...change }), 'blocked');
});

test('088 delta first memory max or high event stops the owned scope while legacy observers stay compatible', () => {
  const legacy = { pidsMax: 0, oom: 0, oomKill: 0, dumps: [], logBytes: [0, 0] };
  const delta = { ...legacy, memoryMaxEvents: 0, memoryHighEvents: 0 };
  assert.equal(resourceFailure(delta, delta), null);
  assert.equal(resourceFailure(delta, legacy), 'RESOURCE_COUNTER_UNVERIFIED');
  for (const counter of ['memoryMaxEvents', 'memoryHighEvents']) {
    assert.equal(resourceFailure(delta, { ...delta, [counter]: 1 }), 'OWNED_MEMORY_LIMIT_EVENT');
    assert.equal(resourceFailure(legacy, { ...delta, [counter]: 1 }), null);
  }
});

const sourceRequestSha = '70fc81962ddf37c34e872c0fb7bbec211709efdd87f244313a9c6905f71fa846';
const sessionAddress = frontendOrigin + '/api/v1/research-history/session';
const sourceRequestHeaders = { origin: frontendOrigin, accept: 'application/json' };
const sourceSessionRequest = {
  method: 'POST', address: sessionAddress, scope: deltaScope, assets,
  channel: 'browser', delta: true, sourceFollowup: true, mainFrame: true, performance: true,
  resourceType: 'fetch', headers: sourceRequestHeaders, postData: null, sessionAttempts: 0,
};
const fakeToken = 'S'.repeat(43);
const cookie = 'fams_readonly=' + fakeToken + '; Path=/api/v1/; HttpOnly; SameSite=Strict; Max-Age=28800';
const bootstrapHeaders = [
  { name: 'Set-Cookie', value: cookie },
  { name: 'Cache-Control', value: 'no-store' },
  { name: 'Content-Type', value: 'application/json; charset=utf-8' },
];
const readBoundary = {
  manualPlanningAllowed: false, executionEligible: false, formalTradingUnlocked: false,
  autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false,
};
const bootstrapTicket = now => ({
  generation: 7, expiresAt: new Date(now + 28_800_000).toISOString(), scopes: ['research-history:read'], boundary: readBoundary,
});

test('source-only bootstrap admits the browser’s exact Origin and empty same-origin fetch once', () => {
  assert.equal(requestDecision(sourceSessionRequest), 'allowed');
  assert.equal(requestDecision({ ...sourceSessionRequest, postData: Buffer.alloc(0),
    headers: { ...sourceRequestHeaders, 'content-length': '0', 'sec-fetch-site': 'same-origin' } }), 'allowed');
  assert.equal(requestDecision({ ...sourceSessionRequest, sessionAttempts: 1 }), 'source_bootstrap_limit');
  assert.equal(requestDecision({ ...sourceSessionRequest, sessionAttempts: 2,
    headers: { ...sourceRequestHeaders, cookie } }), 'source_bootstrap_limit');
  for (const patch of [
    { sourceFollowup: false }, { mainFrame: false }, { performance: false }, { navigation: true },
    { resourceType: 'xhr' }, { channel: 'technical' }, { redirected: true }, { header: true },
    { postData: encode({ scope: 'actual-performance:read' }) }, { postData: Buffer.from(' ') },
    { address: 'https://example.invalid/api/v1/research-history/session' },
    { address: apiOrigin + '/api/v1/research-history/session' }, { address: sessionAddress + '?' },
    { address: sessionAddress + '?scope=actual-performance%3Aread' },
    { address: sessionAddress.replace('research-history', 'platform-workflow/v2') },
  ]) assert.notEqual(requestDecision({ ...sourceSessionRequest, ...patch }), 'allowed', JSON.stringify(patch));
  for (const headers of [
    { accept: 'application/json' },
    { ...sourceRequestHeaders, origin: 'http://localhost:3000' },
    { ...sourceRequestHeaders, origin: frontendOrigin + '/' },
    { ...sourceRequestHeaders, 'x-http-method-override': 'GET' },
    { ...sourceRequestHeaders, 'x-identity': 'local-ui', 'x-scope': 'actual-performance:read' },
    { ...sourceRequestHeaders, authorization: 'Bearer fake' },
    { ...sourceRequestHeaders, 'x-forwarded-host': '127.0.0.1:3000' },
    { ...sourceRequestHeaders, 'content-length': '1' },
    { ...sourceRequestHeaders, 'transfer-encoding': 'chunked' },
    { ...sourceRequestHeaders, cookie },
  ]) assert.notEqual(requestDecision({ ...sourceSessionRequest, headers }), 'allowed');
});

test('source followup has a read-only route visit and a single no-account capability endpoint', () => {
  const allowed = { ...sourceSessionRequest, method: 'GET', address: frontendOrigin + performanceCapabilities };
  assert.equal(requestDecision(allowed), 'allowed');
  for (const patch of [{ performance: false }, { mainFrame: false }, { resourceType: 'xhr' },
    { address: allowed.address + '?accountId=account' }, { address: allowed.address + '?' },
    { address: allowed.address.replace('/capabilities', '/actual') },
    { address: frontendOrigin + detail(A) }, { address: apiOrigin + '/health' },
    { address: frontendOrigin + '/api/v1/research-history/reports' },
    { address: sessionAddress }, { channel: 'technical' }, { header: true }, { method: 'DELETE' },
  ]) assert.notEqual(requestDecision({ ...allowed, ...patch }), 'allowed');
  for (const route of ['/actual-performance', '/strategy-run']) {
    assert.equal(requestDecision({ ...allowed, navigation: true, address: frontendOrigin + route }), 'allowed');
  }
  assert.equal(requestDecision({ ...allowed, channel: 'technical', address: frontendOrigin + '/' }), 'allowed');
  assert.equal(requestDecision({ ...allowed, channel: 'technical', address: frontendOrigin + '/assets/index-A.js' }), 'allowed');
  assert.equal(requestDecision({ ...allowed, channel: 'technical', address: apiOrigin + '/health' }), 'source_route_scope');
  assert.equal(requestDecision({ ...allowed, navigation: true, address: frontendOrigin + '/strategy-run/portfolio' }), 'document_scope');
});

test('source bootstrap checks server cookie attributes, response bounds, lifetime and exact scope without retaining secrets', () => {
  const time = Date.UTC(2000, 0, 1);
  const body = bootstrapTicket(time);
  assert.doesNotThrow(() => validateBootstrapResponseHeaders(200, bootstrapHeaders));
  assert.deepEqual(inspectBootstrap(200, encode(body), time, time), { status: 'passed', httpStatus: 200,
    generation: 7, scope: 'research-history:read', absoluteLifetimeSeconds: 28800 });
  for (const value of [cookie + '; Domain=127.0.0.1', cookie.replace('HttpOnly', 'Secure'),
    cookie.replace('Strict', 'Lax'), cookie.replace('28800', '300'), cookie.replace('/api/v1/', '/'),
    cookie.replace(fakeToken, 'fake'), cookie + '\nother=cookie',
  ]) assert.throws(() => validateBootstrapResponseHeaders(200, [{ name: 'set-cookie', value }, ...bootstrapHeaders.slice(1)]),
    { code: 'SOURCE_BOOTSTRAP_COOKIE' });
  assert.throws(() => validateBootstrapResponseHeaders(200, [...bootstrapHeaders, bootstrapHeaders[0]]),
    { code: 'SOURCE_BOOTSTRAP_COOKIE' });
  assert.throws(() => validateBootstrapResponseHeaders(403, bootstrapHeaders), { code: 'SOURCE_BOOTSTRAP_COOKIE' });
  assert.throws(() => validateBootstrapResponseHeaders(200, [...bootstrapHeaders, { name: 'Content-Length', value: '4097' }]),
    { code: 'SOURCE_BOOTSTRAP_SIZE' });
  for (const patch of [{ scopes: ['research-history:read', 'actual-performance:read'] }, { accountGrant: {} },
    { principalId: 'self' }, { generation: 0 }, { boundary: { ...readBoundary, canCreateOrder: true } },
    { cookieValue: fakeToken },
  ]) assert.throws(() => inspectBootstrap(200, encode({ ...body, ...patch }), time, time), { code: 'SOURCE_BOOTSTRAP_SCOPE' });
  assert.throws(() => inspectBootstrap(200, encode({ ...body, expiresAt: new Date(time + 28_900_000).toISOString() }), time, time),
    { code: 'SOURCE_BOOTSTRAP_LIFETIME' });
  for (const status of [401, 403, 503]) {
    assert.doesNotThrow(() => validateBootstrapResponseHeaders(status, bootstrapHeaders.slice(1)));
    assert.deepEqual(inspectBootstrap(status, Buffer.from(fakeToken), time, time), { status: 'blocked', httpStatus: status });
  }
});

const sourceCapabilityReply = {
  schemaVersion: 'fams.mainline.actual-performance.schema.v1', contractVersion: 'test', methodVersion: 'test',
  stageId: 'test', generatedAt: '2000-01-01T00:00:00.000Z', supported: false, status: 'source_unavailable',
  reason: 'source not admitted', missing: ['approved_actual_facts_reader'],
  requiredScope: 'actual-performance:read', boundary: readBoundary,
};
test('observed missing source is a valid response while self-grants and access denials cannot pass as source data', () => {
  const parsed = inspectPerformanceCapabilities(200, encode(sourceCapabilityReply), true);
  assert.equal(parsed.state, 'missing_source');
  assert.equal(parsed.missingCount, 1);
  for (const patch of [{ requiredScope: 'unknown' }, { accountGrant: true }, { missing: [] }, { status: 'supported' }]) {
    assert.throws(() => inspectPerformanceCapabilities(200, encode({ ...sourceCapabilityReply, ...patch }), true),
      { code: 'SOURCE_CAPABILITIES_SCOPE' });
  }
  for (const status of [401, 403]) assert.equal(inspectPerformanceCapabilities(status, encode({}), true).state, 'unavailable');
});

test('source followup owns one actual request continuation and validates its reply before capability dispatch', async () => {
  const commands = [];
  const bodies = new Map();
  const cdp = new EventEmitter();
  cdp.send = async (method, args) => {
    commands.push({ method, args });
    if (method === 'Network.getResponseBody') return { body: bodies.get(args.requestId).toString() };
  };
  const context = new EventEmitter();
  let handle, drain;
  context.newCDPSession = async () => cdp;
  context.route = async (_, listener) => { handle = listener; };
  context.routeWebSocket = async () => {};
  const page = new EventEmitter();
  const frame = {};
  page.mainFrame = () => frame;
  page.url = () => frontendOrigin + '/actual-performance';
  const life = servedLifecycle({ journeyMs: 5000, closeMs: 1000 });
  const report = { sourceContinuation: {}, denials: [] };
  const routeEvents = [];
  const intercept = (method, address) => handle({
    request: () => ({
      method: () => method, url: () => address, frame: () => frame, isNavigationRequest: () => false,
      resourceType: () => 'fetch', redirectedFrom: () => null, headers: () => sourceRequestHeaders,
      allHeaders: async () => sourceRequestHeaders, postDataBuffer: () => null,
    }),
    continue: async () => routeEvents.push({ decision: 'continue', method, address }),
    abort: async () => routeEvents.push({ decision: 'abort', method, address }),
  });
  async function receive(id, address, method, status, headers, body) {
    bodies.set(id, body);
    cdp.emit('Network.requestWillBeSent', { requestId: id, request: { method, url: address } });
    // Model Chromium's distinct interception and on-wire header views.
    const pausedHeaders = headers.filter(row => row.name.toLowerCase() !== 'set-cookie');
    cdp.emit('Fetch.requestPaused', { requestId: 'paused-' + id, networkId: id,
      request: { method, url: address }, responseStatusCode: status, responseHeaders: pausedHeaders });
    await new Promise(resolve => setImmediate(resolve));
    cdp.emit('Network.responseReceivedExtraInfo', { requestId: id, statusCode: status, blockedCookies: [],
      headers: Object.fromEntries(headers.map(row => [row.name, row.value])) });
    cdp.emit('Network.responseReceived', { requestId: id, response: { url: address, status, headers: {} } });
    cdp.emit('Network.loadingFinished', { requestId: id });
  }
  try {
    const transport = await browserTransport(context, page, { request: deltaRequest(), assets }, life, report, action => { drain = action; });
    const first = transport.startPerformanceVisit(true);
    await intercept('POST', sessionAddress);
    const capabilityUrl = frontendOrigin + performanceCapabilities;
    const waiting = intercept('GET', capabilityUrl);
    await new Promise(resolve => setImmediate(resolve));
    assert.deepEqual(routeEvents.map(row => row.method), ['POST']);
    await receive('session', sessionAddress, 'POST', 200, bootstrapHeaders, encode(bootstrapTicket(Date.now())));
    await waiting;
    assert.deepEqual(transport.sessionEvidence.cookieObservation, {
      interception: { count: 0, expectedName: false, tokenLength: null, attributes: [] },
      wire: { count: 1, expectedName: true, tokenLength: 43, attributes: ['path', 'httponly', 'samesite', 'max-age'] },
    });
    await receive('cold-capability', capabilityUrl, 'GET', 200, [], encode(sourceCapabilityReply));
    assert.deepEqual((await transport.readPerformanceVisit(first)).statuses, [200]);
    assert.equal((await transport.readSession()).status, 'passed');
    transport.stopPerformanceVisit();
    const second = transport.startPerformanceVisit();
    await intercept('GET', capabilityUrl);
    await receive('warm-capability', capabilityUrl, 'GET', 200, [], encode(sourceCapabilityReply));
    assert.equal(second.capabilityRequests, 1);
    await intercept('POST', sessionAddress);
    assert.equal(second.sessionDenied, 1);
    assert.equal(routeEvents.filter(row => row.method === 'POST' && row.decision === 'continue').length, 1);
    assert.deepEqual(report.denials[0], { category: 'source_bootstrap_limit', method: 'POST', sourceRetrySuppressed: true,
      missingPath: '/api/v1/research-history/session', blockedBeforeNetwork: true });
    assert.doesNotMatch(JSON.stringify({ report, commands, evidence: transport.sessionEvidence }), new RegExp(fakeToken));
    assert.equal(life.primary, null);
    await drain();
  } finally {
    await life.finish();
  }
});

const sourcePriorPins = {
  folder: 'two-page-served-delta-source-followup',
  resultSha256: '7d864bc3cb3bd481476a473ec917f7f7bf6e83a11f68fa8f12908cf9ac7c3ee6',
  scopeSha256: '17c35ea28abce8d41f9e9ee288d5b1178f6e00a0a12103557b3f907ecb982aa7',
};
const sourceWidths = [1440, 768, 390];
const sourceStepStatus = (names, status) => Object.fromEntries(names.map(key => [key, { status }]));
test('source followup binds the existing request and appends only after verifying both exact clean predecessor receipts', () => {
  const request = deltaRequest();
  const file = request.observation + '/' + twoPageDeltaRequest.file;
  const scratch = '/home/administrator/.local/share/fams-platform/frontend-result-live-aAbB12';
  const entry = twoPageDeltaRequest.sourceEntry;
  const publicEntry = '--two-page-served-delta-source-followup';
  const script = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1/scripts/verify-frontend-result-live.mjs';
  assert.deepEqual(parseLiveEntry([publicEntry, file, sourceRequestSha]), { entry, owned: false });
  assert.throws(() => parseLiveEntry([publicEntry, file, planHash]), { code: 'SOURCE_FOLLOWUP_REQUEST_REFUSED' });
  assert.doesNotThrow(() => assertOwnedVerificationEntry(script, [entry, file, sourceRequestSha, scratch], scratch));
  assert.throws(() => assertOwnedVerificationEntry(script, [entry, file, planHash, scratch], scratch));
  assert.equal(requestFileFor(entry), 'two-page-served-delta-request.json');
  assert.throws(() => assertLiveOutputAvailable(entry, request.observation + '/' + sourcePriorPins.folder, () => true),
    { code: 'LIVE_OUTPUT_EXISTS' });
  const reads = [];
  assert.throws(() => liveOutput(entry, file, sourceRequestSha, request, address => { reads.push(address); return encode({}); }),
    { code: 'SOURCE_PREDECESSOR_RESULT_DRIFT' });
  assert.deepEqual(reads.map(address => address.slice(request.observation.length)), [
    '/two-page-served-delta-metric-followup/frontend-result-live.json',
    '/two-page-served-delta-metric-followup/frontend-result-live-scope.json',
  ]);
  const exit = { code: 0, signal: null };
  const result = {
    schemaVersion: 'fams.frontend-result-live.v1', requestSha256: sourceRequestSha, candidate: deltaCandidate,
    installation: request.installation, mode: 'two-page-served-delta', real: true, synthetic: false, status: 'blocked',
    continuation: { folder: 'two-page-served-delta-metric-followup',
      resultSha256: '7fcf8e081ef98a2281d74bb0e3893c12e4aa75ae17522af31deed65f432c4b3e',
      scopeSha256: '7afc02462a9fa20822a1479ee3b36eea2f6eff620e2be4ffdb976ba503cf83d0' },
    steps: { ...sourceStepStatus(['static', 'api', 'history', 'metrics', 'performance', 'images', 'cleanup'], 'passed'),
      ...sourceStepStatus(['source', 'account'], 'blocked') },
    anonymousCapabilities: { httpStatus: 401, state: 'unavailable' }, browserCleanupVerified: true,
    viewportCleanup: sourceWidths.map(width => ({ width, steps: ['fence_and_drain_intercepts',
      'close_owned_page_with_guards_active', 'close_owned_context'].map(step => ({ step, status: 'passed' })) })),
    browserProcesses: sourceWidths.map((width, i) => ({ width, process: { pid: 200 + i, exit, persistenceErrors: [] } })),
    images: sourceWidths.map(width => ({ width, file: 'frontend-result-live-' + width + '.png',
      sha256: planHash, operationId: A, day: '2000-01-01', collapsed: true })),
    metricImages: sourceWidths.map(width => ({ width, file: 'frontend-result-live-metrics-' + width + '.png', sha256: planHash })),
    performanceViews: sourceWidths.map(width => ({ width, file: 'actual-performance-live-' + width + '.png', sha256: planHash,
      detached: true, visits: [1, 2].map(() => ({ state: 'session_required', sessionDenied: 1, capabilityRequests: 0 })) })),
  };
  const resources = {
    schemaVersion: 'fams.owned-verification-scope.v1', status: 'passed', primaryCode: null, monitorError: null, primary: null,
    transportResult: exit, supervisedCommandResult: { ...exit, error: null },
    cleanupVerified: true, scopeCleanup: { cleanupVerified: true, groupAbsent: true, finalState: 'inactive', residueSuspected: false },
    transportUnsettled: false, transportDetached: false, gateReleased: true, finalObserved: true,
    profile: verificationProfile, observationsTruncated: false, observationsDropped: 0, hostDumpBaseline: [],
    observations: [{ failure: null, pidsMax: 0, oom: 0, oomKill: 0, memoryMaxEvents: 0, memoryHighEvents: 0, relatedDumps: [] }],
  };
  const check = (resultFixture, scopeFixture) => {
    const resultBytes = encode(resultFixture);
    const scopeBytes = encode(scopeFixture);
    return verifySourcePredecessor(request, sourceRequestSha, resultBytes, scopeBytes,
      { resultSha256: sha(resultBytes), scopeSha256: sha(scopeBytes) });
  };
  assert.doesNotThrow(() => check(result, resources));
  const bounded = { ...resources, observationsTruncated: true, observationsDropped: 20,
    observations: Array.from({ length: 24 }, () => structuredClone(resources.observations[0])) };
  assert.doesNotThrow(() => check(result, bounded));
  assert.deepEqual(describeScopeLog(bounded), { valid: true, retained: 24, omitted: 20, observed: 44,
    truncated: true, finalObserved: true, gateReleased: true, monitorPassed: true });
  for (const patch of [{ requestSha256: planHash }, { installation: { ...request.installation, planSha256: planHash } },
    { status: 'passed' }, { images: [] }, { browserCleanupVerified: false }, { anonymousCapabilities: { httpStatus: 200 } }]) {
    assert.throws(() => check({ ...result, ...patch }, resources), { code: 'SOURCE_PREDECESSOR_NOT_BOUND' });
  }
  for (const patch of [{ observationsTruncated: true }, { observationsDropped: -1 }, { observationsDropped: 0.5 },
    { observationsDropped: undefined }, { observationsDropped: 20 }, { observations: [] },
    { observations: [{ ...resources.observations[0], oom: 1 }] },
    { observations: [{ ...resources.observations[0], relatedDumps: [{ name: 'new' }] }] },
  ]) assert.throws(() => check(result, { ...resources, ...patch }), { code: 'SOURCE_PREDECESSOR_RESOURCES_NOT_CLEAN' });
  for (const field of ['pidsMax', 'oomKill', 'memoryMaxEvents', 'memoryHighEvents']) {
    assert.throws(() => check(result, { ...bounded, observations: [{ ...resources.observations[0], [field]: 1 }] }),
      { code: 'SOURCE_PREDECESSOR_RESOURCES_NOT_CLEAN' });
  }
  for (const patch of [{ finalObserved: false }, { gateReleased: false }, { monitorError: 'OWNED_MEMORY_LIMIT_EVENT' }]) {
    assert.throws(() => check(result, { ...bounded, ...patch }), { code: 'SOURCE_PREDECESSOR_NOT_BOUND' });
  }
  assert.throws(() => verifySourcePredecessor(request, sourceRequestSha, encode(result), encode(resources),
    { resultSha256: sha(encode(result)), scopeSha256: planHash }), { code: 'SOURCE_PREDECESSOR_SCOPE_DRIFT' });
});

test('088 cookie recovery binds one matching failed bootstrap and verified resource release', () => {
  const request = deltaRequest();
  const exit0 = { code: 0, signal: null };
  const exit1 = { code: 1, signal: null };
  const failure = {
    schemaVersion: 'fams.frontend-result-live.v1', requestSha256: sourceRequestSha, candidate: deltaCandidate,
    installation: request.installation, mode: 'two-page-served-delta', sourceContinuation: sourcePriorPins,
    real: true, synthetic: false, status: 'failed', primary: 'SOURCE_BOOTSTRAP_COOKIE',
    steps: { ...sourceStepStatus(['static', 'cleanup'], 'passed'), account: { status: 'blocked' } },
    browserCleanupVerified: true, viewportCleanup: [{ width: 1440, steps: ['fence_and_drain_intercepts',
      'close_owned_page_with_guards_active', 'close_owned_context'].map(step => ({ step, status: 'passed' })) }],
    browserProcesses: [{ width: 1440, process: { pid: 200, exit: exit0, persistenceErrors: [] } }],
    browserCleanup: ['capture-process-1440', 'capture-connection-1440', 'capture-context-1440']
      .map(step => ({ step, status: 'passed', acquisition: 'opened' })),
    performanceViews: [{ width: 1440, session: { requests: 1 }, detached: false, visits: [] }], denials: [],
  };
  const resources = {
    schemaVersion: 'fams.owned-verification-scope.v1', status: 'failed', primaryCode: 'VERIFICATION_COMMAND_FAILED',
    monitorError: null, primary: null, transportResult: exit1, supervisedCommandResult: { ...exit1, error: null },
    cleanupVerified: true, scopeCleanup: { cleanupVerified: true, groupAbsent: true, finalState: 'inactive', residueSuspected: false },
    transportUnsettled: false, transportDetached: false, gateReleased: true, finalObserved: true, profile: verificationProfile,
    observationsTruncated: false, observationsDropped: 0, hostDumpBaseline: [],
    observations: [{ failure: null, pidsMax: 0, oom: 0, oomKill: 0, memoryMaxEvents: 0, memoryHighEvents: 0, relatedDumps: [] }],
  };
  const check = (previous, scoped) => {
    const result = encode(previous), scope = encode(scoped);
    return verifySourceCookieFailure(request, sourceRequestSha, result, scope,
      { resultSha256: sha(result), scopeSha256: sha(scope) });
  };
  assert.doesNotThrow(() => check(failure, resources));
  for (const patch of [{ primary: 'SOURCE_BOOTSTRAP_SCOPE' }, { requestSha256: planHash }, { candidate },
    { installation: {} }, { browserProcesses: [] }, { viewportCleanup: [] },
    { performanceViews: [{ ...failure.performanceViews[0], session: { requests: 2 } }] },
  ]) assert.throws(() => check({ ...failure, ...patch }, resources), { code: 'SOURCE_COOKIE_FAILURE_NOT_BOUND' });
  for (const patch of [{ finalObserved: false }, { cleanupVerified: false },
    { observations: [{ ...resources.observations[0], memoryMaxEvents: 1 }] },
    { observations: [{ ...resources.observations[0], relatedDumps: [{ name: 'new' }] }] },
  ]) assert.throws(() => check(failure, { ...resources, ...patch }), { code: 'SOURCE_COOKIE_FAILURE_RESOURCES_NOT_CLEAN' });
  assert.throws(() => verifySourceCookieFailure(request, sourceRequestSha, encode(failure), encode(resources)),
    { code: 'SOURCE_COOKIE_FAILURE_RESULT_DRIFT' });
  assert.throws(() => assertLiveOutputAvailable(twoPageDeltaRequest.sourceEntry,
    request.observation + '/two-page-served-delta-source-cookie-recovery', () => true), { code: 'LIVE_OUTPUT_EXISTS' });
});

test('source evidence reuses the prior wider check and leaves the account blocked even on a valid missing-source response', () => {
  const report = {
    mode: 'two-page-served-delta', sourceContinuation: sourcePriorPins, status: 'passed', real: true, synthetic: false,
    requestSha256: sourceRequestSha, candidate: deltaCandidate, installation: deltaProof,
    reuse: { history086: 'f5cc5f5ee41638a852ba1e1a77e118cd4cd102c85953ceb0a56ebaef9e1316e3',
      app089: 'dafadc5d93fbdfd5490d1789257ba5d8adaaa6732e19ab1e3af2ed002576c38e' },
    steps: { ...sourceStepStatus(['static', 'session', 'performance', 'source', 'images', 'cleanup'], 'passed'),
      ...sourceStepStatus(['api', 'history', 'metrics'], 'reused'), account: { status: 'blocked' } },
    images: [], metricImages: [], originalResponses: [], denials: [],
    performanceViews: sourceWidths.map(width => ({ width, file: 'actual-performance-live-' + width + '.png',
      sha256: planHash, detached: true, visits: [2, 1].map(capabilityRequests => ({ state: 'missing_source', httpStatus: 200,
        httpStatuses: [200], capabilityRequests, sessionDenied: 0, displayVerified: true, sha256: planHash })),
      session: { requests: 1, status: 'passed', httpStatus: 200, generation: 7,
        scope: 'research-history:read', absoluteLifetimeSeconds: 28800 } })),
    requestCounts: sourceWidths.map(width => ({ width, cdpEvents: 30 })),
  };
  assert.equal(reportStatus(report), 'passed');
  const html = renderLiveHtml(report);
  assert.match(html, /只读会话接续/);
  assert.match(html, /复用已验/);
  assert.match(html, /来源缺件 → 来源缺件/);
  assert.match(html, /实际页面截图/);
  assert.match(renderLiveHtml({ ...report, supervisionLog: { retained: 24, omitted: 20, finalObserved: true } }),
    /保留 24 条，省略 20 条中间记录/);
  assert.doesNotMatch(html, /组合四指标截图缺失|独立匿名能力探针/);
  for (const patch of [{ steps: { ...report.steps, account: { status: 'passed' } } },
    { performanceViews: report.performanceViews.map(row => ({ ...row, session: { ...row.session, requests: 2 } })) },
    { performanceViews: report.performanceViews.map(row => ({ ...row, visits: row.visits.map(visit =>
      ({ ...visit, httpStatuses: [403] })) })) },
    { performanceViews: report.performanceViews.map(row => ({ ...row, visits: row.visits.map(visit =>
      ({ ...visit, displayVerified: false })) })) },
    { steps: { ...report.steps, history: { status: 'passed' } } },
  ]) assert.equal(reportStatus({ ...report, ...patch }), 'blocked');
});
