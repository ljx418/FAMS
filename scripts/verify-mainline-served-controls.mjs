import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { ownedBrowserServer, responseBudget, servedLifecycle, servedProgress, settleOwnedScope,
  superviseOwnedLaunch } from './mainline-served-lifecycle.mjs';

assert(['mainline-integration-v1', 'offline-v1'].includes(process.env.FAMS_RESEARCH_SANDBOX), 'isolated controls only');
assert.equal(process.argv.length, 2, 'controls take no fixture or live arguments');
const checks = [];

function deferred() {
  let resolve;
  const promise = new Promise(done => { resolve = done; });
  return { promise, resolve };
}

async function lateAcquisition(step) {
  const lifecycle = servedLifecycle({ journeyMs: 50, closeMs: 500 });
  const opening = deferred();
  const started = deferred();
  let closed = 0;
  if (step === 'context') await lifecycle.acquire('browser', () => ({ close() {} }));
  const acquisition = lifecycle.acquire(step, () => {
    started.resolve();
    return opening.promise;
  });
  const rejected = assert.rejects(acquisition, /deadline reached/);
  await started.promise;
  await rejected;
  assert.throws(() => lifecycle.acquire('late stage', () => assert.fail('stage started after deadline')), /deadline reached/);
  const closing = lifecycle.finish();
  assert.equal(lifecycle.cleanup.at(-1).status, 'awaiting_handle');
  opening.resolve({ close() { closed++; } });
  await closing;
  await lifecycle.waitForLate();
  assert.equal(closed, 1);
  assert.deepEqual(lifecycle.cleanup.at(-1), { step, acquisition: 'late', status: 'passed' });
  checks.push(`late ${step} owned and closed after real deadline`);
}
await lateAcquisition('browser');
await lateAcquisition('context');

{
  const lifecycle = servedLifecycle({ journeyMs: 1500, closeMs: 60 });
  const closes = [];
  for (const width of [390, 768, 1440]) {
    const owner = await lifecycle.acquire('browser:' + width, () => ({ close() { closes.push('browser:' + width); } }));
    const context = await lifecycle.acquire('context:' + width, () => ({ close() { closes.push('context:' + width); } }));
    assert.equal((await lifecycle.release(context)).status, 'passed');
    assert.equal((await lifecycle.release(owner)).status, 'passed');
    assert.equal(lifecycle.signal.aborted, false);
  }
  await assert.rejects(lifecycle.release({ close() { assert.fail('foreign close'); } }), /Only a resource acquired/);
  await lifecycle.finish();
  assert.deepEqual(closes, ['context:390', 'browser:390', 'context:768', 'browser:768', 'context:1440', 'browser:1440']);
  assert(lifecycle.cleanup.every(row => row.status === 'passed'));
  checks.push('serial viewport release preserves journey and closes only acquired resources exactly once');
}

{
  const lifecycle = servedLifecycle({ journeyMs: 1500, closeMs: 35 });
  let ownerClosed = false;
  const owner = await lifecycle.acquire('browser', () => ({ close() { ownerClosed = true; } }));
  const context = await lifecycle.acquire('context', () => ({ close: () => new Promise(() => {}) }));
  const receipt = await lifecycle.release(context);
  assert.equal(receipt.status, 'failed');
  assert.equal(receipt.closeKind, 'timeout');
  assert.equal((await lifecycle.release(owner)).status, 'passed');
  await lifecycle.finish();
  assert(ownerClosed && lifecycle.cleanup[1].status === 'failed');
  checks.push('failed early context release is bounded and cannot become green after owner exit');
}

{
  const lifecycle = servedLifecycle({ journeyMs: 30, closeMs: 70 });
  let browserClosed = false;
  const opening = deferred();
  await lifecycle.acquire('browser', () => ({ close() { browserClosed = true; } }));
  await assert.rejects(lifecycle.acquire('second_context', () => opening.promise), /deadline reached/);
  const started = performance.now();
  await lifecycle.waitForLate();
  assert(performance.now() - started < 450, 'pending acquisition extended the cleanup budget');
  assert(browserClosed);
  assert.equal(lifecycle.cleanup[1].status, 'awaiting_handle');
  assert.equal(lifecycle.diagnostic.step, 'second_context');
  const lateClosed = deferred();
  opening.resolve({ close() { lateClosed.resolve(); } });
  await Promise.race([lateClosed.promise, delay(450).then(() => assert.fail('late handle close did not start'))]);
  assert.equal(lifecycle.cleanup[1].status, 'awaiting_handle');
  checks.push('never-settling acquisition is bounded and late closure cannot rewrite the terminal receipt');
}

{
  const lifecycle = servedLifecycle({ journeyMs: 30, closeMs: 70 });
  let browserClosed = false;
  await lifecycle.acquire('browser', () => ({ close() { browserClosed = true; } }));
  const blockedClose = deferred();
  await lifecycle.acquire('context', () => ({ close: () => blockedClose.promise }));
  await assert.rejects(lifecycle.run('research_response_json', () => new Promise(() => {})), /deadline reached/);
  let dispatched = false;
  await assert.rejects(lifecycle.run('forbidden_after_deadline', () => { dispatched = true; }), /deadline reached/);
  await lifecycle.finish();
  assert(browserClosed && !dispatched);
  assert.deepEqual(lifecycle.diagnostic, { step: 'research_response_json', kind: 'timeout', active: ['research_response_json'] });
  assert.equal(lifecycle.cleanup[1].status, 'failed');
  blockedClose.resolve();
  assert.equal(lifecycle.cleanup[1].status, 'failed');
  checks.push('unbounded body and context close preserve primary timeout and still initiate owner close');
}

{
  const dir = await fs.mkdtemp('/work/served-diagnostic-');
  try {
    const lifecycle = servedLifecycle({ journeyMs: 1000, closeMs: 80 });
    const progress = servedProgress(dir, lifecycle);
    let closed = false;
    await lifecycle.acquire('browser', () => ({ close() { closed = true; throw new Error('cleanup failed'); } }));
    await progress('synthetic_start');
    await assert.rejects(servedProgress(dir, lifecycle)('synthetic_conflict'), { code: 'EEXIST' });
    await lifecycle.finish();
    assert(closed);
    assert.deepEqual(lifecycle.diagnostic, { step: 'evidence:synthetic_conflict', kind: 'EEXIST' });
    assert.equal(lifecycle.cleanup[0].status, 'failed');
    assert.equal(await fs.readFile(path.join(dir, 'served-progress.jsonl'), 'utf8'),
      '{"sequence":1,"phase":"synthetic_start"}\n');
  } finally { await fs.rm(dir, { recursive: true }); }
  checks.push('progress persistence failure preserves earlier evidence and cannot be overwritten by cleanup');
}

{
  const process = { exitCode: null, signalCode: null };
  const owner = ownedBrowserServer({
    process: () => process, wsEndpoint: () => 'ws://synthetic',
    close() { throw new Error('injected graceful error'); },
    kill() { process.signalCode = 'SIGKILL'; },
  });
  await assert.rejects(owner.close(), { ownedExitConfirmed: true });
  checks.push('Playwright-owned fallback reports confirmed exit and preserves failed graceful close');
}

{
  const lifecycle = servedLifecycle({ journeyMs: 1000, closeMs: 100 });
  const order = [];
  await lifecycle.acquire('browser', () => ({ close() { order.push('browser'); } }));
  await lifecycle.acquire('context', () => ({
    close() { order.push('context'); throw new Error('injected context close error'); },
  }));
  lifecycle.stop(new Error('primary journey error'));
  await lifecycle.finish();
  await lifecycle.waitForLate();
  assert.deepEqual(order, ['context', 'browser']);
  assert.equal(lifecycle.primary.message, 'primary journey error');
  assert.equal(lifecycle.cleanup[1].closeError, 'injected context close error');
  checks.push('context error preserves primary and does not skip browser cleanup');
}

for (const mode of ['exact', 'declared-oversized', 'stream-oversized', 'never-ends', 'interrupted']) {
  const controller = new AbortController();
  const failures = [];
  const budget = responseBudget({ limit: 8, ms: 30, signal: controller.signal, onFailure: error => failures.push(error.message) });
  let materialized = false;
  const materialize = budget.finished.then(size => {
    materialized = true;
    return size;
  });
  if (mode === 'exact') {
    assert(budget.acceptLength('8'));
    budget.chunk(3);
    budget.chunk(5);
    budget.end();
    assert.equal(await materialize, 8);
    assert(materialized);
    assert.equal(failures.length, 0);
  } else {
    const rejected = assert.rejects(materialize, /bound|deadline|injected body interruption/);
    if (mode === 'declared-oversized') assert.equal(budget.acceptLength('9'), false);
    if (mode === 'stream-oversized') { budget.chunk(8); budget.chunk(1); }
    if (mode === 'never-ends') budget.chunk(2);
    if (mode === 'interrupted') controller.abort(new Error('injected body interruption'));
    await rejected;
    assert.equal(materialized, false, 'failed response was handed off for whole-body allocation');
    assert.equal(failures.length, mode === 'interrupted' ? 0 : 1);
  }
  checks.push(`response ${mode}`);
}

const group = '/owned/test.scope';
const active = { verified: false, systemd: { exitCode: 0 }, controlGroup: group, activeState: 'active' };
const dead = { verified: true, systemd: { exitCode: 0 }, controlGroup: '', activeState: 'inactive' };
for (const name of ['SIGTERM', 'SIGINT']) {
  const controller = new AbortController();
  const transport = deferred();
  const order = [];
  let observed = 0;
  const result = superviseOwnedLaunch({
    signal: controller.signal,
    start() {
      return { finished: transport.promise, terminate(name) { order.push(name); transport.resolve({ code: 143 }); } };
    },
    cleanup: () => settleOwnedScope({
      group,
      observe: () => (observed++ === 0 ? active : dead),
      stop: () => { order.push('scope-stop'); return { exitCode: 0 }; },
    }),
  });
  controller.abort(new Error(`launcher interrupted by ${name}`));
  const report = await result;
  assert.deepEqual(order, ['SIGTERM', 'scope-stop']);
  assert.equal(report.primary, `launcher interrupted by ${name}`);
  assert(report.scopeCleanup.cleanupVerified);
  assert.equal(report.scopeCleanup.observations.length, 2);
  checks.push(`launcher ${name} follows owned stop and terminal observation`);
}

{
  const failedObservation = { verified: false, systemd: { exitCode: 1 }, controlGroup: group, activeState: 'active' };
  const foreign = { ...active, controlGroup: '/foreign/test.scope' };
  for (const observation of [failedObservation, foreign]) {
    const report = await settleOwnedScope({ group, observe: () => observation, stop: () => assert.fail('scope was not owned') });
    assert.equal(report.cleanupVerified, false);
  }
  const report = await settleOwnedScope({
    group,
    observe: (() => { let first = true; return () => { const row = first ? active : dead; first = false; return row; }; })(),
    stop: () => ({ exitCode: 7, error: 'injected scope error' }),
  });
  assert.equal(report.cleanupVerified, false);
  assert.equal(report.stop.error, 'injected scope error');
  checks.push('unknown and foreign scopes are preserved and stop errors prevent green');
}

{
  const controller = new AbortController();
  const transport = deferred();
  const result = superviseOwnedLaunch({
    signal: controller.signal,
    start: () => ({ finished: transport.promise, terminate() { transport.resolve({ code: 143 }); } }),
    cleanup: async () => { throw new Error('injected observation error'); },
  });
  await delay(0);
  controller.abort(new Error('injected interruption'));
  const report = await result;
  assert.equal(report.primary, 'injected interruption');
  assert.equal(report.scopeCleanupError, 'injected observation error');
  checks.push('launcher preserves interruption and independent cleanup error');
}

{
  const controller = new AbortController();
  const transport = deferred();
  const order = [];
  const report = await superviseOwnedLaunch({
    signal: controller.signal,
    start(adopt) {
      adopt({ finished: transport.promise, terminate(name) { order.push(name); transport.resolve({ code: 143 }); } });
      throw new Error('injected log FD close after spawn');
    },
    cleanup: () => { order.push('scope-observed'); return { cleanupVerified: true }; },
  });
  assert.equal(report.launched, true);
  assert.equal(report.primary, 'injected log FD close after spawn');
  assert.deepEqual(order, ['SIGTERM', 'scope-observed']);
  assert.equal(report.scopeCleanup.cleanupVerified, true);
  checks.push('transport adopted before a post-spawn descriptor error still reaches scope cleanup');
}

{
  const controller = new AbortController();
  const never = deferred();
  const order = [];
  const report = await superviseOwnedLaunch({
    signal: controller.signal, transportMs: 5,
    start(adopt) {
      const transport = { finished: never.promise, terminate: name => order.push(name), detach: () => order.push('detach') };
      adopt(transport);
      return transport;
    },
    cleanup: () => { order.push('scope-observed'); return { cleanupVerified: false }; },
  });
  assert.match(report.primary, /scope launcher transport timed out/);
  assert.equal(report.launched, true);
  assert.equal(report.transportUnsettled, true);
  assert.equal(report.transportDetached, true);
  assert.deepEqual(order, ['SIGTERM', 'SIGKILL', 'scope-observed', 'detach']);
  assert.equal(report.scopeCleanup.cleanupVerified, false);
  checks.push('unsettled TERM and KILL transport is detached after bounded scope observation');
}

console.log(JSON.stringify({ status: 'passed', checks }, null, 2));
