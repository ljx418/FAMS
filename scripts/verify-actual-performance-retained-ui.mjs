import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { servedLifecycle, within } from './mainline-served-lifecycle.mjs';
import { SYNTHETIC_SCENARIOS, syntheticRoute } from './mainline-integration-scenarios.mjs';

const app = 'http://127.0.0.1:4173';
const api = 'http://localhost:4000';
const performancePage = '/actual-performance';
const comparisonPage = '/strategy-run/portfolio';
const mainline = '/api/v1/platform-performance';
const platform = '/api/v1/platform-workflow/v2';
const session = '/api/v1/research-history/session';
const comparisonRuns = '/api/v1/portfolio-backtest/alipay-comparison/runs';
const selectionPath = 'docs/audits/platform-mainline-integration-2026-11-23/TARGETED_UI_CHECKS.json';
const runId = 'synthetic-metrics-001';
const start = '2000-01-01', end = '2000-01-05';
const principalId = 'synthetic-performance-principal';
const executionBoundary = {
  formalTradingUnlocked: false, autoTradeUnlocked: false, canCreateOrder: false, orderCreateAllowed: false,
};
const methodVersion = 'fams.mainline.actual-performance.twr.v1';
const schemaVersion = 'fams.mainline.actual-performance.schema.v1';
const contractVersion = 'fams.mainline.actual-performance.v1';
const stageId = 'FAMS-MAINLINE-INTEGRATION-2026-11-23';
const generatedAt = end + 'T00:00:00.000Z';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.woff': 'font/woff', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
};
const accounts = ['synth-a', 'synth-b', 'synth-c', 'synth-d'];
const [accountA, accountB, accountC, accountD] = accounts;
const scope = accountId => ({ accountId, currency: 'CNY', start, end });
const query = accountId => new URLSearchParams(scope(accountId)).toString();
const actualPath = (accountId, source = 'mainline') => (source === 'platform' ? platform + '/performance' : mainline + '/actual') + '?' + query(accountId);
const pagePath = (accountId, source = 'mainline') => performancePage + '?' + (source === 'platform' ? 'source=platform&' : '') + query(accountId);

const capabilities = {
  schemaVersion, contractVersion, methodVersion, stageId, generatedAt, supported: true,
  status: 'supported', reason: null, missing: [], requiredScope: 'actual-performance:read', boundary: executionBoundary,
};

export function performanceFixture(accountId, label) {
  assert(accounts.includes(accountId));
  const missing = unit => ({ value: null, unit, status: 'insufficient', reason: '合成控制缺少观测' });
  return {
    schemaVersion, contractVersion, methodVersion, stageId, generatedAt,
    source: { type: 'actual', accountId, currency: 'CNY', asOf: generatedAt, sourceVersion: label,
      immutableSourceIdentity: 'synthetic:' + label, completeness: { status: 'insufficient', missing: ['synthetic'] } },
    scope: { ...scope(accountId), basketId: null, strategyKey: null, timezone: 'Asia/Shanghai' },
    series: { metrics: { periodPnl: missing('CNY'), periodReturn: missing('%'), maxDrawdown: missing('%'), netExternalFlow: missing('CNY') },
      segments: [], navPoints: [], coverage: { declaredStart: start, declaredEnd: end, complete: false,
        observedStart: null, observedEnd: null, note: '合成工程控制' } },
    contributions: [], reconciliation: { accountPeriodPnl: null, contributionSum: null, residual: null,
      status: 'insufficient', reason: '合成控制缺少观测', tolerance: 0.01 },
    limitations: [], blockers: [], notices: [], executionEligible: false, boundary: executionBoundary,
  };
}

export const comparisonFixture = {
  schemaVersion: 'portfolio.alipay_comparison.saved_run_detail.v1', operationId: runId, status: 'completed',
  amountDisclosure: 'withheld_saved_research_artifact', precisionRedacted: true,
  notTradingAdvice: true, tradeAdvice: null, currentAdviceReadiness: null,
  study: { ...SYNTHETIC_SCENARIOS.PORTFOLIO_RUN.study, strategies: [
    { strategyId: 'current_alipay_buy_hold', group: 'baseline', metrics: { maxDrawdownPercent: 0 } },
    { strategyId: 'synthetic-target', group: 'target', metrics: { annualizedReturnPercent: 0, maxDrawdownPercent: null } },
  ] },
};

export function bindRetainedApp(root, source, selection, manifestBytes) {
  const binding = source.retainedFrontend;
  assert.equal(source.mode, 'preheat-ui');
  assert.equal(source.sourceBinding, 'retained_performance_frontend_without_financial_inputs');
  assert.equal(source.financialInputMapping, false);
  assert.deepEqual(source.realInputs, []);
  assert.equal(sha256(selection), binding.selectionSha256);
  const selected = JSON.parse(selection).actualPerformanceRetainedUi;
  assert.equal(source.jobId, selected.jobId);
  for (const key of ['retainedJobId', 'manifestSha256', 'indexSha256', 'appProjectionSha256',
    'strategyWorkspaceSha256', 'actualPerformanceSha256', 'distFiles', 'checks']) assert.equal(binding[key], selected[key], key);
  assert.equal(binding.verifiedSoftwarePayloads, selected.softwareFiles);
  assert.equal(binding.verifiedSoftwareBytes, selected.softwareBytes);
  assert.equal(binding.manifestPath, 'frontend/native-candidate-manifest.json');
  assert.equal(sha256(manifestBytes), binding.manifestSha256);
  const manifest = JSON.parse(manifestBytes);
  assert.equal(manifest.jobId, binding.retainedJobId);
  assert.equal(manifest.financialInputMapping, false);
  assert.deepEqual(manifest.realInputs, []);
  assert.equal(manifest.toolchainManifestSha256, source.toolchainManifestSha256);
  assert.deepEqual(manifest.packageBaseline.app, { files: 171, sha256: binding.appProjectionSha256 });
  assert.equal(manifest.build.apiBase, api);
  assert.equal(manifest.build.previewOrigin, app);
  assert.equal(manifest.build.uiStatus, 'not_run');
  const delta = manifest.packageBaseline.twoPageDelta.changes.map(({ after }) => [after.path, after.sha256]);
  assert.deepEqual(delta, [
    ['frontend/src/pages/ActualPerformance.tsx', binding.actualPerformanceSha256],
    ['frontend/src/pages/StrategyWorkspace.tsx', binding.strategyWorkspaceSha256],
  ]);
  const assets = new Map();
  for (const row of manifest.files.filter(item => item.path.startsWith('frontend/dist/'))) {
    assert.match(row.path, /^frontend\/dist\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/);
    const file = path.join(root, row.path);
    assert(fs.realpathSync(file) === file && fs.lstatSync(file).isFile(), row.path);
    const body = fs.readFileSync(file);
    assert.equal(body.length, row.bytes, row.path);
    assert.equal(sha256(body), row.sha256, row.path);
    const url = row.path.slice('frontend/dist'.length);
    assert(!assets.has(url));
    assets.set(url, { body, sha256: row.sha256, contentType: mime[path.extname(url)] ?? 'application/octet-stream' });
  }
  assert.equal(assets.size, binding.distFiles);
  const index = assets.get('/index.html');
  assert.equal(index.sha256, binding.indexSha256);
  const entryAssets = [...index.body.toString().matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]);
  assert(entryAssets.length && entryAssets.every(asset => assets.has(asset)));
  return { assets, binding, entryAssets };
}

function platformEnvelope(accountId, version, label) {
  return { schemaVersion: 'fams.platform-performance.v1', principalId, accountId, seriesId: 'synthetic-series',
    seriesVersion: version, roleVersion: version, inputKind: 'synthetic_control', status: 'available', blockers: [],
    sourceIdentities: [], basketBindings: [], roleLabels: [], performance: performanceFixture(accountId, label), executionBoundary };
}

function resources() {
  return Object.fromEntries(['pids.current', 'pids.max', 'pids.events', 'memory.peak', 'memory.events']
    .map(name => [name, fs.readFileSync('/limits/' + name, 'utf8').trim()]));
}

function hitResourceLimit(observation) {
  return /^max\s+[1-9]/m.test(observation['pids.events']) ||
    /^(high|max|oom|oom_kill)\s+[1-9]/m.test(observation['memory.events']);
}

function instrumentFetch({ mainlineRead, platformRead }) {
  const fetchOriginal = window.fetch.bind(window);
  window.syntheticPerformance = { late: [], requests: [] };
  window.fetch = (input, init) => {
    const target = new URL(input instanceof Request ? input.url : input, location.href);
    if (target.origin !== location.origin || ![mainlineRead, platformRead].includes(target.pathname)) return fetchOriginal(input, init);
    const suffix = target.pathname + target.search;
    const row = { suffix, aborted: init?.signal?.aborted ?? false, bodyRead: false };
    window.syntheticPerformance.requests.push(row);
    init?.signal?.addEventListener('abort', () => { row.aborted = true; }, { once: true });
    if (!window.syntheticPerformance.late.includes(suffix)) return fetchOriginal(input, init);
    return fetchOriginal(input, { ...init, signal: undefined }).then(response => {
      const originalJson = response.json.bind(response);
      response.json = async () => {
        const value = await originalJson();
        row.bodyRead = true;
        return value;
      };
      return response;
    });
  };
}

async function run() {
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
  assert.equal(process.cwd(), '/repo/backend');
  assert.equal(process.argv.length, 2);
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
    .filter(line => line.includes(':')).map(line => line.split(':')[0].trim());
  assert.deepEqual(interfaces, ['lo']);
  for (const forbidden of ['/mnt/c', '/repo/docs/g1-input', '/repo/backend/src', '/repo/backend/data',
    '/repo/frontend/src', '/repo/frontend/platform-readonly', '/repo/frontend/.env', '/work/forbidden-unused.db'])
    assert(!fs.existsSync(forbidden), forbidden);
  const source = JSON.parse(fs.readFileSync('/work/source-identity.json'));
  const { assets, binding, entryAssets } = bindRetainedApp('/repo', source, fs.readFileSync('/repo/' + selectionPath),
    fs.readFileSync('/repo/frontend/native-candidate-manifest.json'));
  const life = servedLifecycle({ journeyMs: 90_000, closeMs: 5000 });
  const { signal } = life;
  const checks = [], requests = [], failedRequests = [], pageErrors = [];
  const plans = new Map();
  let platformVersion = 1, phase = 'setup';
  let comparisonOpened = false;

  const monitor = setInterval(() => {
    if (hitResourceLimit(resources()))
      life.fail('resource-limit', Error('retained UI exceeded its fixed resource profile'));
  }, 250);
  const stop = name => life.fail('signal', new Error(name));
  for (const name of ['SIGINT', 'SIGTERM']) process.once(name, stop);

  function plan(suffix, status, body, hold = false) {
    assert(!plans.has(suffix), 'unconsumed response plan: ' + suffix);
    let enter, release;
    const entered = new Promise(resolve => { enter = resolve; });
    const pending = hold ? new Promise(resolve => { release = resolve; }) : Promise.resolve();
    const reply = { status, body, enter, pending, cancelled: false };
    plans.set(suffix, reply);
    return { entered: () => within(() => entered, 7500, suffix, signal), release,
      cancel: () => { reply.cancelled = true; release(); } };
  }

  async function dispatch(route) {
    const request = route.request();
    const url = new URL(request.url()), suffix = url.pathname + url.search, method = request.method();
    const row = { phase, method, origin: url.origin, suffix };
    requests.push(row);
    const json = (body, status = 200, headers = {}) => {
      row.status = status;
      return route.fulfill({ json: body, status, headers });
    };
    if (url.origin === app && method === 'GET' && !url.username && !url.password) {
      const document = request.isNavigationRequest() && [performancePage, comparisonPage].includes(url.pathname);
      const asset = assets.get(document ? '/index.html' : suffix);
      if (asset) {
        Object.assign(row, { kind: document ? 'document' : 'asset', sha256: asset.sha256, status: 200 });
        return route.fulfill({ body: asset.body, contentType: asset.contentType });
      }
      if (suffix === '/vite.svg') return json({ code: 'FAVICON_NOT_RETAINED' }, 404);
      const planned = plans.get(suffix);
      if (planned) {
        plans.delete(suffix);
        planned.enter();
        await within(() => planned.pending, 12_000, 'release ' + suffix, signal);
        if (planned.cancelled) {
          row.kind = 'client-cancelled';
          return;
        }
        return json(planned.body, planned.status);
      }
      if (suffix === mainline + '/capabilities') return json(capabilities);
      if (suffix === platform + '/capabilities' && comparisonOpened)
        return json({ code: 'AUTH_REQUIRED', message: '合成未连接账户工作区' }, 401);
      if (suffix === platform + '/capabilities')
        return json({ principalId, allowedAccounts: [accountB], allowedStrategies: [], writeEnabled: false,
          inputKind: 'synthetic_control', performanceSeries: 'available', observationsEnabled: false, executionBoundary });
      if (suffix === platform + '/context?accountId=' + accountB) {
        row.version = platformVersion;
        return json({ principalId, accountId: accountB, activeSeriesId: 'synthetic-series',
          seriesVersion: platformVersion, context: { roleVersion: platformVersion } });
      }
      if (suffix === platform + '/observations?accountId=' + accountB) return json({ principalId, accountId: accountB });
      if (suffix === comparisonRuns + '?userId=default&limit=10')
        return json({ runs: [{ operationId: runId, status: 'completed', summary: { period: comparisonFixture.study.period } }] });
      if (suffix === comparisonRuns + '/' + runId + '?userId=default') return json(comparisonFixture);
      const shellReads = [
        '/api/v1/investment-workflow/asset-strategies',
        '/api/v1/investment-workflow/asset-strategy-config/defensive_permanent_portfolio/versions?userId=default',
        '/api/v1/investment-workflow/strategy-performance?userId=default',
        '/api/v1/investment-policy/current?userId=default',
        '/api/v1/portfolio-backtest/alipay-comparison/active-plan?userId=default',
        '/api/v1/alerts/unread?userId=default&limit=30', '/health',
      ];
      if (shellReads.includes(suffix)) return json(syntheticRoute(method, url.pathname).body);
    }
    if (url.origin === app && method === 'POST' && suffix === session && !request.postData())
      return json({ generation: 1, expiresAt: new Date(Date.now() + 180_000).toISOString(), scopes: ['actual-performance:read'] });
    if (url.origin === api && ['/health', '/api/v1/alerts/unread?userId=default&limit=30'].includes(suffix)) {
      const headers = { 'access-control-allow-origin': app, 'access-control-allow-methods': 'GET',
        'access-control-allow-headers': 'content-type' };
      if (method === 'OPTIONS') {
        row.status = 204;
        return route.fulfill({ status: 204, headers });
      }
      if (method === 'GET') return json(syntheticRoute(method, url.pathname).body, 200, headers);
    }
    row.kind = 'refused';
    await route.abort('blockedbyclient');
    if (url.origin !== app || suffix.startsWith('/api/')) life.fail(phase, Error('fixture refused ' + method + ' ' + url.origin + suffix));
  }

  try {
    const { chromium } = await import('/repo/dependencies/playwright-core/index.mjs');
    const browser = await life.acquire('browser', () => chromium.launch({
      executablePath: '/repo/dependencies/browser/headless_shell', headless: true, timeout: 15_000,
      args: ['--no-proxy-server', '--no-zygote', '--in-process-gpu', '--num-raster-threads=1',
        '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'],
    }));
    const context = await life.acquire('context', () => browser.newContext({
      viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: false,
    }));
    await context.route('**/*', async route => {
      try {
        await dispatch(route);
      } catch (error) {
        life.fail(phase, error);
        try { await route.abort('failed'); } catch { /* The browser may already have cancelled the request. */ }
      }
    });
    await context.routeWebSocket('**/*', socket => {
      life.fail(phase, Error('unexpected WebSocket ' + socket.url()));
      void socket.close().catch(() => {});
    });
    await context.addInitScript(instrumentFetch, { mainlineRead: mainline + '/actual', platformRead: platform + '/performance' });
    const page = await life.run('page', () => context.newPage());
    context.on('page', popup => {
      life.fail(phase, Error('unexpected popup ' + popup.url()));
      void popup.close().catch(() => {});
    });
    page.setDefaultTimeout(6500);
    page.on('pageerror', error => pageErrors.push({ phase, message: error.message }));
    page.on('requestfailed', request => failedRequests.push({ phase, url: request.url(), error: request.failure()?.errorText }));
    const test = name => page.getByTestId('actual-performance-' + name);
    const readCount = suffix => requests.filter(row => row.suffix === suffix).length;
    const watch = (suffix, startAt = 0, bodyRead = false) => page.waitForFunction(({ suffix, startAt, bodyRead }) =>
      window.syntheticPerformance.requests.slice(startAt).some(row => row.suffix === suffix && row.aborted && (!bodyRead || row.bodyRead)),
    { suffix, startAt, bodyRead });
    const paint = () => page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const allowLate = suffix => page.evaluate(value => { window.syntheticPerformance.late = [value]; }, suffix);
    const browserReadCount = () => page.evaluate(() => window.syntheticPerformance.requests.length);
    const display = async label => {
      await test('result').getByText(label, { exact: true }).waitFor();
      await paint();
      assert.equal(await test('error').count(), 0);
    };
    const settledDisplay = async label => {
      await paint();
      assert(await test('result').getByText(label, { exact: true }).isVisible(), label + ' disappeared');
      assert.equal(await test('error').count(), 0);
    };
    const submitAccount = async accountId => {
      await test('account').fill(accountId);
      await test('account').blur();
      await page.waitForURL(app + pagePath(accountId));
    };
    // Commit source / exit routes through the already-mounted BrowserRouter.
    const commit = suffix => page.evaluate(value => {
      history.pushState({ idx: (history.state?.idx ?? 0) + 1, key: 'fixture-pop-' + performance.now(), usr: null }, '', value);
      window.dispatchEvent(new PopStateEvent('popstate', { state: history.state }));
    }, suffix);
    const check = async (id, action) => {
      phase = id;
      console.log('START ' + id);
      try {
        await life.run(id, action);
        checks.push({ id, status: 'passed' });
      } catch (error) {
        checks.push({ id, status: 'failed', reason: error.message });
        throw error;
      }
    };

    const a = actualPath(accountA), b = actualPath(accountB), c = actualPath(accountC), d = actualPath(accountD);
    await check('warm-cache-and-late-success-error', async () => {
      const response = await page.goto(app + performancePage + '?currency=CNY&start=' + start + '&end=' + end);
      assert.equal(response.status(), 200);
      assert.equal(sha256(await response.body()), binding.indexSha256);
      await page.getByTestId('actual-performance-page').waitFor();
      await page.getByText('当前服务端没有获准的真实账户来源，读取会被明确拒绝。', { exact: true }).waitFor({ state: 'hidden' });
      plan(b, 200, performanceFixture(accountB, 'cached B'));
      await submitAccount(accountB);
      await display('cached B');
      await allowLate(a);
      for (const [status, body] of [[200, performanceFixture(accountA, 'late success A')],
        [500, { code: 'SYNTHETIC_LATE_ERROR', message: 'late error A' }]]) {
        const offset = await browserReadCount();
        const late = plan(a, status, body, true);
        await submitAccount(accountA);
        await late.entered();
        await page.goBack();
        await page.waitForURL(app + pagePath(accountB));
        await display('cached B');
        assert.equal(readCount(b), 1);
        await watch(a, offset);
        late.release();
        await watch(a, offset, true);
        await settledDisplay('cached B');
      }
    });
    await check('uncached-navigation-and-manual-query', async () => {
      const offset = await browserReadCount();
      const late = plan(a, 200, performanceFixture(accountA, 'older A'), true);
      await submitAccount(accountA);
      await late.entered();
      const cold = plan(c, 200, performanceFixture(accountC, 'cold C'), true);
      await submitAccount(accountC);
      await cold.entered();
      await watch(a, offset);
      late.release();
      await watch(a, offset, true);
      await paint();
      assert(await page.getByText('正在读取已确认账户事实…').isVisible());
      assert.equal(await test('result').count(), 0);
      cold.release();
      await display('cold C');
      assert.equal(readCount(c), 1);
      // Preserve field focus for the change-query handler branch. Ordinary blur navigation
      // and the same-query pointer click are exercised independently.
      await test('account').fill(accountB);
      plan(b, 200, performanceFixture(accountB, 'manual changed B'));
      await test('load').evaluate(button => button.click());
      await page.waitForURL(app + pagePath(accountB));
      await display('manual changed B');
      assert.equal(readCount(b), 2);
      const historyLength = await page.evaluate(() => history.length);
      plan(b, 200, performanceFixture(accountB, 'manual same B'));
      await test('load').click();
      await display('manual same B');
      assert.equal(readCount(b), 3);
      assert.equal(await page.evaluate(() => history.length), historyLength);
      await page.goBack();
      await display('cold C');
      await page.goForward();
      await display('manual same B');
      assert.equal(readCount(c), 1);
      assert.equal(readCount(b), 3);
      await test('account').fill(accountC);
      plan(c, 200, performanceFixture(accountC, 'manual pointer C'));
      await test('load').click();
      await page.waitForURL(app + pagePath(accountC));
      await display('manual pointer C');
      assert.equal(readCount(c), 2);
    });
    await check('source-switch-and-single-version-recovery', async () => {
      const offset = await browserReadCount();
      await allowLate(d);
      const old = plan(d, 200, performanceFixture(accountD, 'obsolete mainline D'), true);
      await submitAccount(accountD);
      await old.entered();
      const platformPath = actualPath(accountB, 'platform');
      const mismatch = plan(platformPath, 200, platformEnvelope(accountB, 2, 'version mismatch'), true);
      await commit(pagePath(accountB, 'platform'));
      await mismatch.entered();
      assert.equal(await test('result').count(), 0);
      await watch(d, offset);
      platformVersion = 2;
      // Schedule the recovery reply before allowing the first response to reach React.
      const recovery = plan(platformPath, 200, platformEnvelope(accountB, 2, 'recovered platform B'), true);
      mismatch.release();
      await recovery.entered();
      assert.equal(await test('result').getByText('version mismatch', { exact: true }).count(), 0);
      recovery.release();
      await display('recovered platform B');
      assert.equal(await test('result').getAttribute('data-session-identity'), 'platform:' + principalId);
      assert.equal(readCount(platformPath), 2);
      assert.deepEqual(requests.filter(row => row.suffix === platform + '/context?accountId=' + accountB).map(row => row.version), [1, 2]);
      old.release();
      await watch(d, offset, true);
      await settledDisplay('recovered platform B');
      assert.equal(readCount(platformPath), 2);
    });
    await check('leave-page-aborts-real-request', async () => {
      // Return to a cached mainline scope without fetching it again.
      await commit(pagePath(accountB));
      await display('manual same B');
      const offset = await browserReadCount();
      await allowLate('');
      const leaving = plan(b, 200, performanceFixture(accountB, 'left page B'), true);
      await test('load').click();
      await leaving.entered();
      comparisonOpened = true;
      await commit(comparisonPage);
      await page.getByTestId('actual-performance-page').waitFor({ state: 'detached' });
      await watch(b, offset);
      const failed = await within(async () => {
        for (;;) {
          const row = failedRequests.find(item => item.phase === phase && item.url === app + b);
          if (row) return row;
          await new Promise(resolve => setTimeout(resolve, 25));
          signal.throwIfAborted();
        }
      }, 5000, 'browser request cancellation', signal);
      assert.match(failed.error, /ABORTED/);
      leaving.cancel();
    });
    await check('saved-comparison-missing-and-zero', async () => {
      await page.getByRole('button', { name: '打开旧账户视图' }).click();
      await page.getByTestId('sb-legacy-view').waitFor();
      const history = page.getByRole('row').filter({ hasText: runId.slice(0, 12) });
      await history.getByRole('button', { name: '页面内查看' }).click();
      const result = page.getByTestId('portfolio-suggestion-result');
      await result.getByText('运行 ' + runId, { exact: true }).waitFor();
      for (const [title, value] of [['当前持仓研究年化', '未提供'], ['当前持仓研究最大回撤', '0.00%'],
        ['目标策略研究年化', '0.00%'], ['目标策略研究最大回撤', '未提供']]) {
        const statistic = result.locator('.ant-statistic').filter({ has: page.getByText(title, { exact: true }) });
        assert.equal((await statistic.locator('.ant-statistic-content').innerText()).replace(/\s/g, ''), value, title);
      }
      assert.equal(await result.getByTestId('portfolio-concrete-trade-advice').count(), 0);
      assert.equal(readCount(comparisonRuns + '/' + runId + '?userId=default'), 1);
      assert.deepEqual(requests.filter(row => row.kind === 'document').map(row => row.sha256), [binding.indexSha256]);
      assert(entryAssets.every(suffix => requests.some(row => row.kind === 'asset' && row.suffix === suffix)));
      assert.equal(plans.size, 0);
      assert.deepEqual(requests.filter(row => row.method === 'POST').map(row => row.suffix), [session]);
      assert.equal(requests.filter(row => row.kind === 'refused').length, 0);
      assert.deepEqual(pageErrors, []);
    });
  } catch (error) {
    life.fail(phase, error);
    console.error(error.stack);
  } finally {
    await life.finish();
    clearInterval(monitor);
    for (const name of ['SIGINT', 'SIGTERM']) process.removeListener(name, stop);
    const finalResources = resources();
    const success = !life.primary && checks.length === 5 && life.cleanup.length === 2
      && life.cleanup.every(row => row.status === 'passed') && !hitResourceLimit(finalResources);
    fs.writeFileSync('/work/results/actual-performance-retained-ui.json', JSON.stringify({
      status: success ? 'passed' : 'failed', fixture: 'synthetic responses via browser request interception',
      binding, entryAssets, interfaces, checks, requests, failedRequests, pageErrors, resources: finalResources,
      cleanup: life.cleanup, failure: life.primary?.message ?? null, diagnostic: life.diagnostic,
      realBackend: false, realAccount: false, productionUsed: false, humanAcceptance: false,
    }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
    if (!success) process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await run();
