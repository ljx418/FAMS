import assert from 'node:assert/strict';
import fs from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { ownedBrowserServer, servedChromiumArgs, within } from './mainline-served-lifecycle.mjs';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'offline-v1');
assert.equal(process.argv.length, 2);
const toolchain = '/work/toolchain/dependencies';
const { chromium } = await import(toolchain + '/playwright-core/index.mjs');
const executablePath = toolchain + '/browser/headless_shell';

async function check(mode, args) {
  const deadline = AbortSignal.timeout(18_000);
  const step = (name, action) => {
    console.log(JSON.stringify({ mode, step: name }));
    return within(action, 12_000, name, deadline);
  };
  const server = await step('launch', () => chromium.launchServer({
    executablePath, timeout: 8000, host: '127.0.0.1',
    headless: true, args: [...args, '--enable-logging=stderr'],
  }));
  const owner = ownedBrowserServer(server);
  const child = server.process();
  const { pid } = child;
  let browserStderr = '';
  child.stderr?.on('data', bytes => {
    if (browserStderr.length < 7000) browserStderr += bytes.toString('utf8').slice(0, 7000 - browserStderr.length);
  });
  let failure;
  try {
    const browser = await step('connect', () => chromium.connect(owner.endpoint, { timeout: 5000 }));
    assert.equal(fs.readlinkSync('/proc/' + pid + '/exe'), executablePath);
    async function isolated(mark) {
      const context = await step(mark + '_context', () => browser.newContext({ serviceWorkers: 'block' }));
      await step(mark + '_route', () => context.route('**/*', route => route.abort()));
      const page = await step(mark + '_page', () => context.newPage());
      await step(mark + '_dom', async () => {
        await page.setContent('<p>' + mark + '</p>');
        assert.equal(await page.locator('p').textContent(), mark);
      });
      return context;
    }
    const one = await isolated('one');
    const two = await isolated('two');
    const cookie = 'http://127.0.0.1/';
    for (const [context, value] of [[one, 'one'], [two, 'two']]) {
      await step(value + '_cookie', async () => {
        assert.deepEqual(await context.cookies(cookie), []);
        await context.addCookies([{ name: 'control', value, url: cookie, httpOnly: true }]);
      });
    }
    await step('isolation', async () => {
      assert.equal((await one.cookies(cookie))[0].value, 'one');
      assert.equal((await two.cookies(cookie))[0].value, 'two');
      assert.equal(await one.pages()[0].locator('p').textContent(), 'one');
      assert.equal(await two.pages()[0].locator('p').textContent(), 'two');
    });
    await step('close_first_two', () => Promise.all([one.close(), two.close()]));
    const three = await isolated('three');
    assert.deepEqual(await step('new_context_clean', () => three.cookies(cookie)), []);
    await step('close_third', () => three.close());
  } catch (error) {
    failure = error;
  } finally {
    try { await owner.close(); }
    catch (error) {
      console.log(JSON.stringify({ mode, cleanup: error.message, ownedExitConfirmed: error.ownedExitConfirmed === true }));
      failure ??= error;
    }
    const expiry = performance.now() + 2000;
    for (;;) {
      try { process.kill(-pid, 0); }
      catch (error) { if (error.code === 'ESRCH') break; throw error; }
      assert(performance.now() < expiry, 'owned browser group still present');
      await delay(30);
    }
    assert.equal(fs.readdirSync('/proc').filter(name => /^\d+$/.test(name)).some(name => {
      try { return fs.readlinkSync('/proc/' + name + '/exe') === executablePath; }
      catch (error) { if (['ENOENT', 'ESRCH'].includes(error.code)) return false; throw error; }
    }), false, 'owned Chromium descendants remain');
    console.log(JSON.stringify({ mode, ownedGroupExited: true, browserDescendantsAbsent: true,
      exitCode: child.exitCode, signal: child.signalCode }));
  }
  if (failure) console.log(JSON.stringify({ mode, status: 'failed', message: failure.message, browserStderr }));
  return !failure;
}

const old = await check('original', ['--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu',
  '--disable-dev-shm-usage', '--disable-background-networking']);
const multi = await check('multiprocess', servedChromiumArgs);
console.log(JSON.stringify({ original: old, multiprocess: multi }));
assert(multi, 'Multiprocess control did not pass');
