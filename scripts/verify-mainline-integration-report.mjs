import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from '/repo/dependencies/playwright-core/index.mjs';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
const root = '/repo/docs/audits/platform-mainline-integration-2026-11-23';
const manifest = JSON.parse(fs.readFileSync(`${root}/REPORT_ASSET_MANIFEST.json`));
const browser = await chromium.launch({ executablePath: '/repo/dependencies/browser/headless_shell', headless: true,
  args: ['--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const errors = [], requests = [], checks = [];
let failure;
const bounded = async (promise, name) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${name} timeout`)), 5000); })]); }
  finally { clearTimeout(timer); }
};
page.on('pageerror', error => errors.push(error.message));
page.on('console', msg => { if (msg.type() === 'error') errors.push(msg.text()); });
page.on('request', request => requests.push(request.url()));
try {
  await page.goto(`file://${root}/MAINLINE_ACCEPTANCE_REPORT.html`, { waitUntil: 'load', timeout: 15000 });
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
  const images = page.locator('figure img');
  assert.equal(await images.count(), manifest.files.filter(row => row.path.endsWith('.png')).length);
  for (let index = 0; index < await images.count(); index++) {
    const image = images.nth(index); await image.scrollIntoViewIfNeeded();
    await image.evaluate(node => node.decode());
    assert(await image.evaluate(node => node.complete && node.naturalWidth > 0));
  }
  checks.push({ id: 'REPORT-IMAGES', status: 'passed', images: await images.count() });
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: 1000 });
    assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 2));
    await page.screenshot({ path: `/work/results/report-${width}.png`, timeout: 5000 });
  }
  const trigger = page.locator('[data-zoom]').first();
  await trigger.focus(); await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('zoom').open && document.getElementById('zoom-image').naturalWidth > 0);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#zoom').evaluate(node => node.open), false);
  assert(await trigger.evaluate(node => node === document.activeElement));
  checks.push({ id: 'REPORT-ZOOM-RESPONSIVE', status: 'passed' });
  assert((await page.locator('select').evaluateAll(nodes => nodes.map(node => node.value))).every(value => value === '未核验'));
  await page.locator('[name="H1"]').selectOption('符合预期');
  await page.locator('#notes').fill('AUTOMATION_REPORT_TEST_NOT_HUMAN_ACCEPTANCE');
  await page.locator('button[type="submit"]').click();
  const summary = JSON.parse(await page.locator('#feedback-summary').inputValue());
  assert.equal(summary.feedback.H1, '符合预期'); assert.equal(summary.feedback.H2, '未核验');
  assert.equal(summary.normalFrontendVerified, manifest.liveReady);
  const downloaded = page.waitForEvent('download');
  await page.locator('#download-feedback').click();
  const download = await downloaded, stream = await download.createReadStream(), chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  assert.equal(JSON.parse(Buffer.concat(chunks).toString()).notes, 'AUTOMATION_REPORT_TEST_NOT_HUMAN_ACCEPTANCE');
  await page.evaluate(() => { document.getElementById('review-form').reset(); document.getElementById('notes').value = ''; });
  assert.deepEqual(errors, []); assert(requests.every(url => url.startsWith('file:') || url.startsWith('blob:')));
  checks.push({ id: 'REPORT-FEEDBACK', status: 'passed', humanAcceptance: false, businessApiRequests: 0 });
} catch (error) { failure = error.stack || String(error); }
finally {
  for (const [name, target] of [['context', context], ['browser', browser]]) {
    try { await bounded(target.close(), name); checks.push({ id: `REPORT-CLEANUP-${name}`, status: 'passed' }); }
    catch (error) { failure ||= error.message; }
  }
  fs.writeFileSync('/work/results/report-selfcheck.json', JSON.stringify({ status: failure ? 'failed' : 'passed', checks, errors, failure: failure ?? null, humanAcceptance: false }, null, 2) + '\n');
}
if (failure) throw Error(failure);
