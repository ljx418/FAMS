import fs from 'node:fs';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { assertProcessIdentity } from './mainline-publication-safety.mjs';
import { chromium } from '/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain/dependencies/playwright-core/index.mjs';

const root = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1/docs/audits/platform-mainline-integration-2026-11-23';
const bytes = fs.readFileSync(`${root}/DEPLOYMENT_PLAN.json`);
assert.equal(crypto.createHash('sha256').update(bytes).digest('hex'), process.argv[2]);
const plan = JSON.parse(bytes), deployment = JSON.parse(fs.readFileSync(`${root}/DEPLOYMENT_RESULT.json`));
assert.equal(deployment.planSha256, process.argv[2]);
const job = `/home/administrator/.local/share/fams-research/jobs/${plan.jobId}`;
const output = `${job}/normal-hot-navigation.json`;
assert(!fs.existsSync(output));
const build = JSON.parse(fs.readFileSync(`${job}/results/normal-build-manifest.json`));
const assets = new Set(build.artifacts.map(row => `/${row.path}`));
const base = 'http://127.0.0.1:3000', requests = [], errors = [], durations = [];
const owners = () => { assertProcessIdentity(deployment.newFrontendIdentity); for (const row of plan.processes.filter(row => row.name !== 'frontend')) assertProcessIdentity(row); };
owners();
let browser, context, failure = null;
const closeReceipts = [];
const bounded = async (promise, label) => {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(Error(`${label} timeout`)), 5000); })]); }
  finally { clearTimeout(timer); }
};
try {
  browser = await chromium.launch({ executablePath: '/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain/dependencies/browser/headless_shell', headless: true,
    args: ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu', '--num-raster-threads=1', '--disable-background-networking', '--disable-audio-output', '--disable-dev-shm-usage'] });
  context = await browser.newContext({ viewport: { width: 1440, height: 1000 } });
  await context.route('**/*', async route => {
    const req = route.request(), url = new URL(req.url());
    const allowed = url.origin === base && ((req.method() === 'POST' && url.pathname === '/api/v1/research-history/session')
      || (req.method() === 'GET' && (['/user-guide', '/strategy-research', '/backtest', '/favicon.ico'].includes(url.pathname)
        || assets.has(url.pathname) || url.pathname.startsWith('/api/v1/research-history'))));
    requests.push({ url: url.href, method: req.method(), allowed, document: req.isNavigationRequest() });
    if (!allowed) { errors.push(`FORBIDDEN:${req.method()}:${url.href}`); return route.abort('blockedbyclient'); }
    await route.continue();
  });
  const page = await context.newPage(); page.setDefaultTimeout(8000);
  page.on('pageerror', error => errors.push(error.message));
  page.on('console', message => { if (message.type() === 'error') errors.push(message.text()); });
  await page.goto(`${base}/user-guide`, { waitUntil: 'domcontentloaded' });
  await page.getByTestId('user-guide-page').waitFor();
  const steps = [
    { node: 'strategy-research', path: '/strategy-research', selector: '[data-testid="research-history-strategy-item"]' },
    { node: 'strategy-backtest', path: '/backtest', selector: '[data-testid="backtest-view-selection"]' },
    { menu: '使用说明', path: '/user-guide', selector: '[data-testid="user-guide-page"]' },
  ];
  for (let index = 0; index < 33; index++) {
    const step = steps[index % steps.length], started = Date.now();
    if (step.node) await page.locator(`[data-flow-node="${step.node}"]`).click();
    else await page.getByRole('menuitem').filter({ hasText: step.menu }).click();
    await page.waitForFunction(expected => location.pathname === expected, step.path);
    await page.locator(step.selector).first().waitFor();
    if (step.node === 'strategy-research') assert.equal(await page.locator(step.selector).count(), 5);
    if (index >= 3) durations.push({ path: step.path, ms: Date.now() - started });
  }
  const sorted = durations.map(row => row.ms).sort((a, b) => a - b);
  const p95Ms = sorted[Math.ceil(sorted.length * 0.95) - 1];
  assert.equal(durations.length, 30); assert(p95Ms <= 1000, `normal readonly p95 ${p95Ms}ms exceeds 1000ms`);
  assert.equal(requests.filter(row => row.document).length, 1, 'hot navigation must not reload documents');
  assert.deepEqual(errors, []); owners();
} catch (error) { failure = error.stack || String(error); }
finally {
  for (const [name, target] of [['context', context], ['browser', browser]]) {
    if (!target) continue;
    try { await bounded(target.close(), name); closeReceipts.push({ name, closed: true }); }
    catch (error) { failure ||= error.message; closeReceipts.push({ name, closed: false }); }
  }
  const sorted = durations.map(row => row.ms).sort((a, b) => a - b);
  fs.writeFileSync(output, JSON.stringify({ status: failure ? 'failed' : 'passed', sourceDigest: plan.sourceDigest,
    scope: 'normal frontend readonly paths only; old business LIVE remains not tested', durations,
    p95Ms: sorted.length ? sorted[Math.ceil(sorted.length * 0.95) - 1] : null, budgetMs: 1000,
    requests, errors, closeReceipts, failure, humanAcceptance: false }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
if (failure) throw Error(failure);
console.log('normal frontend 30 hot readonly navigations passed; no document reload, old business or task requests');
