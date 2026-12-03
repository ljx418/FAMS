import assert from 'node:assert/strict';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import {
  guardIntakePage, intakeBrowserOutcome, intakeJourneyStep, ownedBrowserServer, servedLifecycle, verifyIntakeTemplate,
} from './mainline-served-lifecycle.mjs';

const deferred = () => Promise.withResolvers();
const intakeLife = (options = {}) => servedLifecycle({ journeyMs: 1000, closeMs: 180, ordered: true, ...options });

async function handles(life, events, methods = {}) {
  const acquired = {};
  for (const name of ['owner', 'connection', 'context', 'page']) {
    acquired[name] = await life.acquire(name, async () => ({
      async close() { events.push(name + ':start'); await methods[name]?.(); events.push(name + ':end'); },
      ...(name === 'owner' ? { async forceClose() { events.push('fallback'); await methods.fallback?.(); return 'kill'; } } : {}),
    }));
  }
  return acquired;
}

test('ordered cleanup completes each child before the parent and repeated finish/release are idempotent', async () => {
  const life = intakeLife(), events = [];
  const owned = await handles(life, events, { page: () => delay(8), context: () => delay(8) });
  const first = life.finish();
  assert.equal(life.finish(), first);
  const receipts = await Promise.all([life.release(owned.page), life.release(owned.page)]);
  await first;
  assert.equal(receipts[0], receipts[1]);
  assert.deepEqual(events, ['page:start','page:end','context:start','context:end','connection:start','connection:end','owner:start','owner:end']);
  assert.ok(life.cleanup.every(row => row.status === 'passed' && row.closeStartedAt && row.closeFinishedAt));
});

test('first failure blocks dependent steps and restore even if evidence or disposal fails', async () => {
  const life = intakeLife(), events = [];
  const primary = new Error('original assertion');
  await handles(life, events, {
    page: () => { throw new Error('close failed'); },
    fallback: () => { throw new Error('fallback failed'); },
  });
  const first = await intakeJourneyStep(life, 'CSV', async () => {
    life.fail('CSV', primary);
    throw new Error('evidence failed');
  }, { restore: () => events.push('restore') });
  const next = await intakeJourneyStep(life, '11', () => events.push('next'), { restore: () => events.push('restore') });
  await life.finish();
  assert.equal(first.status, 'failed');
  assert.match(first.error, /original assertion/);
  assert.equal(next.status, 'blocked');
  assert.equal(life.primary, primary);
  assert.deepEqual(events, ['page:start', 'fallback']);
  assert.equal(life.cleanup[0].fallback.status, 'failed');
});

test('shared cleanup budget times out the child and starts no normal parent close', async () => {
  const life = intakeLife({ closeMs: 150 }), events = [];
  const closing = deferred();
  await handles(life, events, { page: () => delay(65), context: () => closing.promise });
  await life.finish();
  assert.deepEqual(events, ['page:start','page:end','context:start','fallback']);
  assert.equal(life.cleanup[2].protocolOutcome, 'unknown');
  assert.equal(life.cleanup[0].status, 'failed');
  assert.equal(life.cleanup[0].fallback.ownedExitConfirmed, true);
  const frozen = structuredClone(life.cleanup);
  closing.resolve();
  await delay(0);
  assert.deepEqual(life.cleanup, frozen);
});

test('global journey deadline aborts a pending operation before any subsequent protocol work', async () => {
  const life = intakeLife({ journeyMs: 30 }), events = [];
  const operation = deferred();
  class Locator {
    click() { events.push('click'); }
  }
  class Page {
    goto() { return operation.promise; }
    locator() { return new Locator(); }
    close() { events.push('page close'); }
  }
  await life.acquire('owner', async () => ({ forceClose: async () => { events.push('fallback'); } }));
  const raw = await life.acquire('page', async () => new Page());
  const page = guardIntakePage(raw, life);
  const oldLocator = page.locator();
  const first = await intakeJourneyStep(life, 'startup', async () => {
    await page.goto();
    oldLocator.click();
  }, { restore: () => events.push('restore') });
  const next = await intakeJourneyStep(life, 'CSV', () => oldLocator.click());
  await life.finish();
  operation.resolve();
  await delay(0);
  assert.equal(first.status, 'failed');
  assert.equal(life.primary.name, 'TimeoutError');
  assert.equal(next.status, 'blocked');
  assert.throws(() => oldLocator.click(), error => error === life.primary);
  assert.deepEqual(events, ['fallback']);
});

test('guard preserves route handler identity and fences late request continuation', async () => {
  const life = intakeLife(), events = [], reply = deferred();
  class Page {
    route(_path, fn) { this.handler = fn; }
    unroute(_path, fn) { assert.equal(fn, this.handler); }
  }
  class Route {
    fetch() { return reply.promise; }
    fulfill() { events.push('fulfill'); }
  }
  const raw = new Page(), page = guardIntakePage(raw, life);
  const handler = async route => { await route.fetch(); await route.fulfill(); };
  page.route('pattern', handler);
  page.unroute('pattern', handler);
  const running = raw.handler(new Route(), null);
  life.fail('first', new Error('stop'));
  reply.resolve(null);
  await running;
  await raw.handler(new Route(), null);
  await life.finish();
  assert.deepEqual(events, []);
});

test('guard forwards original locator and response handles in protocol options', async () => {
  const life = intakeLife();
  class Locator {
    filter({ has }) { assert.equal(has, inner); }
  }
  const inner = new Locator();
  class Page {
    route(_pattern, handler) { this.handler = handler; }
    locator() { return inner; }
  }
  class Response {}
  const expected = new Response();
  class Route {
    async fetch() { return expected; }
    async fulfill({ response }) { assert.equal(response, expected); }
  }
  const raw = new Page(), page = guardIntakePage(raw, life);
  page.locator().filter({ has: page.locator() });
  page.route('pattern', async route => route.fulfill({ response: await route.fetch() }));
  await raw.handler(new Route(), null);
  await life.finish();
});

test('pending child acquisition is failed and late child never issues protocol close', async () => {
  const life = intakeLife(), events = [], child = deferred(), forcing = deferred();
  await life.acquire('owner', async () => ({ forceClose: async () => { events.push('fallback'); await forcing.promise; } }));
  const opened = life.acquire('page', () => child.promise);
  await Promise.resolve();
  const primary = new Error('stopped during acquire');
  life.fail('page', primary);
  await assert.rejects(opened, error => error === primary);
  const done = life.finish();
  child.resolve({ close: async () => events.push('late page protocol') });
  forcing.resolve();
  await done;
  assert.equal(life.cleanup[1].status, 'failed');
  assert.equal(life.cleanup[1].acquisition, 'pending');
  assert.deepEqual(events, ['fallback']);
});

test('late owner uses only owned fallback and a finalized failure stays fixed', async () => {
  const observations = [];
  const life = intakeLife({ onLateFallback: result => observations.push(result) }), open = deferred(), events = [];
  const pending = life.acquire('owner', () => open.promise);
  await Promise.resolve();
  life.fail('launch', new Error('launch deadline'));
  await assert.rejects(pending, /launch deadline/);
  await life.finish();
  const frozen = structuredClone(life.cleanup);
  open.resolve({ close: async () => events.push('graceful'), forceClose: async () => events.push('force late owner') });
  await delay(0);
  assert.deepEqual(events, ['force late owner']);
  assert.equal(observations[0].ownedExitConfirmed, true);
  assert.equal(frozen[0].status, 'failed');
  assert.deepEqual(life.cleanup, frozen);
});

test('owned process exit and technical observation are separate from graceful and forced close', async () => {
  const child = { exitCode: null, signalCode: null };
  let forced = 0;
  const handle = ownedBrowserServer({
    process: () => child, wsEndpoint: () => 'synthetic',
    close: async () => {},
    kill: async () => { forced++; child.signalCode = 'SIGKILL'; },
  }, { ordered: true });
  await assert.rejects(handle.close(), { code: 'BROWSER_EXIT_UNCONFIRMED' });
  assert.equal(await handle.forceClose(), 'kill');
  assert.equal(await handle.forceClose(), 'already-exited');
  assert.equal(forced, 1);
  await assert.rejects(handle.close(), { code: 'BROWSER_ABNORMAL_EXIT' });
  child.signalCode = null;
  child.exitCode = 0;
  await handle.close();
  const clean = Array.from({ length: 4 }, () => ({ status: 'passed' }));
  const observed = { exit: { code: 0, signal: null }, stderr: { attachedAfterLaunch: false }, persistenceErrors: [] };
  assert.deepEqual(intakeBrowserOutcome(clean, observed, false), { browserClosed: true, stderrCoverage: 'unknown' });
  observed.stderr.attachedAfterLaunch = true;
  assert.equal(intakeBrowserOutcome(clean, observed, true).stderrCoverage, 'observed_after_attach_prefix_unknown');
  assert.equal(intakeBrowserOutcome(clean, observed, false).stderrCoverage, 'unknown');
  for (const evidence of [null, { ...observed, exit: { code: 5, signal: null } },
    { ...observed, exit: { code: null, signal: 'SIGTRAP' } }, { ...observed, persistenceErrors: [{ code: 'EIO' }] }])
    assert.equal(intakeBrowserOutcome(clean, evidence, true).browserClosed, false);
  assert.equal(intakeBrowserOutcome([{ status: 'failed', fallback: { ownedExitConfirmed: true } }, ...clean.slice(1)], observed, true).browserClosed, false);
});

test('legacy release still closes only the requested handle and accepts existing owner interface', async () => {
  const life = servedLifecycle({ journeyMs: 1000, closeMs: 180 }), events = [];
  const owner = await life.acquire('owner', () => ({ close: async () => events.push('owner') }));
  const page = await life.acquire('page', () => ({ close: async () => events.push('page') }));
  await life.release(page);
  await life.release(page);
  assert.deepEqual(events, ['page']);
  assert.equal(life.signal.aborted, false);
  await life.release(owner);
  await life.finish();
  assert.deepEqual(events, ['page', 'owner']);
  assert.ok(life.cleanup.every(row => row.status === 'passed'));
});

const templates = {
  holdings: '代码,市场,币种,持有份额,可卖数量,冻结数量,成本金额',
  account: '账户ID,账户渠道,币种',
  cash: '可用金额,冻结金额,在途金额,币种',
  orders: '外部委托ID,持仓ID,代码,市场,币种,方向,数量,委托金额,委托状态',
};
const csv = header => '\uFEFF' + header + '\r\n';
function downloadFixture(section, text, events) {
  return {
    section, signal: new AbortController().signal,
    waitForDownload: async () => ({
      path() { assert.fail('remote Download.path is unavailable'); },
      suggestedFilename: () => 'fams-account-' + section + '.csv',
      async saveAs(file) { events.push(file); },
      async delete() { events.push('delete'); },
    }),
    async click() { events.push('click'); },
    read() { return text; },
  };
}

test('remote template controls use saveAs and verify all four independent complete headers', async () => {
  for (const [section, header] of Object.entries(templates)) {
    const events = [];
    await verifyIntakeTemplate(downloadFixture(section, csv(header), events));
    assert.deepEqual(events, ['click', '/work/synthetic-template-' + section + '.csv', 'delete']);
    await assert.rejects(verifyIntakeTemplate(downloadFixture(section, csv(header.replace(/,[^,]+$/, ',错列')), [])));
  }
});

test('consumes both download and click rejection, and guards saveAs completion after abort', async () => {
  const clickError = new Error('click failed');
  const events = [];
  const f = downloadFixture('account', csv(templates.account), events);
  await assert.rejects(verifyIntakeTemplate({ ...f, click: async () => { throw clickError; },
    waitForDownload: () => Promise.reject(new Error('download failed')) }), error => error === clickError);
  await assert.rejects(verifyIntakeTemplate({ ...f, waitForDownload: () => Promise.reject(new Error('download failed')) }), /download failed/);
  const controller = new AbortController();
  await assert.rejects(verifyIntakeTemplate({ ...f, signal: controller.signal,
    click: async () => controller.abort(new Error('stopped')) }), /stopped/);
  assert.deepEqual(events, ['click']);
  const duringSave = new AbortController();
  await assert.rejects(verifyIntakeTemplate({ ...f, signal: duringSave.signal,
    read: () => assert.fail('no read after timeout'),
    waitForDownload: async () => ({
      suggestedFilename: () => 'fams-account-account.csv',
      async saveAs() { duringSave.abort(new Error('save interrupted')); },
      delete: () => assert.fail('no delete after timeout'),
    }),
  }), /save interrupted/);
});
