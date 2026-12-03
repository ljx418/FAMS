import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { setTimeout as delay } from 'node:timers/promises';
import { servedLifecycle, within } from './mainline-served-lifecycle.mjs';

const app = 'http://127.0.0.1:4173';
const api = 'http://localhost:4000';
const entry = '/strategy-run/portfolio';
const output = '/work/results';
const prefix = '/api/v1/portfolio-backtest/alipay-comparison';
const submit = prefix + '/run';
const runs = prefix + '/runs';
const detailPath = id => runs + '/' + id + '?userId=default';
const operationPath = id => '/api/v1/operations/' + id;
const fixture = 'synthetic API with hash-bound retained React App';
const planSource = 'synthetic-saved-plan-origin';
const planHash = 'a'.repeat(64);
const historicalThrough = '2000-01-05';
const requiredDate = '2000-01-07';
const headline = '合成历史比较 · 截止日边界';
const [partialId, legacyId, completedId, failedId, cancelledId, missingId, supersedingId, backgroundId, exitId] =
  ['001', '002', '003', '004', '005', '006', '007', '008', '009'].map(n => 'synth-' + n + '-comparison');
const detailError = '未能读取组合结果，请从历史运行重新打开。';
const readiness = {
  status: 'blocked', currentAdviceReady: false, code: 'alipay_history_preheat_incomplete',
  historicalThrough, preheatObservedAt: '2000-01-07T07:10:00.000Z',
  blockers: [{ assetId: 'synthetic-asset', symbol: 'SYNTH-079', name: '合成标的', reason: 'stale',
    freshnessStatus: 'stale', requiredSessionDate: requiredDate, observedSessionDate: historicalThrough }],
};
const study = title => ({
  accountId: 'alipay', userId: 'default', period: { startDate: '2000-01-03', endDate: historicalThrough },
  conclusion: { headline: title },
  strategies: [
    { strategyId: 'current_alipay_buy_hold', group: 'baseline', metrics: { annualizedReturnPercent: 1.25, maxDrawdownPercent: -2.5 } },
    { strategyId: 'synthetic-target', group: 'target', metrics: { annualizedReturnPercent: 3.5, maxDrawdownPercent: -4.5 },
      components: [{ name: '合成历史结构', symbol: 'SYNTH-HISTORY', targetWeightPercent: 100 }] },
  ],
});
const tradeAdvice = {
  implementationTarget: { stageId: 'synthetic-stage', stageName: '合成旧 v3 阶段' },
  tradeAdvice: [{ id: 'synthetic-old-advice-row', action: 'buy', name: '合成旧建议标的',
    symbol: 'SYNTH-OLD', estimatedAmount: null, quantity: null, condition: '仅合成历史展示' }],
  explanation: [],
};
const detailEnvelope = { schemaVersion: 'portfolio.alipay_comparison.saved_run_detail.v1',
  amountDisclosure: 'withheld_saved_research_artifact', precisionRedacted: true, notTradingAdvice: true };
const oldResult = { ...detailEnvelope, operationId: legacyId, status: 'completed', summary: { period: study('').period },
  study: study('合成旧 v3 建议'), currentAdviceReadiness: null, tradeAdvice };
const partialResult = {
  ...detailEnvelope, operationId: partialId, status: 'partial', currentAdviceReadiness: readiness, tradeAdvice: null,
  summary: { period: study('').period, currentAdviceReadiness: readiness }, study: study(headline),
};
const knownRuns = new Map([[legacyId, oldResult]]);
const cases = new Map([
  [partialId, { status: 'partial', detail: partialResult, progressMessage: '合成历史已保存，当前建议受阻' }],
  [completedId, { status: 'completed', detail: { ...oldResult, operationId: completedId, study: study('合成完成对照') } }],
  [failedId, { status: 'failed', errorSummary: '合成任务失败原因' }],
  [cancelledId, { status: 'cancelled', errorSummary: '合成任务取消原因' }],
  [missingId, { status: 'completed', missing: true }],
  ...[[supersedingId, '新运行覆盖旧查看'], [backgroundId, '保留较新的历史查看'], [exitId, '离页后不回写']]
    .map(([id, title]) => [id, { status: 'completed', detail: { ...oldResult, operationId: id, study: study(title) } }]),
]);
const unread = '/api/v1/alerts/unread?userId=default&limit=30';
const corsReads = new Map([['/health', { status: 'ok', database: 'ok' }], [unread, []]]);
const reads = new Map([
  ['/api/v1/platform-workflow/v2/capabilities', [401, { code: 'AUTH_REQUIRED', message: '合成未连接账户工作区' }]],
  ['/api/v1/investment-workflow/asset-strategies', [200, { strategies: [] }]],
  ['/api/v1/investment-workflow/asset-strategy-config/defensive_permanent_portfolio/versions?userId=default', [200, { versions: [] }]],
  ['/api/v1/investment-workflow/strategy-performance?userId=default', [200, { entries: [] }]],
  ['/api/v1/investment-policy/current?userId=default', [200, {}]],
  [prefix + '/active-plan?userId=default', [200, { plan: { version: 37, status: 'active', planHash, sourceOperationId: planSource } }]],
  ['/api/v1/portfolio-execution/batches?userId=default&planHash=' + planHash + '&limit=50', [200, []]],
]);
const mime = new Map([['.html', 'text/html; charset=utf-8'], ['.js', 'text/javascript; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'], ['.png', 'image/png'], ['.svg', 'image/svg+xml']]);
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');
const life = servedLifecycle({ journeyMs: 90_000, closeMs: 5000 });
const { signal } = life;
const controls = [], requests = [], errors = [], screenshots = [], cleanup = [];
const assets = new Map();
const observedAssets = new Map();
const servers = [];
const detailHolds = new Map();
let historyRefreshHold;
const submissions = () => requests.filter(row => row.kind === 'submit');
const historyRow = (page, id) => page.getByRole('row').filter({ hasText: id.slice(0, 12) });
const resultArea = page => page.getByTestId('portfolio-suggestion-result');
const runner = page => page.getByTestId('portfolio-suggestion-run');
let identity, context, phase = 'preflight', armed, operation, expectedDenial, interruption;

function bindArtifacts() {
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
  assert.equal(process.cwd(), '/repo/backend');
  assert.equal(process.argv.length, 2);
  const source = JSON.parse(fs.readFileSync('/work/source-identity.json'));
  identity = source.retainedFrontend;
  assert.equal(source.sourceBinding, 'retained_comparison_frontend_without_financial_inputs');
  assert.equal(source.mode, 'preheat-ui');
  assert.equal(source.financialInputMapping, false);
  assert.deepEqual(source.realInputs, []);
  const selectionPath = 'docs/audits/platform-mainline-integration-2026-11-23/TARGETED_UI_CHECKS.json';
  const selection = fs.readFileSync('/repo/' + selectionPath);
  assert.equal(sha256(selection), identity.selectionSha256);
  const selected = JSON.parse(selection).comparisonRetainedUi;
  assert.equal(selected.jobId, source.jobId);
  assert.equal(identity.checks, selected.checks);
  assert.equal(identity.retainedJobId, selected.retainedJobId);
  assert(/^fams-mainline-integration-[0-9]{3}$/.test(identity.retainedJobId));
  assert(['complete', 'terminal-refusals', 'screenshots-and-failed'].includes(identity.checks));
  assert.equal(identity.manifestPath, 'frontend/native-candidate-manifest.json');
  for (const field of ['manifestSha256', 'indexSha256', 'appProjectionSha256', 'strategyWorkspaceSha256']) {
    assert.match(identity[field], /^[a-f0-9]{64}$/);
    assert.equal(identity[field], selected[field]);
  }
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
    .filter(line => line.includes(':')).map(line => line.split(':')[0].trim());
  assert.deepEqual(interfaces, ['lo']);
  for (const forbidden of ['/mnt/c', '/repo/docs/g1-input', '/repo/backend/src', '/repo/backend/data', '/repo/frontend/src',
    '/repo/frontend/platform-readonly', '/repo/frontend/.env', '/repo/.git', '/work/forbidden-unused.db']) {
    assert.equal(fs.existsSync(forbidden), false, forbidden);
  }
  const manifestBytes = fs.readFileSync('/repo/' + identity.manifestPath);
  assert.equal(sha256(manifestBytes), identity.manifestSha256);
  const manifest = JSON.parse(manifestBytes);
  const distPrefix = 'frontend/dist/';
  for (const row of manifest.files.filter(row => row.path.startsWith(distPrefix))) {
    assert(/^frontend\/dist\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/.test(row.path));
    const file = '/repo/' + row.path;
    assert(fs.realpathSync(file) === file && fs.lstatSync(file).isFile(), row.path);
    const bytes = fs.readFileSync(file);
    assert.equal(bytes.length, row.bytes, row.path);
    assert.equal(sha256(bytes), row.sha256, row.path);
    assets.set('/' + row.path.slice(distPrefix.length), { ...row, content: bytes });
  }
  assert.equal(assets.size, 64);
  const index = assets.get('/index.html');
  assert.equal(index.sha256, identity.indexSha256);
  assert.equal(manifest.build.apiBase, api);
  assert.equal(manifest.build.previewOrigin, app);
  assert.deepEqual(manifest.packageBaseline.app, { files: 171, sha256: identity.appProjectionSha256 });
  assert.equal(manifest.packageBaseline.currentFunctionalDelta.files.find(row => row.path === 'frontend/src/pages/StrategyWorkspace.tsx')?.sha256,
    identity.strategyWorkspaceSha256);
  const indexPaths = [...index.content.toString().matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map(match => match[1]);
  assert(indexPaths.length > 0 && indexPaths.every(url => assets.has(url)));
  return { interfaces, indexPaths, distBytes: [...assets.values()].reduce((sum, asset) => sum + asset.bytes, 0),
    pidsMax: fs.readFileSync('/limits/pids.max', 'utf8').trim(), financialInputMapping: false };
}
function json(res, status, data, headers = {}) {
  res.writeHead(status, { ...headers, 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(data));
}
function send(row, res, kind, status, data, headers) {
  Object.assign(row, { kind, status });
  return json(res, status, data, headers);
}
function reject(row, res, status = 404) {
  return send(row, res, expectedDenial === row.suffix && phase === 'A9-boundary' ? 'expected-refusal' : 'refused',
    status, { code: 'SYNTHETIC_SCOPE_REFUSED', message: '合成边界拒绝' });
}
function responseBarrier(label) {
  let entered, release;
  const reached = new Promise(resolve => { entered = resolve; });
  const pending = new Promise(resolve => { release = resolve; });
  const ready = within(() => reached, 5000, 'request barrier ' + label, signal);
  void ready.catch(() => {});
  return {
    reached: ready, release,
    wait: async () => {
      entered();
      await within(() => pending, 10_000, 'release response ' + label, signal);
    },
  };
}
function holdDetail(id) {
  assert(!detailHolds.has(id));
  const barrier = responseBarrier(id);
  detailHolds.set(id, barrier);
  return barrier;
}
async function replyDetail(row, res, id, status, data) {
  Object.assign(row, { operationId: id, kind: status === 404 ? 'missing-detail' : 'detail' });
  const hold = detailHolds.get(id);
  if (hold) {
    detailHolds.delete(id);
    await hold.wait();
  }
  if (res.destroyed) {
    row.clientDisconnected = true;
    return;
  }
  return send(row, res, row.kind, status, data);
}
async function dispatch(req, res, origin) {
  const { method, url: suffix } = req;
  const row = { phase, origin, method, suffix };
  requests.push(row);
  if (req.headers.host !== new URL(origin).host || !suffix?.startsWith('/') || suffix.startsWith('//')) return reject(row, res, 403);
  if (origin === api) {
    if (req.headers.origin !== app || !corsReads.has(suffix) || method !== 'GET') return reject(row, res);
    return send(row, res, 'shell-read', 200, corsReads.get(suffix), { 'access-control-allow-origin': app, vary: 'Origin' });
  }
  const document = suffix === entry || suffix === entry + '?accountId=foreign&runId=unknown';
  const asset = assets.get(document ? '/index.html' : suffix);
  if (method === 'GET' && asset) {
    Object.assign(row, { kind: document ? 'document' : 'asset', status: 200, sha256: asset.sha256 });
    res.writeHead(200, { 'content-type': mime.get(path.extname(asset.path)) ?? 'application/octet-stream',
      'content-length': asset.bytes, 'cache-control': 'no-store' });
    return res.end(asset.content);
  }
  if (method === 'GET' && suffix === '/vite.svg') {
    return send(row, res, 'unpackaged-index-icon', 404, { code: 'NOT_IN_RETAINED_MANIFEST' });
  }
  if (req.headers.origin && req.headers.origin !== app) return reject(row, res, 403);
  if (method === 'GET' && reads.has(suffix)) {
    const [status, data] = reads.get(suffix);
    return send(row, res, 'fixture-read', status, data);
  }
  if (method === 'GET' && suffix === runs + '?userId=default&limit=10') {
    const hold = historyRefreshHold;
    historyRefreshHold = undefined;
    if (hold) await hold.wait();
    return send(row, res, 'history', 200, { runs: [...knownRuns.values()].reverse().map(({ operationId, status, summary }) => ({
      operationId, status, summary, marketDataAsOf: historicalThrough,
    })) });
  }
  if (method === 'POST' && suffix === submit) {
    let body = '';
    for await (const chunk of req) {
      body += chunk;
      if (body.length > 2048) return reject(row, res, 413);
    }
    let data;
    try { data = JSON.parse(body); } catch { return reject(row, res, 400); }
    if (!armed || req.headers.origin !== app || Object.keys(data ?? {}).sort().join(',') !== 'idempotencyKey,userId'
      || data.userId !== 'default' || !/^portfolio-strategy-ui:[0-9a-f-]{36}$/.test(data.idempotencyKey)
      || submissions().some(request => request.key === data.idempotencyKey)) return reject(row, res, 403);
    let release;
    const queued = new Promise(resolve => { release = resolve; });
    operation = { id: armed, polls: 0, release };
    armed = null;
    const id = operation.id;
    Object.assign(row, { kind: 'submit', operationId: id, key: data.idempotencyKey });
    await within(() => queued, 6000, 'synthetic submission held for pending UI check', signal);
    const terminal = cases.get(id);
    const currentAdviceReadiness = terminal.detail?.currentAdviceReadiness ?? null;
    return send(row, res, 'submit', 200, {
      schemaVersion: 'portfolio.alipay_comparison.run_submission.v1', operationId: id, status: terminal.status,
      summary: terminal.detail?.summary ?? null, currentAdviceReadiness, reused: false,
      reportUrl: runs + '/' + id + '/report?userId=default',
      allowedActions: currentAdviceReadiness ? ['RESEARCH', 'OBSERVE', 'COMPARE'] : ['RESEARCH', 'OBSERVE', 'COMPARE', 'PLAN_DRAFT'],
      prohibitedActions: ['ORDER_CREATE', 'AUTO_TRADE'],
    });
  }
  if (method === 'GET' && operation?.released && suffix === operationPath(operation.id)) {
    const { id } = operation;
    const terminal = cases.get(id);
    operation.polls++;
    row.operationId = id;
    if (terminal.detail) knownRuns.set(id, terminal.detail);
    return send(row, res, 'operation', 200, { id, userId: 'default', status: terminal.status, progressPct: 100,
      progressMessage: terminal.progressMessage, errorSummary: terminal.errorSummary });
  }
  if (method === 'GET') {
    for (const [id, result] of knownRuns) {
      if (suffix === detailPath(id)) {
        return replyDetail(row, res, id, 200, result);
      }
    }
    if (operation?.id === missingId && operation.released && suffix === detailPath(missingId)) {
      return replyDetail(row, res, missingId, 404, { error: 'alipay_portfolio_comparison_run_not_found', retryable: false });
    }
  }
  return reject(row, res);
}
async function startFixture(origin) {
  const { port } = new URL(origin);
  const server = createServer((req, res) => {
    void dispatch(req, res, origin).catch(error => {
      errors.push({ phase, source: 'fixture', message: error.message });
      if (!res.headersSent) json(res, 500, { code: 'SYNTHETIC_FIXTURE_ERROR' });
      else res.destroy(error);
    });
  });
  await new Promise((resolve, rejectStart) => {
    server.once('error', rejectStart);
    server.listen(Number(port), '127.0.0.1', resolve);
  });
  servers.push({ origin, server });
}

async function check(id, action, essential = false) {
  phase = id;
  console.log('START ' + id);
  try {
    const evidence = await life.run(id, async () => {
      try { return { evidence: await action() }; }
      catch (error) {
        if (essential) throw error;
        return { error };
      }
    });
    if (evidence.error) throw evidence.error;
    controls.push({ id, status: 'passed', evidence: evidence.evidence });
    console.log('PASS ' + id);
  } catch (error) {
    const status = error.name === 'TimeoutError' ? 'timeout' : 'failed';
    controls.push({ id, status, error: error.message });
    console.error(id, error.stack);
    if (essential || signal.aborted) throw error;
  }
}
async function waitText(locator, text) {
  await locator.getByText(text, { exact: typeof text === 'string' }).first().waitFor();
}
async function noRunSpinner(page, terminalText) {
  const terminal = page.getByTestId('portfolio-suggestion-terminal');
  await waitText(page.getByTestId('portfolio-suggestion-progress'), terminalText);
  assert.equal(await terminal.textContent(), terminalText);
  assert.equal(await page.getByTestId('portfolio-suggestion-progress').getByRole('progressbar').count(), 0);
  try {
    await page.waitForFunction(() => {
      const button = document.querySelector('[data-testid="portfolio-suggestion-run"]');
      const icon = button?.querySelector('.ant-btn-loading-icon');
      const style = icon && getComputedStyle(icon);
      const box = icon?.getBoundingClientRect();
      const visibleLoading = icon && style.display !== 'none' && style.visibility !== 'hidden' &&
        Number(style.opacity) > 0 && box.width > 0 && box.height > 0;
      return button && !button.disabled && !button.classList.contains('ant-btn-loading') &&
        !visibleLoading;
    }, null, { timeout: 5000, polling: 100 });
  } catch (error) {
    console.error('terminal button diagnostic', await runner(page).evaluate(button => ({
      disabled: button.disabled, classes: button.className, loadingIcon: Boolean(button.querySelector('.ant-btn-loading-icon')),
    })));
    throw error;
  }
}
async function openHistory(page, id) {
  const before = requests.length;
  const button = historyRow(page, id).getByRole('button', { name: '页面内查看' });
  await button.scrollIntoViewIfNeeded();
  const response = page.waitForResponse(item => item.url() === app + detailPath(id));
  await button.click();
  const received = await response;
  assert.equal(received.status(), 200);
  assert.equal((await received.json()).operationId, id);
  await received.finished();
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
  await waitText(resultArea(page), knownRuns.get(id).study.conclusion.headline);
  await assertResultSource(page, '正在查看历史运行', id);
  assert.deepEqual(requests.slice(before).filter(row => row.kind === 'detail').map(row => row.operationId), [id]);
}
async function assertResultSource(page, label, id) {
  const area = resultArea(page);
  await waitText(area, label);
  await waitText(area, '运行 ' + id);
}
async function openLimit(page) {
  const note = page.getByTestId('portfolio-history-only-note');
  const details = note.locator('details');
  const summary = details.locator('summary');
  if (await details.getAttribute('open') === null) await summary.click();
  await waitText(note, /SYNTH-079.*合成标的.*缺少应有日期的数据.*应有 2000-01-07.*观察 2000-01-05/);
  return summary;
}
async function assertPartial(page, viewingHistory = false) {
  const area = resultArea(page);
  await waitText(area, headline);
  await assertResultSource(page, viewingHistory ? '正在查看历史运行' : '本次历史比较', partialId);
  await waitText(area, '数据截至 ' + historicalThrough);
  await waitText(area, '历史比较已保存，当前结果不含可用的当前建议');
  await waitText(area, /实际历史截止 2000-01-05.*本次未新增配置计划或决策快照/);
  await waitText(area, '当前持仓研究年化');
  await waitText(area, '合成历史结构 100.0%');
  assert.equal(await area.getByTestId('portfolio-decision-summary').count(), 0);
  assert.equal(await area.getByTestId('portfolio-concrete-trade-advice').count(), 0);
  assert.doesNotMatch(await area.innerText(), /¥|可进入人工交易复核|本次组合建议/);
  assert.equal(await area.getByRole('button', { name: /创建计划/ }).count(), 0);
  const saved = page.locator('.ant-card').filter({ hasText: '当前活动交易计划' })
    .filter({ has: page.getByText(planSource, { exact: true }) });
  await waitText(saved, viewingHistory ? '以下为当前保存的计划，与正在查看的历史运行分开核对。'
    : '以下为此前保存的计划，本次历史比较未更新该计划。');
  assert.equal(await area.getByText(planSource, { exact: true }).count(), 0);
  return openLimit(page);
}
async function startOperation(page, id) {
  const before = requests.length;
  armed = id;
  await runner(page).click();
  await page.getByTestId('portfolio-suggestion-indeterminate').waitFor();
  assert.equal(await resultArea(page).count(), 0, 'the prior result remained after starting a new run');
  for (let attempt = 0; attempt < 250 && operation?.id !== id; attempt++) {
    await delay(20, undefined, { signal });
  }
  assert.equal(operation?.id, id);
  assert.equal(operation.polls, 0);
  assert.deepEqual(requests.slice(before).filter(row => row.method === 'POST').map(row => [row.kind, row.operationId]), [['submit', id]]);
  assert.equal(requests.slice(before).some(row => row.suffix === detailPath(id)), false);
  operation.released = true;
  operation.release();
  return before;
}
function recordScenario(before, id, detailKind) {
  const flow = requests.slice(before);
  const polls = flow.filter(row => row.kind === 'operation');
  assert.deepEqual(polls.map(row => row.operationId), [id]);
  assert.deepEqual(flow.filter(row => row.suffix === detailPath(id)).map(row => row.kind), detailKind ? [detailKind] : []);
  assert.deepEqual(flow.filter(row => row.method === 'POST').map(row => row.operationId), [id]);
  return { operationId: id, polls: polls.length, detailKind: detailKind ?? null };
}
async function captureWidths(page, stage) {
  for (const width of [390, 768, 1440]) {
    await check('A5-width-' + width, async () => {
      await page.setViewportSize({ width, height: 1000 });
      const area = resultArea(page);
      const summary = await assertPartial(page);
      await summary.focus();
      await summary.press('Enter');
      assert.equal(await summary.locator('..').getAttribute('open'), null);
      await summary.press('Enter');
      await waitText(area, /SYNTH-079.*观察 2000-01-05/);
      await page.locator('.ant-message-notice-content').first().waitFor({ state: 'hidden', timeout: 5000 });
      const workflow = page.getByTestId('global-workflow-map').locator('.ant-collapse-header').first();
      if (await workflow.getAttribute('aria-expanded') === 'true') await workflow.click();
      await page.getByRole('region', { name: '工作流程有向流程图' }).waitFor({ state: 'hidden' });
      assert.equal(await workflow.getAttribute('aria-expanded'), 'false');
      const note = page.getByTestId('portfolio-history-only-note');
      await area.evaluate(el => {
        el.scrollIntoView({ block: 'start', behavior: 'instant' });
        const dock = document.querySelector('[data-testid="global-workflow-map"]');
        const clearance = Math.max(56, dock?.getBoundingClientRect().bottom ?? 0) + 16;
        let parent = el.parentElement;
        while (parent && !(parent.scrollHeight > parent.clientHeight && /auto|scroll/.test(getComputedStyle(parent).overflowY))) parent = parent.parentElement;
        const delta = el.getBoundingClientRect().top - clearance;
        if (parent) parent.scrollBy({ top: delta, behavior: 'instant' });
        else window.scrollBy({ top: delta, behavior: 'instant' });
      });
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
      const targets = [
        area.getByText(headline, { exact: true }),
        note.getByText(/实际历史截止 2000-01-05/),
        note.getByText(/SYNTH-079.*观察 2000-01-05/),
      ];
      for (const target of targets) {
        const exposed = await target.evaluate(el => {
          const box = el.getBoundingClientRect();
          const hit = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
          return hit !== null && el.contains(hit);
        });
        assert(exposed, 'sticky UI obscures screenshot evidence: ' + await target.textContent());
      }
      const geometry = await area.evaluate(el => {
        const box = el.getBoundingClientRect();
        return { viewport: window.innerWidth, documentWidth: document.documentElement.scrollWidth,
          left: Math.round(box.left), right: Math.round(box.right), resultWidth: Math.round(box.width),
          resultScrollWidth: el.scrollWidth };
      });
      const screenshot = 'synthetic-' + identity.retainedJobId + '-comparison-' + width + '.png';
      await page.screenshot({ path: output + '/' + screenshot, animations: 'disabled', timeout: 5000 });
      screenshots.push({ file: screenshot, width, stage, fixture, geometry, sha256: sha256(fs.readFileSync(output + '/' + screenshot)) });
      await runner(page).click({ trial: true });
      await historyRow(page, partialId).getByRole('button', { name: '页面内查看' }).click({ trial: true });
      assert(geometry.left >= 0 && geometry.right <= width && geometry.resultScrollWidth <= geometry.resultWidth,
        'new result area overflows viewport: ' + JSON.stringify(geometry));
      return { geometry, runAndHistoryButtonsReachable: true, restrictionKeyboardReachable: true, workflowCollapsedUsingActualControl: true };
    });
  }
}
async function journey() {
  await check('A1-artifact-and-isolation', bindArtifacts, true);
  // Reuse the proven partial fixture as a saved record, with no new partial submission.
  if (identity.checks === 'terminal-refusals') knownRuns.set(partialId, partialResult);
  await check('A2-real-entry-to-legacy-view', async () => {
    await startFixture(app);
    await startFixture(api);
    const { chromium } = await import('/repo/dependencies/playwright-core/index.mjs');
    const browser = await life.acquire('browser', () => chromium.launch({
      executablePath: '/repo/dependencies/browser/headless_shell', headless: true, timeout: 15_000,
      args: ['--no-proxy-server', '--no-zygote', '--in-process-gpu', '--num-raster-threads=1',
        '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'] }));
    context = await life.acquire('context', () => browser.newContext({
      viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', acceptDownloads: false,
    }));
    await context.route('**/*', async route => {
      const request = route.request();
      const url = new URL(request.url());
      if ([app, api].includes(url.origin) && !url.username && !url.password) return route.continue();
      requests.push({ phase, kind: 'refused', origin: url.origin, method: request.method(), suffix: url.pathname });
      await route.abort('blockedbyclient');
    });
    await context.routeWebSocket('**/*', async socket => {
      errors.push({ phase, source: 'unexpected WebSocket', message: socket.url() });
      await socket.close();
    });
    const page = await context.newPage();
    page.setDefaultTimeout(5000);
    context.on('page', popup => {
      errors.push({ phase, source: 'unexpected page', message: popup.url() });
      void popup.close().catch(error => errors.push({ phase, source: 'popup close', message: error.message }));
    });
    page.on('pageerror', error => errors.push({ phase, source: 'pageerror', message: error.message }));
    page.on('response', response => {
      const url = new URL(response.url());
      if (url.origin === app && assets.has(url.pathname)) observedAssets.set(url.pathname, response.status());
    });
    await page.addInitScript(() => {
      window.syntheticComparisonToasts = [];
      const seen = new WeakSet();
      new MutationObserver(() => {
        for (const item of document.querySelectorAll('.ant-message-notice-content')) {
          if (seen.has(item)) continue;
          const text = item.innerText;
          if (text) {
            seen.add(item);
            window.syntheticComparisonToasts.push(text);
          }
        }
      }).observe(document, { subtree: true, childList: true, characterData: true });
    });
    const response = await page.goto(app + entry, { waitUntil: 'domcontentloaded', timeout: 8000 });
    assert.equal(response.status(), 200);
    assert.equal(sha256(await response.body()), identity.indexSha256);
    assert.equal(await page.getByTestId('portfolio-suggestion-run').count(), 0);
    await page.getByRole('button', { name: '打开旧账户视图' }).click();
    await page.getByTestId('sb-legacy-view').waitFor();
    await runner(page).waitFor();
    await page.getByText(planSource, { exact: true }).waitFor();
    await historyRow(page, legacyId).waitFor();
    assert.equal(requests.filter(row => row.method === 'POST').length, 0);
    assert.equal(requests.filter(row => row.kind === 'refused').length, 0, JSON.stringify(requests.filter(row => row.kind === 'refused')));
    assert.deepEqual(errors, []);
    const resultChunks = [...assets].filter(([url, asset]) => url.endsWith('.js') && asset.content.includes('portfolio-history-only-note'));
    assert.equal(resultChunks.length, 1, 'expected one actual retained result implementation chunk');
    assert.equal(observedAssets.get(resultChunks[0][0]), 200, 'retained result implementation chunk was not loaded');
    assert([...observedAssets.values()].every(status => status === 200));
    return { requestedEntry: entry, assetResponses: Object.fromEntries(observedAssets), postsBeforeClick: 0 };
  }, true);
  const page = context.pages()[0];
  if (identity.checks === 'terminal-refusals') {
    await check('reopen-saved-partial-for-terminal-refusals', async () => {
      await openHistory(page, partialId);
      await assertPartial(page, true);
      assert.equal(submissions().length, 0);
      return { operationId: partialId, posts: 0 };
    }, true);
    await terminalCases(page, [failedId, cancelledId, missingId]);
    return;
  }
  await check('A3-partial-click-and-terminal', async () => {
    await openHistory(page, legacyId);
    assert.equal(requests.filter(row => row.method === 'POST').length, 0);
    const begin = await startOperation(page, partialId);
    await noRunSpinner(page, '历史已保存／建议未执行');
    await assertPartial(page);
    return recordScenario(begin, partialId, 'detail');
  }, true);
  await captureWidths(page, 'newly run partial');
  await page.setViewportSize({ width: 1440, height: 1000 });
  if (identity.checks === 'screenshots-and-failed') {
    await terminalCases(page, [failedId]);
    return;
  }
  await check('A4-history-partial-and-v3', async () => {
    await openHistory(page, legacyId);
    const area = resultArea(page);
    await assertResultSource(page, '正在查看历史运行', legacyId);
    await waitText(area, '归档建议摘要');
    assert.doesNotMatch(await area.innerText(), /本次组合建议|本次该怎么做/);
    await waitText(area, '合成旧建议标的');
    await waitText(area, '到账日重算');
    assert.equal(await area.getByTestId('portfolio-history-only-note').count(), 0);
    assert.doesNotMatch(await area.innerText(), /实际历史截止|查看行情限制|SYNTH-079/);
    await openHistory(page, partialId);
    await assertPartial(page, true);
    assert.equal(submissions().length, 1);
    return { reopened: [legacyId, partialId], posts: 1 };
  });
  await terminalCases(page, [completedId, failedId, cancelledId, missingId]);
  await ownershipCases(page);
  await check('A9-boundary', async () => {
    for (const suffix of [detailPath(partialId).replace('default', 'foreign'), detailPath('synth-unknown-comparison'),
      operationPath('synth-unknown-comparison'), prefix + '/active-plan?userId=foreign']) {
      expectedDenial = suffix;
      const status = await page.evaluate(async url => (await fetch(url)).status, suffix);
      assert.equal(status, 404);
    }
    expectedDenial = null;
    const before = requests.length;
    await page.goto(app + entry + '?accountId=foreign&runId=unknown', { waitUntil: 'domcontentloaded', timeout: 8000 });
    await page.getByTestId('legacy-strategy-scope-unavailable').waitFor();
    assert.equal(await runner(page).count(), 0);
    assert.equal(await resultArea(page).count(), 0);
    assert.equal(requests.slice(before).filter(row => row.kind === 'fixture-read' || row.kind === 'history').length, 0);
    const writes = requests.filter(row => !['GET', 'OPTIONS'].includes(row.method));
    assert.deepEqual(writes.map(row => [row.method, row.suffix, row.kind, row.operationId]),
      [partialId, completedId, failedId, cancelledId, missingId, supersedingId, backgroundId, exitId].map(id => ['POST', submit, 'submit', id]));
    assert.equal(requests.filter(row => row.kind === 'expected-refusal').length, 4);
    assert.equal(requests.filter(row => row.kind === 'refused').length, 0);
    assert.deepEqual(errors, []);
    return { scopeProbes: 4, allowedComparisonSubmissions: writes.length, otherWrites: 0 };
  });
}

const historyButton = (page, id) => historyRow(page, id).getByRole('button', { name: '页面内查看' });
const failedRead = (page, id) => page.waitForEvent('requestfailed', request => request.url() === app + detailPath(id));
const toastCount = page => page.evaluate(() => window.syntheticComparisonToasts.length);
const newToasts = (page, start) => page.evaluate(start => window.syntheticComparisonToasts.slice(start), start);

async function ownershipCases(page) {
  await check('ownership-history-A-then-B', async () => {
    const start = await toastCount(page);
    const hold = holdDetail(legacyId);
    await historyButton(page, legacyId).click();
    await hold.reached;
    const aborted = failedRead(page, legacyId);
    try {
      await openHistory(page, partialId);
      assert.match((await aborted).failure().errorText, /ERR_ABORTED/);
      await assertPartial(page, true);
      assert.deepEqual(await newToasts(page, start), []);
      return { superseded: legacyId, shown: partialId, aborted: true };
    } finally { hold.release(); }
  });
  await check('ownership-history-before-new-run', async () => {
    const hold = holdDetail(legacyId);
    await historyButton(page, legacyId).click();
    await hold.reached;
    const aborted = failedRead(page, legacyId);
    try {
      const begin = await startOperation(page, supersedingId);
      assert.match((await aborted).failure().errorText, /ERR_ABORTED/);
      await noRunSpinner(page, '已完成');
      await assertResultSource(page, '本次组合建议', supersedingId);
      return { ...recordScenario(begin, supersedingId, 'detail'), superseded: legacyId };
    } finally { hold.release(); }
  });
  await check('ownership-new-run-then-history', async () => {
    const hold = holdDetail(backgroundId);
    try {
      const begin = await startOperation(page, backgroundId);
      await hold.reached;
      const progress = page.getByTestId('portfolio-suggestion-progress');
      await waitText(progress, '计算已结束，正在读取本次结果…');
      assert.equal(await progress.getByTestId('portfolio-suggestion-terminal').count(), 0);
      await openHistory(page, legacyId);
      const refresh = responseBarrier('terminal history refresh');
      historyRefreshHold = refresh;
      try {
        hold.release();
        await refresh.reached;
        await noRunSpinner(page, '已完成');
        await waitText(progress, '任务 ' + backgroundId);
        await assertResultSource(page, '正在查看历史运行', legacyId);
        await waitText(resultArea(page), oldResult.study.conclusion.headline);
        assert.doesNotMatch(await resultArea(page).innerText(), /本次组合建议|本次该怎么做/);
        assert.equal(await page.getByText('以下为此前保存的计划，本次运行结果尚未读取完成。', { exact: true }).count(), 0);
        return { ...recordScenario(begin, backgroundId, 'detail'), shownHistory: legacyId, refreshStillPending: true };
      } finally { refresh.release(); }
    } finally { hold.release(); }
  });
  await check('ownership-leave-legacy-scope', async () => {
    const runHold = holdDetail(exitId);
    try {
      await startOperation(page, exitId);
      await runHold.reached;
      const historyHold = holdDetail(legacyId);
      try {
        await historyButton(page, legacyId).click();
        await historyHold.reached;
        const historyAborted = failedRead(page, legacyId);
        const runAborted = failedRead(page, exitId);
        const before = await toastCount(page);
        await page.getByRole('button', { name: '返回账户工作区' }).click();
        for (const request of [await historyAborted, await runAborted]) {
          assert.match(request.failure().errorText, /ERR_ABORTED/);
        }
        await page.getByRole('button', { name: '打开旧账户视图' }).click();
        await runner(page).waitFor();
        assert.equal(await resultArea(page).count(), 0);
        assert.equal(await page.getByTestId('portfolio-history-read-state').count(), 0);
        assert.equal(await page.getByTestId('portfolio-suggestion-progress').count(), 0);
        assert.deepEqual(await newToasts(page, before), []);
        return { bothReadsAborted: true, freshScopeEmpty: true };
      } finally { historyHold.release(); }
    } finally { runHold.release(); }
  });
}

async function terminalCases(page, selectedIds) {
  for (const [id, terminal, expectedText, kind] of [
    [completedId, '已完成', '合成完成对照', 'detail'],
    [failedId, '运行失败', '合成任务失败原因', null],
    [cancelledId, '运行失败', '合成任务取消原因', null],
    [missingId, '运行失败', detailError, 'missing-detail'],
  ].filter(([id]) => selectedIds.includes(id))) {
    await check('A8-' + cases.get(id).status + (id === missingId ? '-missing-detail' : ''), async () => {
      await openHistory(page, partialId);
      const toastStart = await page.evaluate(() => window.syntheticComparisonToasts.length);
      const missingHold = id === missingId ? holdDetail(id) : null;
      const begin = await startOperation(page, id);
      const hasDetail = id === completedId;
      const progress = page.getByTestId('portfolio-suggestion-progress');
      let successBeforeMissingResponse = false;
      if (missingHold) {
        await missingHold.reached;
        await waitText(progress, '计算已结束，正在读取本次结果…');
        successBeforeMissingResponse = await progress.getByText('已完成', { exact: true }).isVisible();
        missingHold.release();
      }
      await noRunSpinner(page, terminal);
      await waitText(hasDetail ? resultArea(page) : progress, expectedText);
      if (!hasDetail) {
        assert.equal(await resultArea(page).count(), 0);
        assert.equal(await page.getByTestId('portfolio-decision-summary').count(), 0);
      }
      await page.getByText(planSource, { exact: true }).waitFor();
      const flow = recordScenario(begin, id, kind);
      const toasts = await page.evaluate(start => window.syntheticComparisonToasts.slice(start), toastStart);
      if (!hasDetail) assert(!successBeforeMissingResponse && !toasts.includes('投资组合建议已生成并留档'),
        JSON.stringify({ failure: 'terminal published success before loadable result', expectedText, toasts,
          successBeforeMissingResponse, ...flow }));
      return { ...flow, toasts };
    });
  }
}

const started = performance.now();
for (const name of ['SIGINT', 'SIGTERM']) process.once(name, () => {
  interruption = name;
  life.fail('signal', Object.assign(new Error(name), { name: 'TimeoutError' }));
});
try {
  await journey();
} catch (error) {
  life.fail(phase, error);
  console.error(error.stack);
} finally {
  await life.finish();
  cleanup.push(...life.cleanup);
  const close = async (name, action) => {
    try {
      await within(action, 5000, name + ' close');
      cleanup.push({ name, status: 'passed' });
    } catch (error) {
      cleanup.push({ name, status: 'failed', error: error.message });
      console.error(name, error.stack);
    }
  };
  for (const { origin, server } of servers) {
    await close('fixture-server ' + origin, () => new Promise((resolve, rejectClose) => {
      server.close(error => error ? rejectClose(error) : resolve());
      server.closeAllConnections();
    }));
  }
  const resources = Object.fromEntries(['pids.current', 'pids.max', 'pids.events', 'memory.peak', 'memory.events']
    .map(name => [name, fs.readFileSync('/limits/' + name, 'utf8').trim()]));
  const timedOut = interruption || life.primary?.name === 'TimeoutError' || controls.some(row => row.status === 'timeout');
  const expectedChecks = { complete: 16, 'terminal-refusals': 6, 'screenshots-and-failed': 7 };
  const success = !timedOut && !life.primary && controls.length === expectedChecks[identity?.checks] &&
    controls.every(row => row.status === 'passed') && screenshots.length === (identity.checks === 'terminal-refusals' ? 0 : 3) &&
    cleanup.length === 4 && cleanup.every(row => row.status === 'passed') &&
    !errors.length && !requests.some(row => row.kind === 'refused');
  const status = success ? 'passed' : timedOut ? 'timeout' : 'failed';
  fs.writeFileSync(output + '/comparison-retained-ui.json', JSON.stringify({
    status, fixture, realAccount: false, realBackend: false, productionUsed: false, humanAcceptance: false,
    rebuilt: false, identity, phase, controls, requests, screenshots, cleanup, errors, resources,
    failure: life.primary?.message ?? null, diagnostic: life.diagnostic, interruption: interruption ?? null,
    elapsedMs: Math.round(performance.now() - started),
  }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
  console.log(fixture + ': ' + status + ' (' + controls.length + ' controls recorded)');
  if (!success) process.exitCode = 1;
}
