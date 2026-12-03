import fs from 'node:fs';
import assert from 'node:assert/strict';
import path from 'node:path';
import { chromium } from '/repo/dependencies/playwright-core/index.mjs';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
const base = 'http://127.0.0.1:4173', out = '/work/results';
const checks = [], requests = [], errors = [];
let lastAction = 'starting';
fs.mkdirSync(out, { recursive: true });
const report = status => fs.writeFileSync(`${out}/mainline-cold-probe.json`, JSON.stringify({
  status, lastAction, checks, requests, errors, fullUiAcceptance: false, normalDeployment: false,
}, null, 2) + '\n');
function mark(action) { lastAction = action; report('in_progress'); }
const watchdog = setTimeout(() => { report('timeout'); process.exit(124); }, 60000);
let browser, context;
try {
  for (const strategy of ['permanent_portfolio', 'industry_etf_rotation_cn']) {
    mark(`${strategy}:new-context`);
    browser = await chromium.launch({ executablePath: '/repo/dependencies/browser/headless_shell', headless: true,
      args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage'] });
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
    context.setDefaultTimeout(6000);
    const page = await context.newPage();
    page.on('request', request => requests.push({ method: request.method(), url: request.url() }));
    page.on('pageerror', error => errors.push(error.message));
    const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === `/api/v1/research-history/${strategy}`);
    const started = Date.now();
    mark(`${strategy}:navigate`);
    await page.goto(`${base}/strategy-research/history?strategy=${strategy}`, { waitUntil: 'domcontentloaded', timeout: 10000 });
    const response = await responsePromise;
    assert.equal(response.status(), 200);
    const payload = await response.json();
    await page.waitForSelector('[data-testid="research-history-chart"]', { state: 'visible' });
    await page.waitForFunction(() => Boolean(document.querySelector('[data-testid="research-history-chart"]')?.__famsG1EChartsInstance));
    const rendered = await page.$eval('[data-testid="research-history-chart"]', node => {
      const option = node.__famsG1EChartsInstance.getOption();
      return { dates: option.xAxis[0].data, values: option.series[0].data };
    });
    const scenario = payload.scenarios.find(row => row.scenarioId === payload.selectedScenarioId);
    assert(scenario && scenario.storedCurve.length > 0);
    assert.deepEqual(rendered.dates, scenario.storedCurve.map(point => point.date));
    assert.deepEqual(rendered.values, scenario.storedCurve.map(point => point.value));
    checks.push({ id: `cold-${strategy}`, status: 'passed', points: rendered.values.length, elapsedMs: Date.now() - started,
      evidence: 'fresh-context real API to current ECharts all dates/values; source-to-API acceptance not claimed here' });
    report('in_progress');
    for (const width of [1440, 390, 768]) {
      mark(`${strategy}:${width}:set-viewport`);
      await page.setViewportSize({ width, height: 1000 });
      await page.waitForTimeout(150);
      mark(`${strategy}:${width}:dimensions`);
      const dimensions = await page.evaluate(() => ({ width: document.documentElement.clientWidth, scrollWidth: document.documentElement.scrollWidth }));
      assert(dimensions.scrollWidth <= dimensions.width + 1, `OVERFLOW:${strategy}:${width}`);
      const filename = `${strategy}-${width}-cold-probe.png`;
      mark(`${strategy}:${width}:screenshot`);
      await page.screenshot({ path: path.join(out, filename), fullPage: false, timeout: 5000, animations: 'disabled' });
      checks.push({ id: `viewport-${strategy}-${width}`, status: 'passed', screenshot: filename });
    }
    mark(`${strategy}:close-context`);
    await context.close(); context = null;
    await browser.close(); browser = null;
  }
  const forbidden = requests.filter(request => {
    const url = new URL(request.url);
    if (!['http:', 'https:'].includes(url.protocol)) return false;
    if (url.origin !== base) return true;
    if (!url.pathname.startsWith('/api/')) return false;
    return !((request.method === 'POST' && url.pathname === '/api/v1/research-history/session')
      || (request.method === 'GET' && (url.pathname.startsWith('/api/v1/research-history') || url.pathname.startsWith('/api/v1/platform-performance'))));
  });
  assert.deepEqual(forbidden, [], 'cold read-only shell emitted forbidden requests');
  browser = await chromium.launch({ executablePath: '/repo/dependencies/browser/headless_shell', headless: true,
    args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage'] });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage(); page.setDefaultTimeout(4000);
  page.on('pageerror', error => { errors.push(error.message); report('in_progress'); });
  mark('menu-expansion');
  await page.goto(`${base}/dashboard`, { waitUntil: 'domcontentloaded', timeout: 6000 });
  await page.waitForSelector('[data-testid="global-workflow-map"]', { timeout: 4000 });
  for (let expansion = 0; expansion < 10; expansion++) {
    const titles = page.locator('.ant-menu-submenu:not(.ant-menu-submenu-open) > .ant-menu-submenu-title');
    let opened = false;
    for (const title of await titles.all()) {
      if (!await title.isVisible()) continue;
      await title.click({ timeout: 2000 }); await page.waitForTimeout(120); opened = true; break;
    }
    if (!opened) break;
  }
  const menuLabels = await page.locator('.ant-menu-item:visible').allTextContents();
  for (const label of ['资产管理', '研究回测', '建议复盘', '实仓绩效', '历史运行', '任务中心']) {
    assert(menuLabels.some(text => text.trim() === label), `MISSING_MENU:${label}`);
  }
  checks.push({ id: 'expanded-menu-leaves', status: 'passed' }); report('in_progress');
  for (const [route, selector] of [
    ['/backtest', 'backtest-view-selection'], ['/backtest', 'backtest-view-selection'],
    ['/backtest?mode=not-a-mode', 'backtest-unknown-mode'],
    ['/strategy-research/history?strategy=not-a-strategy', 'research-history-unknown-strategy'],
  ]) {
    mark(`repeat-route:${route}`);
    await page.goto(`${base}${route}`, { waitUntil: 'domcontentloaded', timeout: 6000 });
    try { await page.waitForSelector(`[data-testid="${selector}"]`, { timeout: 4000 }); }
    catch (error) {
      fs.writeFileSync(`${out}/route-failure-diagnostic.json`, JSON.stringify({ route,
        text: (await page.locator('body').innerText({ timeout: 1500 })).slice(0, 20000),
        pageErrors: errors }, null, 2));
      await page.screenshot({ path: `${out}/route-failure.png`, timeout: 3000 });
      throw error;
    }
    checks.push({ id: `repeat-route:${route}`, status: 'passed' }); report('in_progress');
  }
  assert.deepEqual(errors, [], 'page error');
  report('passed');
} catch (error) {
  errors.push(error.stack || String(error)); report('failed'); process.exitCode = 1;
} finally {
  if (context) await context.close();
  if (browser) await browser.close(); clearTimeout(watchdog);
}
