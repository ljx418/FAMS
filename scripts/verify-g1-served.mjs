import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'g1-readonly-v1');
const base = 'http://127.0.0.1:4173';
const out = '/work/results';
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const { chromium } = await import('/repo/dependencies/playwright-core/index.mjs');
const browser = await chromium.launch({ executablePath: '/repo/dependencies/browser/headless_shell',
  headless: true, args: ['--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1',
    '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking'] });
const deadline = setTimeout(() => { console.error('served-audit hard deadline exceeded'); process.exit(1); }, 60000);
let context;
let report;
try {
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  const page = await context.newPage();
  const resourceReads = [];
  const apiReads = [];
  const consoleErrors = [];
  page.on('pageerror', error => consoleErrors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') consoleErrors.push(message.text()); });
  page.on('response', response => {
    const url = new URL(response.url());
    assert.equal(url.origin, base);
    if (url.pathname.startsWith('/api/v1/research-history')) {
      apiReads.push(response.json().then(body => ({ url: url.href, status: response.status(), body })));
    } else if (url.pathname.startsWith('/assets/')) {
      resourceReads.push(response.body().then(body => ({ url: url.href, pathname: url.pathname,
        status: response.status(), sha256: hash(body), bytes: body.length })));
    }
  });
  const response = await page.goto(`${base}/strategy-research/history?strategy=permanent_portfolio`, { waitUntil: 'networkidle', timeout: 30000 });
  assert.equal(response.status(), 200);
  await page.waitForFunction(() => document.querySelector('[data-testid="research-history-chart"]')?.dataset.renderState === 'finished', null, { timeout: 15000 });
  const html = await response.body();
  const builtHtml = fs.readFileSync('/work/candidate/g1-preview.html');
  assert.equal(hash(html), hash(builtHtml), 'actual served HTML differs from the exact build');
  const references = await page.evaluate(() => [...document.querySelectorAll('script[src],link[href]')]
    .map(node => node.src || node.href).filter(url => new URL(url).pathname.startsWith('/assets/')));
  const resources = await Promise.all(resourceReads);
  assert.ok(references.length > 0, 'no real bundle references observed');
  for (const reference of references) assert.ok(resources.some(row => row.url === reference), `referenced bundle was not actually loaded: ${reference}`);
  for (const row of resources) {
    assert.equal(row.status, 200);
    const file = path.resolve('/work/candidate', `.${decodeURIComponent(row.pathname)}`);
    assert.ok(file.startsWith('/work/candidate/assets/'));
    const bytes = fs.readFileSync(file);
    assert.equal(row.bytes, bytes.length);
    assert.equal(row.sha256, hash(bytes), `served asset differs from build: ${row.pathname}`);
  }
  const apis = await Promise.all(apiReads);
  const catalog = apis.find(row => new URL(row.url).pathname === '/api/v1/research-history');
  const detail = apis.find(row => new URL(row.url).pathname === '/api/v1/research-history/permanent_portfolio');
  assert.ok(catalog && detail, 'same-page API catalog/detail missing');
  const manifest = JSON.parse(fs.readFileSync('/repo/docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json', 'utf8'));
  const ppInput = manifest.inputRows.find(row => row.name === 'pp-history.json');
  for (const row of [catalog, detail]) {
    assert.equal(row.status, 200);
    assert.equal(row.body.schemaVersion, 'fams.g1.research-history.v1');
    assert.equal(row.body.contractVersion, 'fams.g1.readonly-workspace.v1.1');
    assert.equal(row.body.consumptionMode, 'read_only');
    for (const lock of ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed']) assert.equal(row.body.boundary[lock], false);
  }
  const version = detail.body.versions.find(row => row.versionId === detail.body.selectedVersionId);
  assert.ok(version);
  assert.equal(version.sourceDigest, ppInput.sha256);
  const displayedVersion = await page.locator('[data-testid="research-history-workspace"]').innerText();
  assert.ok(displayedVersion.includes(version.versionId), 'page does not identify the API selected version');
  assert.ok(displayedVersion.includes(version.displayName), 'page must identify the historical template, not imply the whole product policy was backtested');
  const gallery = [];
  const capture = async screenshot => {
    await page.evaluate(() => { scrollTo(0, 0); return new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))); });
    await page.screenshot({ path: `${out}/${screenshot}`, fullPage: true });
  };
  await capture('g1-served-permanent-1440.png');
  gallery.push({ strategyKey: 'permanent_portfolio', screenshot: 'g1-served-permanent-1440.png', versionId: version.versionId });
  for (const [key, name] of [
    ['industry_etf_rotation_cn', 'etf'], ['qqq_us_index_research', 'qqq'],
    ['dividend_low_vol_cn', 'dividend'], ['equity_leader_policy_cycle_cn', 'leader'],
  ]) {
    const responsePromise = page.waitForResponse(response => new URL(response.url()).pathname === `/api/v1/research-history/${key}` && response.status() === 200);
    await page.locator(`[data-testid="research-history-strategy-item"][data-strategy-key="${key}"]`).click();
    const actual = await (await responsePromise).json();
    assert.equal(actual.strategyKey, key);
    assert.equal(actual.executionEligible, false);
    await page.waitForFunction(expected => document.querySelector('[data-testid="research-history-version"]')?.textContent.includes(expected), actual.selectedVersionId);
    if (actual.seriesAvailability === 'available') await page.waitForFunction(() => document.querySelector('[data-testid="research-history-chart"]')?.dataset.renderState === 'finished');
    else assert.equal(await page.locator('[data-testid="research-history-chart"]').count(), 0);
    if (key === 'qqq_us_index_research') {
      await page.locator('[data-testid="research-history-evidence-open"][data-evidence-id="qqq-rb-total-report"]').click();
      await page.waitForSelector('[data-testid="research-history-evidence-viewer"]');
      assert.ok(await page.locator('[data-testid="research-history-evidence-viewer"] table').count() > 0);
    }
    const screenshot = `g1-served-${name}-1440.png`;
    await capture(screenshot);
    gallery.push({ strategyKey: key, screenshot, browserUrl: page.url(), versionId: actual.selectedVersionId,
      sourceDigest: actual.versions[0].sourceDigest, seriesAvailability: actual.seriesAvailability });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  const mobileResponse = page.waitForResponse(response => new URL(response.url()).pathname === '/api/v1/research-history/dividend_low_vol_cn' && response.status() === 200);
  await page.locator('[data-testid="research-history-strategy-item"][data-strategy-key="dividend_low_vol_cn"]').click();
  const mobile = await (await mobileResponse).json();
  await page.waitForFunction(expected => document.querySelector('[data-testid="research-history-version"]')?.textContent.includes(expected), mobile.selectedVersionId);
  assert.equal(await page.locator('[data-testid="research-history-chart"]').count(), 0);
  await capture('g1-history-390-dividend.png');
  gallery.push({ strategyKey: 'dividend_low_vol_cn', screenshot: 'g1-history-390-dividend.png', viewport: { width: 390, height: 844 },
    interaction: 'mouse_navigation_for_capture_touch_verified_in_full_ui', versionId: mobile.selectedVersionId });
  assert.equal(consoleErrors.length, 0, JSON.stringify(consoleErrors));
  report = { environment: 'isolated_development_candidate_not_normal_FAMS',
    browserUrl: response.url(), status: response.status(), servedHtmlSha256: hash(html), builtHtmlSha256: hash(builtHtml),
    htmlReferences: references, actualLoadedAssets: resources,
    api: { schemaVersion: detail.body.schemaVersion, contractVersion: detail.body.contractVersion,
      strategyKey: detail.body.strategyKey, selectedVersionId: version.versionId, sourceDigest: version.sourceDigest,
      inputManifestSha256: hash(fs.readFileSync('/repo/docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json')) },
    normalFamsPublished: false, windowsAccessible: false, consoleErrors, gallery, browserCloseVerified: false };
  fs.writeFileSync(`${out}/served-bundle.json`, JSON.stringify(report, null, 2) + '\n');
} finally {
  const closeResults = [];
  try {
    for (const [name, target] of [['context', context], ['browser', browser]]) {
      if (!target) continue;
      let timer;
      try {
        await Promise.race([target.close(), new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${name} close timeout`)), 5000); })]);
        closeResults.push({ name, passed: true });
      } catch (error) { closeResults.push({ name, passed: false, error: error.message }); }
      finally { clearTimeout(timer); }
    }
    fs.writeFileSync(`${out}/served-browser-cleanup.json`, JSON.stringify(closeResults, null, 2) + '\n');
    assert.ok(closeResults.length === 2 && closeResults.every(row => row.passed), JSON.stringify(closeResults));
    if (report) {
      report.browserCloseVerified = true;
      fs.writeFileSync(`${out}/served-bundle.json`, JSON.stringify(report, null, 2) + '\n');
    }
  } finally { clearTimeout(deadline); }
}
