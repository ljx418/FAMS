import assert from 'node:assert/strict';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';
import { verificationProfile, parseScope, verifyScopeIdentity, verifyScopeProfile,
  resourceFailure, persistScopeResult, superviseVerification, createDumpObserver, settleVerificationScope,
  parseCpuSet } from './mainline-owned-verification-scope.mjs';

const state = { ControlGroup: '/user.slice/user-1000.slice/user@1000.service/app.slice/own.scope',
  InvocationID: 'a'.repeat(32), MemoryMax: '4294967296', MemorySwapMax: '0',
  CPUQuotaPerSecUSec: '2s', TasksMax: '192', RuntimeMaxUSec: '5min' };
const counters = { pidsMax: 0, oom: 0, oomKill: 0, dumps: [], logBytes: [0, 0] };

async function controls(driverPath) {
  const passed = [];
  const check = async (name, action) => { await action(); passed.push(name); };
  await check('fixed profile accepts actual systemd representations; unknown values reject', () => {
    verifyScopeProfile(state);
    assert.equal(verificationProfile.tasks, 192);
    assert.equal(verificationProfile.transportMs, 305000);
    for (const [key, value] of [['TasksMax', '64'], ['TasksMax', '96'], ['TasksMax', 'infinity'],
      ['MemoryMax', '2147483648'], ['MemorySwapMax', 'infinity'],
      ['CPUQuotaPerSecUSec', '3s'], ['RuntimeMaxUSec', 'infinity']]) {
      assert.throws(() => verifyScopeProfile({ ...state, [key]: value }));
    }
  });
  await check('foreign group, changed or missing invocation cannot obtain stop ownership', () => {
    const expected = { group: state.ControlGroup, invocationId: state.InvocationID };
    assert.equal(verifyScopeIdentity(state, expected), state.InvocationID);
    let stops = 0;
    for (const wrong of [{ ...state, ControlGroup: '/production.service' },
      { ...state, InvocationID: 'b'.repeat(32) }, { ...state, InvocationID: '' }]) {
      assert.throws(() => { verifyScopeIdentity(wrong, expected); stops++; });
    }
    assert.equal(stops, 0);
    assert.throws(() => parseScope('InvocationID=a\nInvocationID=b\n'));
    assert.throws(() => parseScope('__proto__=x\n'));
    assert.deepEqual(parseCpuSet('0-1'), parseCpuSet('0,1'));
  });
  await check('first task, memory, dump and log event fails; historical dump does not', () => {
    assert.equal(resourceFailure(counters, counters), null);
    assert.equal(resourceFailure(counters, { ...counters, pidsMax: 1 }), 'TASK_LIMIT_REACHED');
    assert.equal(resourceFailure(counters, { ...counters, oom: 1 }), 'OWNED_MEMORY_EXHAUSTED');
    assert.equal(resourceFailure(counters, { ...counters, oomKill: 1 }), 'OWNED_MEMORY_EXHAUSTED');
    const old = { name: 'old-headless_shell.dmp', ino: '2', size: '20', mtimeNs: '10' };
    const before = { ...counters, dumps: [old] };
    assert.equal(resourceFailure(before, before), null);
    assert.equal(resourceFailure(before, { ...before, dumps: [{ ...old, size: '21' }] }), 'NEW_RELATED_HOST_DUMP_UNATTRIBUTED');
    assert.equal(resourceFailure(counters, { ...counters, dumps: [old] }), 'NEW_RELATED_HOST_DUMP_UNATTRIBUTED');
    assert.equal(resourceFailure(counters, { ...counters, logBytes: [8388609, 0] }), 'VERIFICATION_LOG_LIMIT');
    assert.equal(resourceFailure(counters, { ...counters, pidsMax: undefined }), 'RESOURCE_COUNTER_UNVERIFIED');
  });
  function fixture(overrides = {}) {
    const events = [];
    let resolve;
    const finished = new Promise(done => { resolve = done; });
    let reads = 0;
    return { events, execute: () => superviseVerification({
      signal: overrides.signal ?? new AbortController().signal, pollMs: 1, startupMs: 10, transportMs: 40,
      start(adopt) {
        events.push('spawn');
        const transport = { finished, terminate: signal => {
          events.push(signal);
          if (overrides.terminate) return overrides.terminate(signal, resolve);
          resolve({ code: 1, signal });
        } };
        adopt(transport); return transport;
      },
      async inspect() {
        events.push('inspect');
        if (overrides.inspect) return overrides.inspect(++reads);
        verifyScopeProfile(state);
        return { ready: true, finished: ++reads > 1,
          commandResult: { code: overrides.commandCode ?? 0, signal: null, error: null } };
      },
      async release(phase) {
        events.push('release:' + phase);
        if (overrides.release) return overrides.release(phase);
        if (phase === 'finish') resolve({ code: overrides.exitCode ?? 0, signal: null });
      },
      async cleanup() {
        events.push('cleanup');
        if (overrides.cleanup) return overrides.cleanup();
        return { cleanupVerified: overrides.cleanupVerified ?? true };
      },
    }) };
  }
  await check('success requires verified start gate, final observation, transport exit and cleanup', async () => {
    const f = fixture(); const result = await f.execute();
    assert.equal(result.status, 'passed');
    assert.equal(result.cleanupVerified, true);
    assert(f.events.indexOf('inspect') < f.events.indexOf('release:start'));
    assert(f.events.indexOf('release:finish') < f.events.indexOf('cleanup'));
  });
  await check('nonzero command and unknown cleanup cannot sign green', async () => {
    for (const option of [{ exitCode: 1 }, { commandCode: 7 }, { cleanupVerified: false },
      { cleanup: () => { throw Object.assign(new Error('read failed'), { code: 'EIO' }); } }]) {
      const result = await fixture(option).execute(); assert.equal(result.status, 'failed');
    }
  });
  await check('first resource or observation failure aborts only owned transport; no start gate', async () => {
    for (const failure of ['TASK_LIMIT_REACHED', 'OWNED_MEMORY_EXHAUSTED', 'NEW_RELATED_HOST_DUMP_UNATTRIBUTED']) {
      const f = fixture({ inspect: () => ({ failure }) }); const result = await f.execute();
      assert.equal(result.status, 'failed'); assert.equal(result.monitorError, failure);
      assert(f.events.includes('SIGTERM')); assert(!f.events.includes('release:start'));
    }
    const f = fixture({ inspect: () => { throw new Error('identity drift'); },
      cleanup: () => { verifyScopeIdentity({ ...state, InvocationID: 'b'.repeat(32) },
        { group: state.ControlGroup, invocationId: state.InvocationID }); } });
    const result = await f.execute();
    assert.equal(result.status, 'failed'); assert.equal(result.cleanupVerified, false);
    assert(result.scopeCleanupError); assert(!f.events.includes('release:start'));
  });
  await check('startup stall and total timeout terminate owned transport without success', async () => {
    for (const inspect of [() => ({ ready: false }), () => ({ ready: true, finished: false })]) {
      const f = fixture({ inspect }); const result = await f.execute();
      assert.equal(result.status, 'failed'); assert(f.events.includes('SIGTERM'));
      assert.equal(result.finalObserved, false);
    }
  });
  await check('already cancelled does not launch; cancellation after start remains failed', async () => {
    const abort = new AbortController(); abort.abort(new Error('cancelled'));
    const f = fixture({ signal: abort.signal }); const result = await f.execute();
    assert.equal(result.status, 'failed'); assert.equal(result.launched, false); assert(!f.events.includes('spawn'));
    const active = new AbortController();
    const g = fixture({ signal: active.signal, inspect: () => { active.abort(new Error('cancelled')); return { ready: false }; } });
    assert.equal((await g.execute()).status, 'failed'); assert(g.events.includes('SIGTERM'));
  });
  await check('persistence failure keeps primary and cannot return passed', () => {
    const value = persistScopeResult({ status: 'passed', primary: 'ORIGINAL_FAILURE', cleanupVerified: false },
      () => { throw Object.assign(new Error('disk error'), { code: 'EIO' }); });
    assert.equal(value.status, 'failed'); assert.equal(value.primary, 'ORIGINAL_FAILURE'); assert.equal(value.persistenceError, 'EIO');
  });
  await check('TERM grace is independent of the aborted signal; no immediate KILL or lost exit proof', async () => {
    const f = fixture({ inspect: () => ({ failure: 'TASK_LIMIT_REACHED' }),
      terminate: (signal, done) => {
        assert.equal(signal, 'SIGTERM');
        setTimeout(() => done({ code: 143, signal: null }), 25);
      } });
    const result = await f.execute();
    assert.equal(result.status, 'failed');
    assert.equal(result.transportResult.code, 143);
    assert.equal(result.transportUnsettled, false);
    assert(!f.events.includes('SIGKILL'));
  });
  await check('drift cleanup retains structured residue and never stops a reused invocation', async () => {
    const expected = { unit: 'own.scope', controlGroup: state.ControlGroup, invocationId: state.InvocationID };
    let stops = 0;
    const changed = { ...state, InvocationID: 'b'.repeat(32) };
    const result = await settleVerificationScope({ observe: async () => changed,
      stop: async () => { stops++; return { exitCode: 0 }; }, groupAbsent: () => false, expected });
    assert.equal(stops, 0); assert.equal(result.cleanupVerified, false);
    assert.equal(result.residueSuspected, true); assert.equal(result.stopAttempted, false);
    assert.deepEqual(result.expected, expected); assert.deepEqual(result.observed, changed);
    const unknown = await settleVerificationScope({ observe: async () => { throw Object.assign(new Error('no read'), { code: 'EIO' }); },
      stop: async () => { stops++; }, groupAbsent: () => { throw new Error('unknown'); }, expected });
    assert.equal(unknown.groupAbsent, null); assert.equal(unknown.failure, 'EIO'); assert.equal(stops, 0);
  });
  await check('dump observer ignores unrelated count, bounds matching metadata and caches intermediate polls', () => {
    let clock = 0, stats = 0;
    const names = Array.from({ length: 600 }, (_, i) => 'foreign-' + i + '.dmp');
    const observer = createDumpObserver({ now: () => clock, list: () => names,
      stat: () => { stats++; return { ino: '1', size: '10', mtimeNs: '1' }; } });
    assert.deepEqual(observer.sample(), []); assert.equal(stats, 0);
    names.push('wsl-crash-1-1-_own_headless_shell-5.dmp');
    assert.deepEqual(observer.sample(), []); assert.equal(observer.statistics().cacheHits, 1);
    assert.equal(observer.sample(true).length, 1); assert.equal(stats, 1);
    clock = 2001; observer.sample(); assert.equal(stats, 2);
    const tooMany = createDumpObserver({ list: () => Array.from({ length: 513 }, (_, i) => 'wsl-crash-' + i + '-headless_shell-5.dmp'),
      stat: () => ({ ino: '1', size: '0', mtimeNs: '0' }) });
    assert.throws(() => tooMany.sample(), error => error.code === 'DUMP_RELATED_LIMIT');
  });
  await check('toolchain Node and unshare dumps are observed without claiming ownership or reading payloads', () => {
    const names = ['wsl-crash-1796208465-1-_usr_bin_node-11.dmp'];
    let metadataReads = 0;
    const observer = createDumpObserver({ list: () => names,
      stat: () => { metadataReads++; return { ino: '1', size: '10', mtimeNs: '1' }; } });
    const baseline = { ...counters, dumps: observer.sample() };
    assert.equal(baseline.dumps.length, 1);
    assert.equal(resourceFailure(baseline, baseline), null);
    names.push('wsl-crash-1796208466-4067918-_usr_bin_unshare-11.dmp');
    const observed = observer.sample(true);
    assert.equal(observed.length, 2);
    assert.equal(resourceFailure(baseline, { ...counters, dumps: observed }), 'NEW_RELATED_HOST_DUMP_UNATTRIBUTED');
    names.push('wsl-crash-1796208467-2-_usr_bin_unrelated-11.dmp');
    assert.equal(observer.sample(true).length, 2);
    assert.equal(metadataReads, 5);
  });
  if (driverPath) await check('resume receipt rejects failed supervision despite successful child status', async () => {
    const { supervisedStatus, parseNativeResult } = await import(pathToFileURL(driverPath));
    const result = { status: 'CODE_INSTALLED_SELF_CHECK_VERIFIED' };
    const scope = { status: 'passed', transportResult: { code: 0 }, cleanupVerified: true,
      supervisedCommandResult: { code: 0, signal: null, error: null } };
    assert.equal(supervisedStatus(result, scope), result.status);
    for (const wrong of [{ ...scope, status: 'failed' }, { ...scope, cleanupVerified: false },
      { ...scope, transportResult: { code: 1 } }, { ...scope, supervisedCommandResult: { code: 7 } }, null]) {
      assert.equal(supervisedStatus(result, wrong), 'RESOURCE_SUPERVISION_FAILED');
    }
    assert.equal(supervisedStatus(result, scope, { code: 'EIO' }), 'FINALIZATION_PENDING');
    assert.equal(supervisedStatus(null, scope), 'OUTPUT_PARSE_PENDING');
    const native = { schemaVersion: 'fams.native.maintenance.result.v1', status: 'CODE_INSTALLED_SELF_CHECK_VERIFIED' };
    const framed = parseNativeResult('warning\n{"progress":"metadata"}\n' + JSON.stringify(native, null, 2) + '\n');
    assert.deepEqual(framed.value, native); assert.equal(framed.noiseLines, 2);
    assert.equal(parseNativeResult(JSON.stringify(native) + '\ntrailing partial').value, null);
    assert.equal(parseNativeResult(JSON.stringify({ schemaVersion: 'wrong' })).value, null);
    assert.equal(parseNativeResult('{broken').value, null);
  });
  console.log(JSON.stringify({ status: 'passed', count: passed.length, passed,
    browserStarted: false, realSystemdCalls: 0, networkRequests: 0, databaseAccess: false }));
}

if (['--smoke-child', '--smoke-child-fail', '--smoke-child-wait'].includes(process.argv[2])) {
  assert.equal(process.env.NODE_OPTIONS, '--max-old-space-size=2048 --v8-pool-size=1');
  assert.equal(process.env.UV_THREADPOOL_SIZE, '2');
  assert.equal(process.env.GOMAXPROCS, '2');
  const affinity = fs.readFileSync('/proc/self/status', 'utf8').match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1];
  assert(affinity);
  console.log(JSON.stringify({ status: 'node_only_smoke', pid: process.pid, affinity, browserStarted: false, databaseAccess: false }));
  if (process.argv[2] === '--smoke-child-fail') process.exitCode = 7;
  if (process.argv[2] === '--smoke-child-wait') await new Promise(resolve => setTimeout(resolve, 30000));
} else {
  assert.equal(process.argv[2], '--pure-controls');
  await controls(process.argv[3]);
}
