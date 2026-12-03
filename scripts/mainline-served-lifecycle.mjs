import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { constants } from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { setMaxListeners } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';

export const bodyLimit = 32 * 1024 * 1024;
export const toolchainPin = Object.freeze({
  root: '/home/administrator/.local/share/fams-research/imports/fip-two-strategy-toolchain',
  manifestSha256: '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417',
});
export const servedChromiumArgs = Object.freeze([
  '--no-proxy-server', '--no-zygote', '--single-process', '--in-process-gpu',
  '--num-raster-threads=1', '--disable-audio-output', '--disable-dev-shm-usage', '--disable-background-networking',
]);

export async function within(action, ms, label, signal) {
  signal?.throwIfAborted();
  let timer, abort;
  try {
    return await Promise.race([
      Promise.resolve().then(() => {
        signal?.throwIfAborted();
        return action();
      }),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(Object.assign(new Error(`${label} timed out`), { name: 'TimeoutError' })), ms);
        abort = () => reject(signal.reason);
        signal?.addEventListener('abort', abort, { once: true });
      }),
    ]);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

export function ownedBrowserServer(server, { ordered = false } = {}) {
  const child = server.process();
  const confirmExit = () => {
    if (child.exitCode === null && child.signalCode === null) throw new Error('owned browser process exit unconfirmed');
  };
  if (ordered) return {
    endpoint: server.wsEndpoint(),
    async close() {
      await server.close();
      if (child.exitCode === null && child.signalCode === null)
        throw Object.assign(new Error('owned browser exit unconfirmed'), { code: 'BROWSER_EXIT_UNCONFIRMED' });
      if (child.exitCode !== 0 || child.signalCode !== null)
        throw Object.assign(new Error('owned browser exited abnormally'), { code: 'BROWSER_ABNORMAL_EXIT' });
    },
    async forceClose() {
      const needsKill = child.exitCode === null && child.signalCode === null;
      if (needsKill) await server.kill();
      confirmExit();
      return needsKill ? 'kill' : 'already-exited';
    },
  };
  return {
    endpoint: server.wsEndpoint(),
    async close() {
      try {
        await within(() => server.close(), 1250, 'owned browser graceful close');
        confirmExit();
      } catch (error) {
        try {
          await within(() => server.kill(), 1500, 'owned browser fallback close');
          confirmExit();
        } catch {
          throw Object.assign(new Error('owned browser exit unconfirmed after fallback'), { cause: error });
        }
        throw Object.assign(new Error('owned browser required fallback close'), { ownedExitConfirmed: true, cause: error });
      }
    },
  };
}

// Intake owns its page. Keep protocol commands behind the journey signal, even
// when a Playwright operation completes after the waiting test has timed out.
export function guardIntakePage(page, { signal, track }) {
  const wrapped = new WeakMap();
  const original = new WeakMap();
  const routeHandlers = new WeakMap();
  function guard(value) {
    if (value instanceof Promise) return track(value).then(result => {
      signal.throwIfAborted();
      return guard(result);
    });
    if (Array.isArray(value)) return value.map(guard);
    if (!value || typeof value !== 'object' || ArrayBuffer.isView(value) ||
        [Object.prototype, null].includes(Object.getPrototypeOf(value))) return value;
    if (wrapped.has(value)) return wrapped.get(value);
    const proxy = new Proxy(value, {
      get(target, key) {
        const member = Reflect.get(target, key, target);
        if (typeof member !== 'function') return guard(member);
        return (...args) => {
          signal.throwIfAborted();
          if (key === 'route' && typeof args[1] === 'function') {
            const handler = args[1];
            if (!routeHandlers.has(handler)) routeHandlers.set(handler, async (route, request) => {
              if (signal.aborted) return;
              try { return await handler(guard(route), guard(request)); }
              catch (error) { if (!signal.aborted) throw error; }
            });
            args[1] = routeHandlers.get(handler);
          }
          if (key === 'unroute' && routeHandlers.has(args[1])) args[1] = routeHandlers.get(args[1]);
          // These options carry Playwright handles inside an otherwise plain record.
          for (const field of key === 'filter' ? ['has', 'hasNot'] : key === 'fulfill' ? ['response'] : []) {
            if (original.has(args[0]?.[field])) args[0] = { ...args[0], [field]: original.get(args[0][field]) };
          }
          return guard(Reflect.apply(member, target, args.map(arg => original.get(arg) ?? arg)));
        };
      },
    });
    wrapped.set(value, proxy);
    original.set(proxy, value);
    return proxy;
  }
  return guard(page);
}

export async function intakeJourneyStep(life, id, work, { restore, timeoutMs = 90000 } = {}) {
  if (life.signal.aborted) return { id, status: 'blocked', error: 'Prior intake step failed' };
  try {
    await life.run(id, async () => {
      await work();
      life.signal.throwIfAborted();
      await restore?.();
    }, timeoutMs);
    return { id, status: 'passed' };
  } catch (error) {
    const primary = life.primary ?? error;
    return { id, status: 'failed', error: String(primary), stack: primary.stack };
  }
}

export function intakeBrowserOutcome(cleanup, process, stderrWritten) {
  return {
    browserClosed: cleanup.length === 4 && cleanup.every(slot => slot.status === 'passed')
      && process?.exit?.code === 0 && process.exit.signal === null && process.persistenceErrors.length === 0,
    stderrCoverage: process?.stderr?.attachedAfterLaunch && stderrWritten ? 'observed_after_attach_prefix_unknown' : 'unknown',
  };
}

const intakeTemplateHeaders = Object.freeze({
  holdings: '代码,市场,币种,持有份额,可卖数量,冻结数量,成本金额',
  cash: '可用金额,冻结金额,在途金额,币种',
  account: '账户ID,账户渠道,币种',
  orders: '外部委托ID,持仓ID,代码,市场,币种,方向,数量,委托金额,委托状态',
});

export async function verifyIntakeTemplate({ section, signal, waitForDownload, click, read }) {
  assert(Object.hasOwn(intakeTemplateHeaders, section), 'Unknown intake template');
  signal.throwIfAborted();
  const pending = waitForDownload();
  void pending.catch(() => {});
  await click();
  const download = await pending;
  signal.throwIfAborted();
  assert.equal(download.suggestedFilename(), `fams-account-${section}.csv`);
  const file = `/work/synthetic-template-${section}.csv`;
  await download.saveAs(file);
  signal.throwIfAborted();
  assert.equal(read(file), '\uFEFF' + intakeTemplateHeaders[section] + '\r\n');
  await download.delete();
}

export function servedProgress(directory, { run, signal }) {
  const file = path.join(directory, 'served-progress.jsonl');
  let sequence = 0;
  return phase => run('evidence:' + phase, () => within(() => {
    const line = JSON.stringify({ sequence: ++sequence, phase }) + '\n';
    const flag = constants.O_WRONLY | constants.O_APPEND | constants.O_CREAT | constants.O_NOFOLLOW |
      (sequence === 1 ? constants.O_EXCL : 0);
    return fs.appendFile(file, line, { flag, mode: 0o600, signal, flush: true });
  }, 3000, 'served progress write', signal));
}

export function servedLifecycle({ journeyMs, closeMs, ordered = false, onLateFallback }) {
  const controller = new AbortController();
  const { signal } = controller;
  // Route handlers overlap and each removes its listener when it settles.
  setMaxListeners(0, signal);
  const slots = [];
  const cleanup = [];
  let primary = null;
  let diagnostic = null;
  let finishing;
  let cleanupDeadline;
  let finalized = false;
  const failure = (step, error) => {
    const code = error?.code;
    const kind = ['EIO', 'ENOSPC', 'EACCES', 'EPERM', 'EROFS', 'EEXIST'].includes(code) ? code :
      code === 'ERR_ASSERTION' ? 'assertion' :
      error?.name === 'TimeoutError' ? 'timeout' :
      typeof code === 'string' && /^(SERVED_[A-Z_]+|RESPONSE_LIMIT)$/.test(code) ? code :
      error?.name === 'TargetClosedError' ? 'target_closed' :
      error?.name === 'SyntaxError' ? 'parse' : 'action_error';
    return { step, kind };
  };
  const stop = error => {
    primary ??= error ?? null;
    clearTimeout(timer);
    controller.abort(error ?? new Error('served journey complete'));
  };
  const active = new Map();
  const inFlight = new Set();
  function track(work) {
    inFlight.add(work);
    const settled = () => { inFlight.delete(work); };
    void work.then(settled, settled);
    return work;
  }
  const timer = setTimeout(() => {
    const error = Object.assign(new Error('served journey deadline reached'), { name: 'TimeoutError' });
    diagnostic ??= { ...failure([...active.values()].at(-1) ?? 'journey', error),
      active: [...new Set(active.values())].slice(-12) };
    stop(error);
  }, journeyMs);
  function fail(step, error) {
    if (!signal.aborted) {
      diagnostic = failure(step, error);
      stop(error);
    }
  }
  async function run(step, action, timeoutMs = journeyMs) {
    signal.throwIfAborted();
    const key = Symbol();
    active.set(key, step);
    let abort;
    try {
      if (ordered) {
        const work = track(Promise.resolve().then(() => {
          signal.throwIfAborted();
          return action();
        }));
        return await within(() => work, timeoutMs, step, signal);
      }
      return await Promise.race([Promise.resolve().then(() => {
        signal.throwIfAborted();
        return action();
      }), new Promise((_, reject) => {
        abort = () => reject(signal.reason);
        signal.addEventListener('abort', abort, { once: true });
      })]);
    } catch (error) {
      fail(step, error);
      throw primary ?? error;
    } finally {
      active.delete(key);
      if (abort) signal.removeEventListener('abort', abort);
    }
  }
  const remaining = () => Math.max(0, cleanupDeadline - performance.now());
  function close(slot) {
    if (!slot.handle) return;
    const budget = cleanupDeadline === undefined ? closeMs : Math.max(1, remaining());
    slot.closing ??= within(() => slot.handle.close(), budget, `${slot.step} close`).then(
      () => { if (!finalized) slot.receipt.status = 'passed'; },
      error => {
        if (!finalized) Object.assign(slot.receipt, { status: 'failed', closeError: error.message,
          closeKind: failure(slot.step, error).kind, ...(error?.ownedExitConfirmed ? { ownedExitConfirmed: true } : {}) });
      },
    );
    return slot.closing;
  }
  async function release(handle) {
    const slot = slots.find(candidate => candidate.handle === handle);
    assert(slot && handle, 'Only a resource acquired by this journey can be released');
    if (ordered) await finish();
    else await close(slot);
    return slot.receipt;
  }
  function acquire(step, open) {
    signal.throwIfAborted();
    const receipt = { step, acquisition: 'pending', status: 'awaiting_handle' };
    const slot = { step, receipt };
    slots.push(slot);
    cleanup.push(receipt);
    slot.opening = Promise.resolve().then(() => {
      signal.throwIfAborted();
      return open();
    }).then(handle => {
      slot.handle = handle;
      if (!finalized && (!ordered || !finishing)) {
        receipt.acquisition = signal.aborted ? 'late' : 'opened';
        receipt.status = 'open';
      }
      if (finishing) {
        if (!ordered) void close(slot);
        // An owner arriving after the receipt still has to be contained.
        else if (slots[0] === slot) void forceOwner(slot, closeMs, false);
      }
      return handle;
    }, error => {
      if (!finalized && (!ordered || !finishing)) {
        receipt.acquisition = 'rejected';
        receipt.acquireError = error.message;
        receipt.acquireKind = failure(step, error).kind;
        receipt.status = 'no_handle_returned';
      }
      throw error;
    });
    void slot.opening.catch(() => {});
    return run(step, () => slot.opening);
  }
  function forceOwner(slot, budget, record) {
    if (!slot?.handle) return;
    slot.fallback ??= (async () => {
      const observation = { status: 'started', startedAt: new Date().toISOString() };
      if (record) slot.receipt.fallback = observation;
      try {
        const action = await within(() => slot.handle.forceClose(), budget, 'owned browser fallback');
        Object.assign(observation, { status: 'passed', action, ownedExitConfirmed: true });
      } catch (error) {
        Object.assign(observation, { status: 'failed', kind: failure(slot.step, error).kind });
      } finally {
        observation.finishedAt = new Date().toISOString();
        if (!record) {
          try { onLateFallback?.(observation); }
          catch { console.error('Late browser fallback evidence could not be persisted'); }
        }
      }
    })();
    return slot.fallback;
  }
  async function finishOrdered() {
    // Reserve part of the one deadline for owner fallback if protocol close stalls.
    const gracefulDeadline = cleanupDeadline - Math.min(1500, Math.floor(closeMs / 3));
    const owner = slots[0];
    let blocked = inFlight.size > 0 || slots.some(slot => slot.receipt.acquisition === 'pending' || slot.receipt.acquisition === 'late');
    for (const slot of [...slots].reverse()) {
      const receipt = slot.receipt;
      if (!slot.handle && receipt.acquisition === 'rejected') continue;
      const allowance = gracefulDeadline - performance.now();
      if (blocked || allowance < 1) {
        blocked = true;
        Object.assign(receipt, { status: 'failed', closeKind: 'unknown',
          closeError: 'protocol close skipped because work, acquisition or prior cleanup is unsettled' });
        continue;
      }
      receipt.closeStartedAt = new Date().toISOString();
      try {
        await within(() => slot.handle.close(), allowance, slot.step + ' close');
        receipt.status = 'passed';
      } catch (error) {
        blocked = true;
        const kind = failure(slot.step, error).kind;
        Object.assign(receipt, { status: 'failed', closeKind: kind, closeError: error.name,
          closeCode: /^[A-Z][A-Z0-9_]{1,79}$/.test(error.code ?? '') ? error.code : null,
          protocolOutcome: kind === 'timeout' ? 'unknown' : 'rejected' });
      } finally { receipt.closeFinishedAt = new Date().toISOString(); }
    }
    if (blocked && owner?.handle) await forceOwner(owner, Math.max(1, remaining()), true);
    finalized = true;
  }
  function finish() {
    if (finishing) return finishing;
    stop();
    cleanupDeadline = performance.now() + closeMs;
    if (ordered) {
      finishing = finishOrdered();
      return finishing;
    }
    const [parent, ...children] = slots;
    const settle = slot => slot.opening.then(() => close(slot), () => {});
    finishing = (async () => {
      // Keep the owning browser close independent of stalled child transport.
      const childCleanup = Promise.all(children.reverse().map(settle));
      try { await within(() => childCleanup, Math.max(1, remaining() / 2), 'child cleanup'); } catch {}
      const allCleanup = Promise.all([childCleanup, parent && settle(parent)]);
      try { await within(() => allCleanup, Math.max(1, remaining()), 'resource cleanup'); } catch {}
      finalized = true;
      for (const { receipt } of slots) {
        if (receipt.status === 'awaiting_handle') receipt.waitError = 'acquisition cleanup deadline reached';
        if (receipt.status === 'open') Object.assign(receipt, { status: 'failed', closeError: 'cleanup deadline reached' });
      }
    })();
    return finishing;
  }
  return { signal, stop, fail, run, acquire, release, finish, waitForLate: finish, cleanup, ...(ordered ? { track } : {}),
    get primary() { return primary; }, get diagnostic() { return diagnostic; } };
}

// DevTools reports chunk lengths without sending the chunk bytes to Node.
// Retrieve a complete body only after this counter sees a bounded terminal event.
export function responseBudget({ limit = bodyLimit, ms, signal, onFailure }) {
  let resolve, reject;
  let active = true;
  let size = 0;
  const finished = new Promise((yes, no) => { resolve = yes; reject = no; });
  void finished.catch(() => {});
  const fail = (error, notify = true) => {
    if (!active) return;
    active = false;
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
    reject(error);
    if (notify) onFailure(error);
  };
  const abort = () => fail(signal.reason, false);
  const timer = setTimeout(() => fail(new Error('response stream deadline reached')), ms);
  if (signal?.aborted) abort();
  else signal?.addEventListener('abort', abort, { once: true });
  return {
    finished,
    acceptLength(length) {
      if (length === undefined) return true;
      if (/^\d+$/.test(length) && Number(length) <= limit) return true;
      fail(new Error('response Content-Length is invalid or exceeds the byte bound'));
      return false;
    },
    chunk(decodedBytes) {
      if (!active) return;
      if (!Number.isSafeInteger(decodedBytes) || decodedBytes < 0 || decodedBytes > limit - size) {
        fail(new Error('response stream exceeds the decoded byte bound'));
        return;
      }
      size += decodedBytes;
    },
    end() {
      if (!active) return;
      active = false;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      resolve(size);
    },
    fail,
  };
}

export async function verifyBrowserToolchain(pin, signal) {
  assert.deepEqual(pin, toolchainPin, 'browser toolchain pin mismatch');
  const { root, manifestSha256 } = pin;
  const readFile = file => fs.readFile(file, { signal });
  const manifestPath = `${root}/SHA256SUMS`;
  assert.equal(await fs.realpath(manifestPath), manifestPath);
  const manifest = await readFile(manifestPath);
  assert.equal(createHash('sha256').update(manifest).digest('hex'), manifestSha256);
  const expected = new Map();
  for (const line of manifest.toString('utf8').split('\n')) {
    const match = /^([a-f0-9]{64})  (dependencies\/(?:browser|playwright-core)\/.+)$/.exec(line);
    if (!match) continue;
    const [, sha256, relative] = match;
    assert.equal(path.posix.normalize(relative), relative);
    assert(!expected.has(relative), 'duplicate browser manifest path');
    expected.set(relative, sha256);
  }
  for (const required of ['dependencies/browser/headless_shell', 'dependencies/playwright-core/index.mjs']) assert(expected.has(required));
  const identities = [];
  async function verifyDirectory(relative) {
    signal?.throwIfAborted();
    const directory = `${root}/${relative}`;
    assert.equal(await fs.realpath(directory), directory);
    for (const entry of await fs.readdir(directory, { withFileTypes: true })) {
      const name = `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        await verifyDirectory(name);
        continue;
      }
      assert(entry.isFile() && expected.has(name), `unsealed browser dependency: ${name}`);
      const file = await fs.open(`${root}/${name}`, 'r');
      const digest = createHash('sha256');
      try {
        const stream = file.createReadStream({ signal, autoClose: false });
        for await (const bytes of stream) digest.update(bytes);
      } finally { await file.close(); }
      const sha256 = digest.digest('hex');
      assert.equal(sha256, expected.get(name), `browser dependency changed: ${name}`);
      expected.delete(name);
      identities.push({ path: name, sha256 });
    }
  }
  await verifyDirectory('dependencies/browser');
  await verifyDirectory('dependencies/playwright-core');
  assert.equal(expected.size, 0, 'missing sealed browser dependency');
  identities.sort((a, b) => a.path.localeCompare(b.path));
  return { ...pin, fileCount: identities.length, filesSha256: createHash('sha256').update(JSON.stringify(identities)).digest('hex') };
}

export async function settleOwnedScope({ observe, stop, group }) {
  const observations = [await observe()];
  const initial = observations[0];
  let stopResult = null;
  if (!initial.verified && initial.systemd.exitCode === 0 && !initial.systemd.error && group && initial.controlGroup === group
    && ['active', 'activating', 'deactivating'].includes(initial.activeState)) {
    try { stopResult = await stop(); }
    catch (error) { stopResult = { exitCode: null, error: error.message }; }
  }
  if (!initial.verified) {
    await delay(250);
    observations.push(await observe());
  }
  const cleanupVerified = observations.at(-1).verified && (!stopResult || stopResult.exitCode === 0 && !stopResult.error);
  return { observations, stop: stopResult, cleanupVerified };
}

export async function superviseOwnedLaunch({ start, signal, cleanup, transportMs = 127_000 }) {
  let transport, transportResult, primary, transportCleanupError, scopeCleanup, scopeCleanupError;
  let transportUnsettled = false, transportDetached = false;
  const adopt = candidate => {
    assert(candidate && candidate.finished && typeof candidate.terminate === 'function', 'invalid owned transport');
    assert(!transport || candidate === transport, 'owned transport changed during launch');
    transport = candidate;
    void transport.finished.catch(() => {});
  };
  try {
    signal.throwIfAborted();
    const started = start(adopt);
    if (started) adopt(started);
    assert(transport, 'launch did not return or adopt a transport');
    transportResult = await within(() => transport.finished, transportMs, 'scope launcher transport', signal);
  } catch (error) {
    primary = error.message;
    if (transport) {
      try {
        transport.terminate('SIGTERM');
        transportResult = await within(() => transport.finished, 2000, 'interrupted launcher transport');
      } catch (cleanupError) {
        transportCleanupError = cleanupError.message;
        try { transport.terminate('SIGKILL'); }
        catch (killError) { transportCleanupError += `; signal: ${killError.message}`; }
        try { transportResult = await within(() => transport.finished, 1000, 'killed launcher transport'); }
        catch (killError) {
          transportCleanupError += `; ${killError.message}`;
          transportUnsettled = true;
        }
      }
    }
  } finally {
    if (transport) {
      try { scopeCleanup = await cleanup(); }
      catch (error) { scopeCleanupError = error.message; }
      if (transportUnsettled && transport.detach) {
        try { transport.detach(); transportDetached = true; }
        catch (error) { transportCleanupError += `; detach: ${error.message}`; }
      }
    }
  }
  return { launched: Boolean(transport), transportResult, primary, transportCleanupError, scopeCleanup, scopeCleanupError,
    transportUnsettled, transportDetached };
}
