import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from '/repo/dependencies/playwright-core/index.mjs';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'g1-readonly-v1');
const root = '/repo/docs/audits/platform-productization-2026-11-23-g1';
const out = '/work/results';
const browser = await chromium.launch({ executablePath: '/repo/dependencies/browser/headless_shell', headless: true,
  args: ['--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage'] });
const context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
const page = await context.newPage();
const checks = [], errors = [], requests = [];
let failure;
const bounded = async (promise, label) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${label} timeout`)), 5000); })]); }
  finally { clearTimeout(timer); }
};
page.on('pageerror', error => errors.push(error.message));
page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
page.on('request', request => requests.push(request.url()));
try {
  await page.goto(`file://${root}/G1_ACCEPTANCE_REPORT.html`, { waitUntil: 'load', timeout: 15000 });
  assert.equal(await page.locator('html').getAttribute('lang'), 'zh-CN');
  const images = await page.locator('main img').evaluateAll(nodes => nodes.map(node => ({ src: node.getAttribute('src'), complete: node.complete, width: node.naturalWidth })));
  assert.equal(images.length, 9);
  assert.ok(images.every(image => image.complete && image.width > 0), JSON.stringify(images));
  checks.push({ id: 'REPORT-01', passed: true, name: '九张真实图片全部加载，中文语言声明正确' });
  for (const width of [1440, 768, 390]) {
    await page.setViewportSize({ width, height: width === 390 ? 844 : 1000 });
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))));
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
    assert.ok(overflow <= 2, `report ${width} overflow ${overflow}`);
    const documentHeight = await page.evaluate(() => document.documentElement.scrollHeight);
    await page.screenshot({ path: `${out}/g1-report-${width}.png`, fullPage: false });
    checks.push({ id: 'REPORT-02', passed: true, name: `${width}px 报告无横向溢出（截图仅视口）`, overflow, documentHeight });
  }
  const first = page.locator('[data-zoom]').first();
  await first.focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.getElementById('zoom').open && document.getElementById('zoom-image').naturalWidth > 0);
  await page.keyboard.press('Escape');
  assert.equal(await page.locator('#zoom').evaluate(node => node.open), false);
  assert.equal(await first.evaluate(node => document.activeElement === node), true);
  checks.push({ id: 'REPORT-03', passed: true, name: '键盘打开实际原图、Escape关闭并归还焦点' });
  assert.ok((await page.locator('#review-form select').evaluateAll(nodes => nodes.map(node => node.value))).every(value => value === '未核验'));
  await page.locator('[name="H1"]').selectOption('截图与说明符合');
  await page.locator('#notes').fill('AUTOMATED_REPORT_UI_TEST_NOT_HUMAN_ACCEPTANCE');
  await page.locator('#review-form button[type="submit"]').click();
  assert.match(await page.locator('#feedback-summary').inputValue(), /H1：截图与说明符合/);
  assert.match(await page.locator('#feedback-summary').inputValue(), /NOT_HUMAN_ACCEPTANCE/);
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#download-feedback').click();
  const download = await downloadPromise;
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const feedback = JSON.parse(Buffer.concat(chunks).toString());
  assert.equal(feedback.feedback.H1, '截图与说明符合');
  assert.equal(feedback.feedback.H2, '未核验');
  assert.equal(feedback.feedback.notes, 'AUTOMATED_REPORT_UI_TEST_NOT_HUMAN_ACCEPTANCE');
  assert.equal(feedback.normalFamsPublished, false);
  await page.evaluate(() => { localStorage.clear(); document.getElementById('review-form').reset(); document.getElementById('feedback-summary').value = ''; });
  checks.push({ id: 'REPORT-04', passed: true, name: '默认未核验、反馈生成/下载可用；测试数据已清除，不是人工签收' });
  assert.deepEqual(errors, []);
  assert.ok(requests.every(url => url.startsWith('file:') || url.startsWith('blob:')), 'report attempted a network or business API request');
  checks.push({ id: 'REPORT-05', passed: true, name: '零控制台/pageerror；无网络/业务API调用' });
} catch (error) { failure = error; }
finally {
  for (const [name, target] of [['context', context], ['browser', browser]]) {
    try { await bounded(target.close(), name); checks.push({ id: 'REPORT-CLEANUP', passed: true, name: `${name} 已关闭` }); }
    catch (error) { failure ??= error; checks.push({ id: 'REPORT-CLEANUP', passed: false, name, error: error.message }); }
  }
  fs.writeFileSync(path.join(out, 'report-ui-verification.json'), JSON.stringify({
    schemaVersion: 'fams.g1.report-ui-verification.v1', status: failure ? 'failed' : 'passed',
    failure: failure?.message ?? null, checks, errors, networkRequests: requests.filter(url => /^https?:/.test(url)),
    humanAcceptancePerformed: false, productionServicesUsed: false,
  }, null, 2) + '\n');
}
if (failure) throw failure;
