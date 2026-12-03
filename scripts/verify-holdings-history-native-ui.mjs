import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createServer, request as httpRequest } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { servedLifecycle, toolchainPin, within } from './mainline-served-lifecycle.mjs';

const base = 'http://127.0.0.1:4173';
const crossOrigin = process.argv.length === 8 && process.argv[6] === '--api-origin';
const transportTools = crossOrigin ? await import('./native-candidate-artifacts.mjs') : null;
const apiOrigin = crossOrigin ? transportTools.normalApiOrigin : base;
const corsRequests = [];
const unreadPath = '/api/v1/alerts/unread?userId=default&limit=30';
const dashboard = '/dashboard';
const guide = '/user-guide';
const prefix = '/api/v1/operations/holdings-history-refresh';
const userId = 'default';
const operationKey = `fams:holdings-history-refresh:${userId}`;
const submissionKey = `fams:holdings-history-refresh-submission:${userId}`;
const dashboardFile = 'frontend/src/pages/Dashboard.tsx';
const dashboardSha256 = '0c3df36374160435ce0a3350f98cfbcb4ad1572ec8f724c204ba4c528b83d147';
const pollInterval = 2500;
const settleMs = pollInterval + 350;
const fixtureDate = '2000-01-03';
const ids = Array.from({ length: 8 }, (_, index) => `00000000-0000-4000-8000-${String(index + 1).padStart(12, '0')}`);
const malformedId = 'fixture-invalid/id?no';
const [alpha, beta, foreign, failed, cancelled, partial, retry, stored] = ids;
const getPath = id => `${prefix}/${encodeURIComponent(id)}?userId=${userId}`;
const operationReads = new Map([...ids, malformedId].map(id => [getPath(id), id]));
const summary = { totalValue: 0, positionsCount: 0, totalCost: 0, totalPnl: 0, totalPnlPercent: 0, cashValue: 0, cashWeight: 0 };
const shellReads = new Map([
  ['/health', { status: 'ok', database: 'ok', operations: { runningOperations: 0, queuedOperations: 0 } }],
  ['/api/v1/positions?userId=default&limit=200', { data: [], summary }],
  ['/api/v1/alerts/stats/active-count?userId=default', { count: 0 }],
  [unreadPath, []],
]);
const sha256 = input => createHash('sha256').update(input).digest('hex');
const life = servedLifecycle({ journeyMs: 90_000, closeMs: 5000 });
const { signal } = life;
const wait = (action, ms, label) => within(action, ms, label, signal);
const requests = [], controls = [], screenshots = [], errors = [], assetChecks = [], observations = [];
const seenRequest = new WeakMap();
const artifacts = new Map();
const holds = new Set(), routing = new Set();
const started = performance.now();
let out, page, current, identity, interruption;
let phase = 'preflight';

function preflight() {
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
  assert.equal(process.cwd(), '/repo/backend');
  const [baseFlag, baseArg, outFlag, output] = process.argv.slice(2);
  assert((process.argv.length === 6 || crossOrigin && process.argv[7] === apiOrigin)
    && baseFlag === '--base' && baseArg === base && outFlag === '--out' && output === '/work/results', 'fixed isolated base and output required');
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
    .filter(row => row.includes(':')).map(row => row.split(':')[0].trim());
  assert.deepEqual(interfaces, ['lo']);
  for (const file of ['/mnt/c', '/home/administrator/.local/share/fams-research', '/repo/backend/data', '/repo/frontend/.env', '/repo/docs/g1-input']) {
    assert(!fs.lstatSync(file, { throwIfNoEntry: false }), 'host or business mount is present');
  }
  assert.equal(fs.realpathSync(output), output);
  const resultDir = path.join(output, 'preheat-native-ui');
  fs.mkdirSync(resultDir, { mode: 0o700 });
  out = resultDir;
  const source = JSON.parse(fs.readFileSync('/work/source-identity.json'));
  const manifestBytes = fs.readFileSync('/work/results/normal-build-manifest.json');
  const manifest = JSON.parse(manifestBytes);
  const snapshot = source.sourceFiles.filter(row => row.path === dashboardFile);
  assert(source.mode === (crossOrigin ? 'preheat-package' : 'preheat-ui') && source.sourceBinding === 'current_native_code_without_financial_inputs'
    && source.financialInputMapping === false && source.buildComposition?.profile === 'current_native'
    && source.buildComposition.preservedNativeSources.length === 0 && source.toolchainBytesVerified === true
    && source.toolchainManifestSha256 === toolchainPin.manifestSha256, 'isolated native source without overlays required');
  assert(snapshot.length === 1 && snapshot[0].sha256 === dashboardSha256, 'unexpected Dashboard source');
  for (const root of ['/repo', '/work/candidate-source']) {
    assert.equal(sha256(fs.readFileSync(`${root}/${dashboardFile}`)), dashboardSha256, 'native Dashboard identity');
  }
  assert(source.sourceDigest === manifest.sourceDigest && manifest.candidateOnly === true
    && manifest.normalDeploymentVerified === false, 'same-run isolated build manifest required');
  if (crossOrigin) {
    assert.deepEqual(source.realInputs, []);
    assert.equal(manifest.apiBase, apiOrigin);
    assert.equal(manifest.previewOrigin, base);
  }
  identity = { ...(crossOrigin ? { apiOrigin, appOrigin: base } : {}), dashboardSha256, sourceDigest: source.sourceDigest, manifestSha256: sha256(manifestBytes), toolchainManifestSha256: source.toolchainManifestSha256,
    indexSha256: manifest.indexSha256, guideSha256: manifest.guideSha256, interfaces };
  for (const item of manifest.artifacts) {
    assert(/^assets\/[A-Za-z0-9_.-]+$/.test(item.path) && !artifacts.has('/' + item.path));
    artifacts.set('/' + item.path, item);
  }
}

function requestKind(method, suffix, document) {
  if (method === 'GET' && document && [dashboard, guide].includes(suffix)) return 'asset';
  if (method === 'GET' && !document && artifacts.has(suffix)) return 'asset';
  if (method === 'GET' && !document && shellReads.has(suffix)) return 'shell';
  if (method === 'GET' && !document && operationReads.has(suffix)) return 'read';
  if (method === 'POST' && !document && suffix === prefix) return 'submit';
  return null;
}

function submission(payload) {
  assert(payload && typeof payload === 'object' && !Array.isArray(payload), 'invalid submit body');
  assert.deepEqual(Object.keys(payload).sort(), ['idempotencyKey', 'userId'], 'submit body exceeds allowed scope');
  assert(payload.userId === userId && typeof payload.idempotencyKey === 'string'
    && payload.idempotencyKey.length > 0 && payload.idempotencyKey.length <= 200, 'incorrect user or idempotency key');
  return payload.idempotencyKey;
}

function makeHold() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  const gate = { promise, release() { holds.delete(gate); resolve(); } };
  holds.add(gate);
  return gate;
}

function operation(id, status, options = {}) {
  const active = ['queued', 'running', 'cancelling'].includes(status);
  return {
    id, operationId: id, operation_id: id, userId, type: 'holdings_history_refresh', status,
    requestedAt: `${fixtureDate}T01:00:00.000Z`, startedAt: status === 'queued' ? null : `${fixtureDate}T01:00:01.000Z`,
    completedAt: active ? null : `${fixtureDate}T01:00:03.000Z`, progressPct: options.progressPct ?? (active ? 0 : 100),
    progressMessage: options.message ?? '合成预热状态',
    errorSummary: options.errorSummary ?? null, input: { userId, scope: 'all' }, tasks: [],
    result: { schemaVersion: 'fams.holdings-history-preheat.v1', userId, scope: 'all',
      generatedAt: `${fixtureDate}T01:00:03.000Z`, items: options.items ?? [] },
  };
}

const updatedItem = { assetId: 'synthetic-a', symbol: 'SYN-A', name: '合成新增标的', beforeLastDate: '2000-01-01', afterLastDate: fixtureDate,
  insertedRows: 2, status: 'refreshed', source: 'eastmoney_cumulative_nav', errorCode: null };
const noNewItem = { assetId: 'synthetic-b', symbol: 'SYN-B', name: '合成无新收盘', beforeLastDate: '2000-01-01', afterLastDate: '2000-01-01',
  insertedRows: 0, status: 'provider_no_new_close', source: 'eastmoney_cumulative_nav', errorCode: null };
const failedItem = { assetId: 'synthetic-c', symbol: 'SYN-C', name: '合成失败标的', beforeLastDate: '2000-01-01', afterLastDate: '2000-01-01',
  insertedRows: 0, status: 'failed', source: 'eastmoney_cumulative_nav', errorCode: 'synthetic_provider_timeout' };

async function answer(route, row, value) {
  const { status = 200, json, hold } = value;
  if (hold) {
    row.held = true;
    await hold.promise;
    // A recorded cancellation after a deliberate hold is a probe result.
    if (row.browserError === 'net::ERR_ABORTED') return;
  }
  row.responseStatus = status;
  try { await route.fulfill({ status, json, headers: { 'cache-control': 'no-store' } }); }
  catch (error) {
    if (!hold || row.browserError !== 'net::ERR_ABORTED') throw error;
    row.releaseAfterAbort = true;
  }
}

async function routeRequest(route) {
  const request = route.request();
  const url = new URL(request.url());
  let owner;
  try { owner = request.frame(); } catch { /* no proven frame */ }
  const suffix = url.pathname + url.search;
  const document = request.resourceType() === 'document';
  const method = request.method();
  let kind = null;
  if (!signal.aborted && owner && owner === page?.mainFrame()) {
    kind = crossOrigin
      ? transportTools.preheatRequestKind({ method, url, document, crossOrigin,
        hasAsset: name => artifacts.has(name), shellReads, operationReads, submitPath: prefix })
      : url.origin === base ? requestKind(method, suffix, document) : null;
  }
  const row = { number: requests.length + 1, phase, method: request.method(), origin: url.origin,
    path: url.pathname, kind, operationId: kind === 'read' ? operationReads.get(suffix) : null, atMs: performance.now() - started };
  requests.push(row);
  seenRequest.set(request, row);
  if (!kind) {
    errors.push({ phase, source: 'request guard', message: `${row.method} ${row.origin}${row.path}` });
    await route.abort('blockedbyclient');
    return;
  }
  if (kind === 'asset') {
    const response = await route.fetch({ maxRedirects: 0, timeout: 8000 });
    row.responseStatus = response.status();
    const asset = artifacts.get(suffix);
    const expectedHash = asset?.sha256 ?? identity.indexSha256;
    const body = await response.body();
    assert(response.status() === 200 && (!asset || body.length === asset.bytes) && sha256(body) === expectedHash,
      'isolated App asset or HTML mismatch');
    assetChecks.push({ path: url.pathname, bytes: body.length, sha256: expectedHash });
    return route.fulfill({ response, body });
  }
  if (kind === 'cors-shell' || kind === 'cors-preflight') return route.continue();
  if (kind === 'shell') return answer(route, row, { json: shellReads.get(suffix) });
  if (kind === 'submit') {
    row.idempotencyKey = submission(request.postDataJSON());
    if (!current?.submit) {
      errors.push({ phase, source: 'submit guard', message: 'unexpected preheat POST' });
      return answer(route, row, { status: 409, json: { message: 'synthetic unexpected submit' } });
    }
    return answer(route, row, current.submit(row));
  }
  return answer(route, row, current?.read?.(row.operationId, row) ?? { status: 404, json: { message: 'synthetic scoped operation missing' } });
}

const refresh = () => page.getByTestId('dashboard-refresh-history');
const panel = () => page.getByTestId('dashboard-history-refresh-result');
const byKind = (kind, start = 0) => requests.slice(start).filter(row => row.kind === kind);
const readIds = (start = 0) => byKind('read', start).map(row => row.operationId);
const noPosts = start => assert.equal(byKind('submit', start).length, 0, 'unexpected POST');
const visible = (locator, name) => locator.getByText(name, { exact: true }).waitFor();
const storage = () => page.evaluate(({ operationKey, submissionKey }) => ({
  operation: localStorage.getItem(operationKey), submission: localStorage.getItem(submissionKey),
}), { operationKey, submissionKey });

async function navigate(label, route) {
  if (new URL(page.url()).pathname !== route) {
    const nav = page.getByRole('navigation', { name: 'FAMS 主导航' }).filter({ visible: true });
    try {
      const target = nav.getByRole('menuitem').filter({ has: page.getByText(label, { exact: true }) });
      const exactAccessibleMatches = await nav.getByRole('menuitem', { name: label, exact: true }).count();
      const textMatches = await target.count();
      observations.push({ id: 'navigation-locator', sequence: observations.length + 1, route, exactAccessibleMatches, textMatches });
      assert.equal(textMatches, 1, 'exact menu text must select one visible navigation item');
      await target.click();
      await page.waitForURL(base + route);
    } catch (error) {
      throw new Error(`PREHEAT_NAVIGATION_FAILED:${route}: ${String(error.message).slice(0, 6000)}`);
    }
  }
  await (route === guide ? page.getByTestId('user-guide-page') : refresh()).waitFor();
}

const toGuide = () => navigate('使用说明', guide);
const toDashboard = () => navigate('总览', dashboard);

async function seed(id = null) {
  await toGuide();
  await page.evaluate(({ operationKey, submissionKey, id }) => {
    localStorage.removeItem(operationKey);
    localStorage.removeItem(submissionKey);
    if (id !== null) localStorage.setItem(operationKey, id);
  }, { operationKey, submissionKey, id });
}

async function pollUntil(condition, label, ms = 5000) {
  const deadline = performance.now() + ms;
  while (performance.now() < deadline) {
    if (condition()) return;
    await delay(30, undefined, { signal });
  }
  throw new Error(`timed out: ${label}`);
}

async function check(id, action) {
  try {
    signal.throwIfAborted();
    await action();
    controls.push({ id, status: 'passed' });
  } catch (error) {
    controls.push({ id, status: 'failed', reason: String(error.message).split('\n')[0] });
    if (String(error.message).startsWith('PREHEAT_NAVIGATION_FAILED:')) throw error;
  }
}

async function runCase(id, fixture, action) {
  phase = id;
  try {
    await check(id, async () => {
      await toGuide();
      current = fixture;
      await action();
    });
  }
  finally {
    for (const gate of holds) gate.release();
  }
}

async function manualAndHotReentry() {
  let next = operation(alpha, 'running', { progressPct: 42, message: '合成已核对 1/2' });
  const hold = makeHold();
  await runCase('manual-and-hot-reentry', {
    submit: () => ({ hold, json: operation(alpha, 'queued', { message: '合成任务已排队' }) }),
    read: id => id === alpha ? { json: next } : { status: 404, json: {} },
  }, async () => {
    await seed();
    const start = requests.length;
    await toDashboard();
    await delay(settleMs, undefined, { signal });
    noPosts(start);
    assert.deepEqual(readIds(start), [], 'cold Dashboard started an Operation request');
    await refresh().click();
    await pollUntil(() => byKind('submit', start).length > 0, 'manual POST');
    const key = byKind('submit', start)[0].idempotencyKey;
    assert.equal((await storage()).submission, key, 'submission key unavailable while pending');
    assert(await refresh().isDisabled(), 'repeat click is not disabled during submit');
    const hit = await refresh().boundingBox();
    assert(hit, 'pending refresh control missing');
    await page.mouse.dblclick(hit.x + hit.width / 2, hit.y + hit.height / 2);
    assert.equal(byKind('submit', start).length, 1);
    hold.release();
    await visible(panel(), '合成已核对 1/2');
    const progress = panel().getByRole('progressbar');
    assert.equal(await progress.getAttribute('aria-valuenow'), '42');
    assert.equal((await storage()).operation, alpha, 'acknowledged id was not retained');
    assert.equal((await storage()).submission, null, 'acknowledged submission key not cleared');
    const beforeHot = requests.length;
    await toGuide();
    await toDashboard();
    await visible(panel(), '合成已核对 1/2');
    assert(readIds(beforeHot).length >= 1 && readIds(beforeHot).every(id => id === alpha));
    noPosts(beforeHot);
    next = operation(alpha, 'completed', { items: [updatedItem] });
    await visible(panel(), '已完成检查');
    await panel().getByText(/最近可信日期：2000-01-01 → 2000-01-03；新增 2 条/).waitFor();
    await visible(panel(), '已补入新历史');
    const ended = requests.length;
    await delay(settleMs, undefined, { signal });
    assert.deepEqual(readIds(ended), [], 'completed Operation kept polling');
    assert.equal(byKind('submit', start).length, 1);
  });
}

async function uncertainSubmissionRetry() {
  let attempts = 0;
  await runCase('submission-key-survives-retry-and-rotates', {
    submit: () => (++attempts === 1 ? { status: 503, json: { message: 'synthetic uncertain submit' } }
      : { json: operation(attempts === 2 ? retry : beta, 'completed') }),
    read: id => ({ json: operation(id, 'completed') }),
  }, async () => {
    await seed();
    await toDashboard();
    const start = requests.length;
    await refresh().click();
    await panel().getByText(/提交历史数据刷新任务失败/).waitFor();
    const first = byKind('submit', start)[0];
    assert(first && (await storage()).submission === first.idempotencyKey);
    await refresh().click();
    await visible(panel(), '已完成检查');
    assert.equal((await storage()).operation, retry);
    assert.equal((await storage()).submission, null);
    await refresh().click();
    await pollUntil(() => byKind('submit', start).length === 3, 'explicit new POST');
    const [original, reissued, fresh] = byKind('submit', start);
    assert.equal(original.idempotencyKey, reissued.idempotencyKey, 'uncertain submit replay changed key');
    assert.notEqual(fresh.idempotencyKey, original.idempotencyKey, 'acknowledged key reused for a new action');
    await pollUntil(() => readIds(start).includes(beta), 'new acknowledged id is polled');
  });
}

async function terminalCases() {
  for (const [id, status, expectedLabel, errorSummary, items] of [
    [partial, 'partial', '部分完成', null, [updatedItem, noNewItem, failedItem]],
    [failed, 'failed', '失败', 'synthetic_worker_failure', [updatedItem, failedItem]],
    [cancelled, 'cancelled', '已取消', 'synthetic_cancelled', [updatedItem, failedItem]],
  ]) {
    await runCase(`terminal:${status}`, { read: () => ({ json: operation(id, status, { errorSummary, items }) }) }, async () => {
      await seed(id);
      const start = requests.length;
      await toDashboard();
      await pollUntil(() => readIds(start).includes(id), 'stored id read');
      if (errorSummary) await visible(panel(), errorSummary);
      if (status === 'partial') {
        await panel().getByText(/旧历史不会因此变成新鲜数据/).waitFor();
        const noNew = panel().getByRole('listitem').filter({ hasText: 'SYN-B' });
        await visible(noNew, '暂无新收盘数据');
        await noNew.getByText(/2000-01-01 → 2000-01-01；新增 0 条/).waitFor();
        assert.equal(await noNew.getByText('已补入新历史', { exact: true }).count(), 0);
      }
      await panel().getByText(/原因：synthetic_provider_timeout/).waitFor();
      assert(!(await refresh().isDisabled()), 'terminal Operation kept the refresh control disabled');
      const end = requests.length;
      await delay(settleMs, undefined, { signal });
      assert.deepEqual(readIds(end), [], 'terminal Operation kept polling');
      noPosts(start);
      await visible(panel(), expectedLabel);
      assert.equal(await panel().getByText('已完成检查', { exact: true }).count(), 0);
    });
  }
}

async function storageAndScope() {
  await runCase('persisted-operation-resume', {
    read: () => ({ json: operation(stored, 'completed') }),
  }, async () => {
    await seed(stored);
    const start = requests.length;
    await toDashboard();
    await delay(settleMs, undefined, { signal });
    noPosts(start);
    assert.deepEqual(readIds(start), [stored], 'persisted Operation did not resume');
    await visible(panel(), '已完成检查');
  });

  await runCase('malformed-persisted-id-causes-no-read-or-task', {}, async () => {
    await seed(malformedId);
    const start = requests.length;
    await toDashboard();
    await delay(settleMs, undefined, { signal });
    noPosts(start);
    assert.deepEqual(readIds(start), [], 'malformed persisted id caused a GET');
  });

  await runCase('foreign-valid-id-with-scoped-denial', {
    read: () => ({ status: 404, json: { code: 'NOT_FOUND', message: 'synthetic scoped denial' } }),
  }, async () => {
    await seed(foreign);
    const start = requests.length;
    await toDashboard();
    await panel().getByText(/原任务未被重新提交/).waitFor();
    await delay(settleMs, undefined, { signal });
    assert.deepEqual(readIds(start), [foreign], 'scope denial continued polling');
    assert.equal((await storage()).operation, null, 'scoped NOT_FOUND kept the task pointer');
    assert.equal(await panel().getByRole('listitem').count(), 0, 'scope failure exposed items');
    noPosts(start);
    assert(!(await refresh().isDisabled()), 'invalid stored id permanently blocked a new explicit submission');
  });

  let infrastructureReads = 0;
  await runCase('infrastructure-404-keeps-pointer-until-explicit-read-retry', {
    read: () => (++infrastructureReads === 1
      ? { status: 404, json: { code: 'ROUTE_NOT_AVAILABLE', message: 'synthetic infrastructure error' } }
      : { json: operation(stored, 'completed', { message: '合成原任务重试读取成功' }) }),
  }, async () => {
    await seed(stored);
    const start = requests.length;
    await toDashboard();
    await panel().getByText(/原任务未被重新提交/).waitFor();
    await delay(settleMs, undefined, { signal });
    assert.deepEqual(readIds(start), [stored], 'infrastructure error retried without a click');
    assert.equal((await storage()).operation, stored, 'infrastructure error dropped the task pointer');
    assert(await refresh().isDisabled(), 'infrastructure error allowed a new submission before the task was read');
    await panel().getByRole('button', { name: '重试读取', exact: true }).click();
    await visible(panel(), '合成原任务重试读取成功');
    assert.deepEqual(readIds(start), [stored, stored], 'explicit retry changed the read target');
    assert.equal((await storage()).operation, stored, 'successful retry lost the stored task');
    noPosts(start);
  });

  await runCase('mismatched-dto-never-rendered', {
    read: () => ({
      json: { ...operation(beta, 'completed', { message: '合成错主体不应出现', items: [updatedItem] }), userId: 'synthetic-other-user' },
    }),
  }, async () => {
    await seed(foreign);
    const start = requests.length;
    await toDashboard();
    await pollUntil(() => byKind('read', start).some(row => row.browserFinished), 'synthetic scope response');
    await delay(settleMs, undefined, { signal });
    noPosts(start);
    assert(readIds(start).every(id => id === foreign), 'wrong DTO changed target identity');
    assert.equal(await panel().getByText('合成错主体不应出现', { exact: true }).count(), 0);
    assert.equal(await panel().getByRole('listitem').count(), 0, 'foreign DTO was rendered');
  });
}

async function unmountAndLateResponse() {
  await runCase('unmount-clears-scheduled-poll', {
    read: () => ({ json: operation(alpha, 'running', { message: '合成等待轮询' }) }),
  }, async () => {
    await seed(alpha);
    await toDashboard();
    await visible(panel(), '合成等待轮询');
    await toGuide();
    const start = requests.length;
    await delay(settleMs, undefined, { signal });
    assert.deepEqual(readIds(start), [], 'unmounted timer requested the old Operation');
    noPosts(start);
  });

  const hold = makeHold();
  await runCase('held-old-read-and-new-operation-after-unmount', {
    read: id => id === alpha ? { hold, json: operation(alpha, 'running', { message: '合成迟到旧操作' }) }
      : { json: operation(beta, 'completed', { message: '合成新操作保持' }) },
  }, async () => {
    await seed(alpha);
    const begin = requests.length;
    await toDashboard();
    await pollUntil(() => byKind('read', begin).some(row => row.operationId === alpha && row.held), 'old held read');
    const old = byKind('read', begin).find(row => row.operationId === alpha);
    await toGuide();
    await delay(350, undefined, { signal });
    observations.push({ id: 'held-http-at-unmount', browserError: old.browserError ?? null,
      browserFinished: old.browserFinished ?? false });
    await seed(beta);
    await toDashboard();
    await visible(panel(), '合成新操作保持');
    hold.release();
    await pollUntil(() => old.browserFinished || old.browserError, 'old read terminal');
    await delay(settleMs, undefined, { signal });
    await visible(panel(), '合成新操作保持');
    assert.equal(await panel().getByText('合成迟到旧操作', { exact: true }).count(), 0);
    assert.deepEqual(readIds(begin), [alpha, beta], 'old response started a new poll');
    noPosts(begin);
  });
}

async function responsive() {
  await runCase('preheat-control-at-three-widths', {}, async () => {
    await seed();
    await toDashboard();
    const start = requests.length;
    for (const width of [390, 768, 1440]) {
      await check(`preheat-control-${width}`, async () => {
        await page.setViewportSize({ width, height: 1000 });
        await refresh().scrollIntoViewIfNeeded();
        await refresh().focus();
        await page.keyboard.press('Shift+Tab');
        assert(!(await refresh().evaluate(button => document.activeElement === button)), 'keyboard focus could not leave the control');
        await page.keyboard.press('Tab');
        await refresh().evaluate(button => button.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
        const geometry = await refresh().evaluate(async button => {
          const samples = [], deadline = performance.now() + 1000;
          let previous, stableFrames = 0;
          do {
            await new Promise(resolve => requestAnimationFrame(resolve));
            const rect = button.getBoundingClientRect();
            const hit = document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2);
            const sample = { left: rect.left, right: rect.right, top: rect.top, bottom: rect.bottom,
              width: rect.width, height: rect.height, viewportWidth: innerWidth, viewportHeight: innerHeight,
              focused: document.activeElement === button, pointerHit: button.contains(hit) };
            const valid = sample.focused && sample.pointerHit && rect.width > 0 && rect.height > 0
              && rect.left >= 0 && rect.right <= innerWidth && rect.top >= 0 && rect.bottom <= innerHeight;
            stableFrames = valid && previous && ['left', 'right', 'top', 'bottom'].every(key =>
              Math.abs(sample[key] - previous[key]) < 0.5) ? stableFrames + 1 : 0;
            samples.push(sample);
            if (samples.length > 12) samples.shift();
            if (stableFrames >= 2) return { passed: true, stableFrames, samples };
            previous = sample;
          } while (performance.now() < deadline);
          return { passed: false, stableFrames, samples };
        });
        observations.push({ id: 'preheat-control-geometry', width, ...geometry });
        const shot = await refresh().locator('..').screenshot({ animations: 'disabled', timeout: 5000 });
        assert(shot.length <= 512 * 1024, 'preheat screenshot exceeds 512 KiB allocation');
        const filename = `synthetic-preheat-control-${width}.png`;
        fs.writeFileSync(`${out}/${filename}`, shot, { flag: 'wx', mode: 0o600 });
        screenshots.push({ width, filename, bytes: shot.length, sha256: sha256(shot), synthetic: true,
          controlPassed: geometry.passed });
        assert(geometry.passed, 'preheat control does not receive focus or pointer at this width after bounded responsive layout settling');
      });
    }
    noPosts(start);
  });
}

function startCorsFixture() {
  return new Promise((resolve, reject) => {
    const server = createServer((request, response) => {
      const method = request.method, suffix = request.url;
      const origin = request.headers.origin, host = request.headers.host;
      const requestedMethod = request.headers['access-control-request-method'];
      const requestedHeaders = request.headers['access-control-request-headers'];
      const deniedHeaderPresent = request.headers['x-fams-denied'] !== undefined;
      const loopback = ['::1', '::ffff:127.0.0.1', '127.0.0.1'].includes(request.socket.remoteAddress);
      const result = loopback && !deniedHeaderPresent
        ? transportTools.preheatCorsPolicy({ method, suffix, host, origin, requestedMethod, requestedHeaders })
        : { status: 403, reason: loopback ? 'headers' : 'peer' };
      const allowed = result.status === 200 || result.status === 204;
      corsRequests.push({ phase, method, suffix, host, origin, requestedMethod, requestedHeaders, deniedHeaderPresent,
        status: result.status, reason: result.reason, allowOrigin: allowed ? base : null });
      const headers = { 'cache-control': 'no-store', vary: 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' };
      if (allowed) headers['access-control-allow-origin'] = base;
      if (result.status === 204) {
        headers['access-control-allow-methods'] = 'GET';
        headers['access-control-allow-headers'] = 'content-type';
        headers['access-control-max-age'] = '0';
      }
      if (result.status !== 204) headers['content-type'] = 'application/json';
      response.writeHead(result.status, headers);
      response.end(result.status === 204 ? undefined
        : JSON.stringify(allowed ? shellReads.get(suffix) : { message: 'synthetic CORS guard rejected request' }));
    });
    server.once('error', reject);
    // Preflight has already proven that the namespace exposes only loopback.
    server.listen({ host: '::', port: 4000, ipv6Only: false }, () => {
      server.removeListener('error', reject);
      server.on('error', error => life.stop(error));
      resolve({ close: () => new Promise((done, fail) => {
        server.close(error => error ? fail(error) : done());
        server.closeAllConnections();
      }) });
    });
  });
}

async function checkNormalCors() {
  phase = 'normal-absolute-api-cors';
  await check(phase, async () => {
    await pollUntil(() => ['/health', unreadPath].every(suffix => corsRequests.some(row =>
      row.method === 'GET' && row.suffix === suffix && row.status === 200 && row.origin === base)
      && requests.some(row => row.kind === 'cors-shell' && row.origin === apiOrigin
        && row.path === suffix.split('?')[0] && row.responseStatus === 200 && row.browserFinished)), 'normal app cross-origin reads');
    await pollUntil(() => routing.size === 0 && requests.every(row => row.browserFinished || row.browserError),
      'routed App requests drained before native CORS probe');
    // A fresh context is required: Fetch interception bypasses native preflight.
    // Close the completed App context first; never overlap active page journeys.
    const browser = page.context().browser();
    assert(browser, 'owned browser required for the native CORS probe');
    await wait(() => page.context().close(), 5000, 'completed App context close');
    observations.push({ id: 'app-context-closed-before-native-cors', closed: true });
    const corsContext = await life.acquire('cors-context', () => browser.newContext({
      viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: false,
    }));
    const corsPage = await corsContext.newPage();
    corsContext.on('page', popup => {
      errors.push({ phase, source: 'CORS frame guard', message: 'unexpected additional page' });
      void popup.close().catch(error => life.stop(error));
    });
    corsPage.on('pageerror', error => errors.push({ phase, source: 'CORS page', message: error.message }));
    corsPage.on('requestfinished', request => {
      const row = seenRequest.get(request);
      if (row) row.browserFinished = true;
    });
    corsPage.on('requestfailed', request => {
      const row = seenRequest.get(request);
      if (row) {
        row.browserError = request.failure()?.errorText ?? 'requestfailed';
        row.expectedCorsDenial = row.kind === 'cors-shell' && request.headers()['x-fams-denied'] === '1';
      }
    });
    corsPage.on('response', response => {
      const row = seenRequest.get(response.request());
      if (row) row.responseStatus = response.status();
    });
    corsPage.on('request', request => {
      const url = new URL(request.url());
      const suffix = url.pathname + url.search;
      const method = request.method();
      const document = request.resourceType() === 'document';
      const kind = url.origin === base && method === 'GET' && document && suffix === '/fams-user-guide.html'
        ? 'cors-probe-document'
        : url.origin === apiOrigin && suffix === unreadPath && ['GET', 'OPTIONS'].includes(method)
          ? method === 'OPTIONS' ? 'cors-preflight' : 'cors-shell' : null;
      const row = { number: requests.length + 1, phase, method, origin: url.origin, path: url.pathname,
        kind, operationId: null, atMs: performance.now() - started, browserRouting: false };
      requests.push(row);
      seenRequest.set(request, row);
      if (!kind) {
        const error = new Error(`unexpected unrouted CORS probe request: ${method} ${url.origin}${suffix}`);
        errors.push({ phase, source: 'CORS probe scope', message: error.message });
        life.stop(error);
      }
    });
    const document = await corsPage.goto(base + '/fams-user-guide.html', { waitUntil: 'load', timeout: 8000 });
    assert(document?.status() === 200 && sha256(await document.body()) === identity.guideSha256,
      'unrouted CORS probe must retain the exact App origin and pinned static guide');
    const checkStart = corsRequests.length;
    const result = await corsPage.evaluate(async url => {
      const read = await fetch(url, { headers: { 'Content-Type': 'application/json' } });
      const body = await read.json();
      let denied = false;
      try { await fetch(url, { headers: { 'X-FAMS-Denied': '1' } }); }
      catch (error) { denied = error instanceof TypeError; }
      return { status: read.status, body, denied };
    }, apiOrigin + unreadPath);
    assert.deepEqual(result, { status: 200, body: [], denied: true });
    const probes = corsRequests.slice(checkStart);
    assert(probes.some(row => row.method === 'OPTIONS' && row.requestedHeaders === 'content-type'
      && row.requestedMethod === 'GET' && row.status === 204 && row.allowOrigin === base),
    'native browser must send the allowed content-type OPTIONS preflight');
    assert(probes.some(row => row.method === 'OPTIONS' && row.requestedHeaders === 'x-fams-denied'
      && row.status === 403 && row.allowOrigin === null),
    'native browser must send and reject the forbidden-header OPTIONS preflight');
    assert(!probes.some(row => row.method === 'GET' && row.deniedHeaderPresent),
      'forbidden-header GET must never reach the synthetic API');
    for (const [method, suffix, origin, expected] of [
      ['GET', unreadPath, 'http://127.0.0.1:4174', 403],
      ['GET', '/api/v1/alerts/unread?userId=foreign&limit=30', base, 404],
      ['DELETE', unreadPath, base, 405],
    ]) {
      const result = await new Promise((resolve, reject) => {
        const request = httpRequest(apiOrigin + suffix, { method, headers: { origin }, signal }, response => {
          response.once('error', reject);
          response.once('end', () => resolve({ status: response.statusCode, allowOrigin: response.headers['access-control-allow-origin'] }));
          response.resume();
        });
        request.once('error', reject);
        request.end();
      });
      assert.deepEqual(result, { status: expected, allowOrigin: undefined });
    }
  });
}

async function journey() {
  preflight();
  phase = 'launch';
  const { chromium } = await import('/repo/dependencies/playwright-core/index.mjs');
  const browser = await life.acquire('browser', () => chromium.launch({
    executablePath: '/repo/dependencies/browser/headless_shell', headless: true, timeout: 15_000,
    args: ['--no-proxy-server', '--no-zygote', '--in-process-gpu', '--num-raster-threads=1',
      '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'],
  }));
  if (crossOrigin) await life.acquire('synthetic-cors-server', startCorsFixture);
  const context = await life.acquire('context', () => browser.newContext({
    viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: false,
  }));
  await context.route('**/*', route => {
    const task = routeRequest(route).catch(async error => {
      errors.push({ phase, source: 'route', message: String(error.message).split('\n')[0] });
      try { await route.abort('failed'); } catch { /* already handled; original error retained */ }
    });
    routing.add(task);
    void task.then(() => routing.delete(task));
    return task;
  });
  await context.routeWebSocket('**/*', async socket => {
    errors.push({ phase, source: 'WebSocket', message: 'unexpected WebSocket' });
    try { await socket.close(); } catch (error) { errors.push({ phase, source: 'WebSocket close', message: error.message }); }
  });
  page = await context.newPage();
  page.setDefaultTimeout(5000);
  context.on('page', popup => {
    errors.push({ phase, source: 'frame guard', message: 'unexpected additional page' });
    void popup.close().catch(error => { errors.push({ phase, source: 'additional page close', message: error.message }); });
  });
  page.on('pageerror', error => errors.push({ phase, source: 'page', message: error.message }));
  page.on('requestfinished', request => {
    const row = seenRequest.get(request);
    if (row) row.browserFinished = true;
  });
  if (crossOrigin) page.on('response', response => {
    const row = seenRequest.get(response.request());
    if (row?.kind === 'cors-shell' || row?.kind === 'cors-preflight') row.responseStatus = response.status();
  });
  page.on('requestfailed', request => {
    const row = seenRequest.get(request);
    if (row) {
      row.browserError = request.failure()?.errorText ?? 'requestfailed';
      if (crossOrigin && row.phase === 'normal-absolute-api-cors' && row.kind === 'cors-shell'
        && request.headers()['x-fams-denied'] === '1') row.expectedCorsDenial = true;
    }
  });
  await page.goto(base + guide, { waitUntil: 'domcontentloaded', timeout: 8000 });
  await page.getByTestId('user-guide-page').waitFor();
  await responsive();
  assert(controls.every(row => row.status === 'passed'), 'responsive reproducer failed; remaining operation cases were not rerun');
  await manualAndHotReentry();
  await uncertainSubmissionRetry();
  await terminalCases();
  await storageAndScope();
  await unmountAndLateResponse();
  if (crossOrigin) await checkNormalCors();
  await pollUntil(() => routing.size === 0 && requests.every(row => row.browserFinished || row.browserError), 'owned fixture requests drained');
  const unexpected = requests.filter(row => row.browserError && !row.expectedCorsDenial
    && !(row.browserError === 'net::ERR_ABORTED' && (row.held || row.kind === 'shell' || row.kind === 'cors-shell')));
  assert.equal(unexpected.length, 0, 'unexpected request failed');
}

function save(forced = false) {
  const expectedCleanup = crossOrigin ? ['browser', 'synthetic-cors-server', 'context', 'cors-context'] : ['browser', 'context'];
  const success = !forced && !life.primary && (crossOrigin ? controls.length === 17 : controls.length > 0) && controls.every(row => row.status === 'passed')
    && screenshots.length === 3 && !errors.length && life.cleanup.length === expectedCleanup.length
    && life.cleanup.every((row, index) => row.step === expectedCleanup[index] && row.status === 'passed');
  if (out) fs.writeFileSync(`${out}/preheat-native-ui.json`, JSON.stringify({
    status: success ? 'passed' : forced ? 'timeout' : 'failed', fixture: 'native_app_synthetic_http_component',
    realProvider: false, realAccount: false, realBackend: false, productionUsed: false, humanAcceptance: false,
    ...(crossOrigin ? { transport: { appOrigin: base, apiOrigin, actualCrossOriginNetwork: 'private synthetic loopback HTTP',
      sameOriginDashboard: 'browser route fixture for relative operation and dashboard shell requests',
      productionCorsVerified: false, corsRequests } } : {}),
    identity, phase, controls, observations, requests, assetChecks, screenshots, errors, cleanup: life.cleanup,
    failure: life.primary?.message ?? null, elapsedMs: performance.now() - started, interruption: interruption ?? null,
  }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  const failed = controls.filter(row => row.status === 'failed').map(row => row.id);
  console.log(`native holdings preheat synthetic component: ${success ? 'passed' : 'failed'}; ${controls.length} recorded checks`);
  if (!success) console.error(JSON.stringify({ failed, faultCount: errors.length, primary: life.primary?.message ?? null, cleanup: life.cleanup }));
  return success;
}

for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) process.on(name, () => {
  interruption ??= code;
  life.stop(new Error(`interrupted by ${name}`));
});
const hardDeadline = setTimeout(() => {
  life.stop(new Error('hard deadline reached'));
  try { save(true); } finally { process.exit(124); }
}, 102_000);
try { await wait(journey, 90_000, 'native preheat component'); }
catch (error) { life.stop(error); }
finally {
  for (const gate of holds) gate.release();
  await life.finish();
  await life.waitForLate();
  clearTimeout(hardDeadline);
  if (!save()) process.exitCode = interruption ?? 1;
  if (life.cleanup.some(row => row.status === 'failed')) process.exit(process.exitCode);
}
