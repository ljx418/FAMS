import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { superviseOwnedLaunch } from './mainline-served-lifecycle.mjs';

const self = fileURLToPath(import.meta.url);
const native = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
const privateRoot = '/home/administrator/.local/share/fams-platform';
const dumpRoot = '/mnt/c/Users/Administrator/AppData/Local/Temp/wsl-crashes';
const sha = value => createHash('sha256').update(value).digest('hex');
const fault = code => Object.assign(new Error(code), { code });
const properties = ['LoadState', 'ActiveState', 'SubState', 'ControlGroup', 'InvocationID',
  'MemoryMax', 'MemorySwapMax', 'CPUQuotaPerSecUSec', 'TasksMax', 'RuntimeMaxUSec'];
export const verificationProfile = Object.freeze({ memoryBytes: 4294967296, swapBytes: 0,
  cpuPercent: 200, tasks: 192, runtimeSeconds: 300, transportMs: 305000 });
export const twoPageDeltaRequest = Object.freeze({
  entry: '--owned-two-page-served-delta',
  followupEntry: '--owned-two-page-served-delta-metric-followup',
  sourceEntry: '--owned-two-page-served-delta-source-followup',
  file: 'two-page-served-delta-request.json',
  sourceRequestSha: '70fc81962ddf37c34e872c0fb7bbec211709efdd87f244313a9c6905f71fa846',
  observation: '/mnt/c/Users/Administrator/AppData/Local/FAMS/native-publication-recovery/' +
    'observation-frontend-install-mainline-front-two-page-20261203',
});

function read(file, limit = 1024 * 1024) {
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    assert(stat.isFile() && stat.size <= limit, 'technical file outside read bound');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
function write(file, value) {
  const fd = fs.openSync(file, 'wx', 0o600);
  try { fs.writeFileSync(fd, JSON.stringify(value) + '\n'); fs.fsyncSync(fd); }
  finally { fs.closeSync(fd); }
}
const json = file => JSON.parse(read(file));
const exists = file => Boolean(fs.lstatSync(file, { throwIfNoEntry: false }));
const seconds = text => {
  const match = /^(\d+)(us|ms|s|min)?$/.exec(text ?? '');
  return match ? Number(match[1]) * ({ us: 0.000001, ms: 0.001, s: 1, min: 60 }[match[2] ?? 'us']) : NaN;
};

export function parseScope(text) {
  const result = {};
  for (const line of text.split('\n').filter(Boolean)) {
    const split = line.indexOf('=');
    assert(split > 0 && /^[A-Za-z][A-Za-z0-9]*$/.test(line.slice(0, split)) &&
      !Object.hasOwn(result, line.slice(0, split)), 'ambiguous systemd identity');
    result[line.slice(0, split)] = line.slice(split + 1);
  }
  return result;
}
export function parseCpuSet(text) {
  assert(typeof text === 'string' && /^[0-9,-]+$/.test(text));
  const values = [];
  for (const range of text.split(',')) {
    const [first, last = first] = range.split('-').map(Number);
    assert(Number.isSafeInteger(first) && Number.isSafeInteger(last) && first >= 0 && last >= first && last - first < 4096);
    for (let cpu = first; cpu <= last; cpu++) values.push(cpu);
    assert(values.length <= 4096);
  }
  return [...new Set(values)].sort((a, b) => a - b);
}
export function verifyScopeIdentity(state, expected) {
  assert.equal(state.ControlGroup, expected.group, 'foreign or reused control group');
  assert.match(state.InvocationID ?? '', /^[a-f0-9]{32}$/, 'missing invocation identity');
  if (expected.invocationId) assert.equal(state.InvocationID, expected.invocationId, 'invocation changed');
  return state.InvocationID;
}
export function verifyScopeProfile(state) {
  assert.equal(state.MemoryMax, String(verificationProfile.memoryBytes));
  assert.equal(state.MemorySwapMax, '0');
  assert.equal(seconds(state.CPUQuotaPerSecUSec), 2);
  assert.equal(state.TasksMax, String(verificationProfile.tasks));
  assert.equal(seconds(state.RuntimeMaxUSec), 300);
}
export function resourceFailure(before, after) {
  for (const key of ['pidsMax', 'oom', 'oomKill']) {
    if (!Number.isSafeInteger(after[key]) || after[key] < before[key]) return 'RESOURCE_COUNTER_UNVERIFIED';
    if (after[key] > before[key]) return key === 'pidsMax' ? 'TASK_LIMIT_REACHED' : 'OWNED_MEMORY_EXHAUSTED';
  }
  for (const key of ['memoryMaxEvents', 'memoryHighEvents']) {
    if (!Object.hasOwn(before, key)) continue;
    if (!Number.isSafeInteger(after[key]) || after[key] < before[key]) return 'RESOURCE_COUNTER_UNVERIFIED';
    if (after[key] > before[key]) return 'OWNED_MEMORY_LIMIT_EVENT';
  }
  if (after.dumps.some(item => !before.dumps.some(old => JSON.stringify(old) === JSON.stringify(item)))) {
    return 'NEW_RELATED_HOST_DUMP_UNATTRIBUTED';
  }
  if (after.logBytes.some(size => size > 8 * 1024 * 1024)) return 'VERIFICATION_LOG_LIMIT';
  return null;
}

export function persistScopeResult(result, save) {
  try { save(result); }
  catch (error) { result.status = 'failed'; result.persistenceError = error.code ?? error.name; }
  return result;
}

export function createDumpObserver({ list, stat, now = () => performance.now(), intervalMs = 2000 }) {
  let cached, last = -Infinity;
  let scans = 0, cacheHits = 0;
  return {
    sample(force = false) {
      if (!force && cached && now() - last < intervalMs) { cacheHits++; return cached; }
      const started = now();
      const entries = [];
      let examined = 0;
      for (const name of list()) {
        if (++examined > 4096 || now() - started > 2000) throw fault('DUMP_SCAN_UNVERIFIED');
        if (!/^wsl-crash-.*(?:headless_shell.*|_usr_bin_(?:node|unshare)-\d+)\.dmp$/.test(name)) continue;
        if (entries.length >= 512) throw fault('DUMP_RELATED_LIMIT');
        entries.push({ name, ...stat(name) });
      }
      cached = entries.sort((a, b) => a.name.localeCompare(b.name));
      last = now(); scans++;
      return cached;
    },
    statistics: () => ({ scans, cacheHits, intervalMs }),
  };
}

export async function settleVerificationScope({ observe, stop, groupAbsent, expected, initialObservation = null,
  waitMs = 6000 }) {
  let observed = initialObservation, stopped = false, stopAttempted = false, stopExitCode = null;
  const owned = state => verifyScopeIdentity(state, { group: expected.controlGroup, invocationId: expected.invocationId });
  try {
    observed = await observe();
    if (observed.ControlGroup) {
      if (!expected.invocationId) throw fault('UNBOUND_SCOPE_CLEANUP_REFUSED');
      owned(observed);
      stopAttempted = true;
      const result = await stop();
      stopExitCode = result.exitCode;
      if (stopExitCode !== 0) throw fault('OWNED_SCOPE_STOP_FAILED');
      stopped = true;
    }
    const deadline = performance.now() + waitMs;
    let absent = false;
    do {
      observed = await observe();
      if (observed.ControlGroup) owned(observed);
      else if (observed.InvocationID && observed.InvocationID !== expected.invocationId) throw fault('REUSED_SCOPE_CLEANUP_REFUSED');
      absent = groupAbsent();
      if (absent && !observed.ControlGroup && ['inactive', 'failed'].includes(observed.ActiveState)) break;
      await delay(100);
    } while (performance.now() < deadline);
    const cleanupVerified = absent && !observed.ControlGroup && ['inactive', 'failed'].includes(observed.ActiveState);
    return { cleanupVerified, stopped, stopAttempted, stopExitCode, finalState: observed.ActiveState,
      groupAbsent: absent, residueSuspected: !cleanupVerified };
  } catch (error) {
    let absent = null;
    try { absent = groupAbsent(); } catch { /* Unknown is not absence. */ }
    return { cleanupVerified: false, stopped, stopAttempted, stopExitCode, groupAbsent: absent,
      residueSuspected: true, failure: error.code ?? error.name, expected, observed,
      originalRuntimeLimitSeconds: verificationProfile.runtimeSeconds };
  }
}

// The child holds its scope alive after command exit, so final counters cannot disappear before inspection.
async function scopedChild(configFile, expectedSha) {
  assert.equal(sha(read(configFile)), expectedSha);
  const config = json(configFile);
  assert.equal(fs.realpathSync(config.out), config.out);
  const ownGroup = read('/proc/self/cgroup', 16384).toString().split('\n').find(row => row.startsWith('0::'))?.slice(3);
  assert.equal(ownGroup, config.group);
  const stat = read('/proc/self/stat', 8192).toString();
  const startTime = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19];
  const cpusAllowed = read('/proc/self/status', 32768).toString().match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1];
  write(config.out + '/scope-ready.json', { nonce: config.nonce, pid: process.pid, startTime, group: ownGroup, cpusAllowed });
  const gate = async name => {
    const deadline = performance.now() + 295000;
    while (!exists(config.out + '/' + name)) {
      if (performance.now() >= deadline) throw fault('GATE_TIMEOUT');
      await delay(100);
    }
    const value = json(config.out + '/' + name);
    assert.equal(value.nonce, config.nonce);
    assert.equal(value.group, ownGroup);
  };
  await gate('scope-start.json');
  assert.equal(sha(read(config.entry, 2 * 1024 * 1024)), config.entrySha256, 'entry changed before release');
  const child = spawn('/usr/bin/node', [config.entry, ...config.args], { cwd: config.cwd, env: process.env,
    stdio: ['ignore', 'inherit', 'inherit'] });
  const result = await new Promise(resolve => {
    child.once('error', error => resolve({ code: null, signal: null, error: error.code ?? error.name }));
    child.once('close', (code, signal) => resolve({ code, signal }));
  });
  write(config.out + '/scope-child-result.json', { nonce: config.nonce, pid: child.pid ?? null, ...result });
  await gate('scope-finish.json');
  process.exitCode = result.code === 0 ? 0 : 1;
}

export async function superviseVerification({ start, inspect, release, cleanup, signal, pollMs = 500,
  transportMs = verificationProfile.transportMs, startupMs = 10000 }) {
  const abort = new AbortController();
  const forward = () => abort.abort(signal.reason);
  if (signal?.aborted) forward();
  else signal?.addEventListener('abort', forward, { once: true });
  let monitoring, stopped = false, released = false, finalObserved = false, monitorError = null;
  let commandResult = null;
  const monitor = async () => {
    const deadline = performance.now() + startupMs;
    try {
      while (!stopped) {
        const observation = await inspect();
        if (observation.failure) throw fault(observation.failure);
        if (observation.ready && !released) { await release('start'); released = true; }
        if (observation.finished) {
          assert(released, 'command finished before verified release');
          assert(observation.commandResult && Number.isInteger(observation.commandResult.code) ||
            observation.commandResult?.code === null, 'command outcome missing');
          commandResult = observation.commandResult;
          await release('finish');
          finalObserved = true;
          return;
        }
        if (!released && performance.now() > deadline) throw fault('SCOPE_BIND_TIMEOUT');
        await delay(pollMs);
      }
    } catch (error) {
      monitorError = error.code ?? error.name;
      abort.abort(error);
    }
  };
  let report;
  try {
    report = await superviseOwnedLaunch({ signal: abort.signal, transportMs,
      start(adopt) {
        const transport = start(adopt);
        monitoring = monitor();
        return transport;
      },
      async cleanup() {
        stopped = true;
        await monitoring;
        return cleanup();
      } });
  } finally { signal?.removeEventListener('abort', forward); }
  const status = commandResult?.code === 0 && !commandResult.signal && !commandResult.error &&
    report.transportResult?.code === 0 && !report.primary && !monitorError && released && finalObserved &&
    report.scopeCleanup?.cleanupVerified === true && !report.scopeCleanupError && !report.transportUnsettled ? 'passed' : 'failed';
  return { ...report, status, primary: report.primary ?? monitorError,
    primaryCode: monitorError ?? (report.primary ? 'VERIFICATION_TRANSPORT_FAILED' :
      commandResult && (commandResult.code !== 0 || commandResult.signal || commandResult.error) ? 'VERIFICATION_COMMAND_FAILED' :
      report.scopeCleanupError || !report.scopeCleanup?.cleanupVerified ? 'VERIFICATION_CLEANUP_UNVERIFIED' : null),
    monitorError, supervisedCommandResult: commandResult, gateReleased: released,
    finalObserved, cleanupVerified: report.scopeCleanup?.cleanupVerified === true };
}

export function assertOwnedVerificationEntry(entry, args, out) {
  assert(Array.isArray(args) && args.every(arg => typeof arg === 'string' && arg.length < 4096));
  const allowed = [native + '/scripts/mainline-native-maintenance.mjs',
    '/mnt/c/workspace/financial-asset-manager/docs/audits/platform-productization-2026-11-21/SC_CONTROLLED_INTEGRATION_CAPTURE_20261202.mjs',
    native + '/scripts/verify-mainline-owned-verification-scope.mjs', native + '/scripts/verify-frontend-result-live.mjs'];
  assert(allowed.includes(entry));
  if (entry === allowed[0]) assert.equal(args[0], '--resume');
  if (entry === allowed[2]) assert(args.length === 1 && ['--smoke-child', '--smoke-child-fail', '--smoke-child-wait'].includes(args[0]));
  if (entry === allowed[3]) {
    const delta = [twoPageDeltaRequest.entry, twoPageDeltaRequest.followupEntry, twoPageDeltaRequest.sourceEntry].includes(args[0]);
    const requestFile = delta ? twoPageDeltaRequest.file : 'frontend-result-live-request.json';
    const observation = '/mnt/c/Users/Administrator/AppData/Local/FAMS/native-publication-recovery/' +
      'observation-frontend-install-mainline-front-results-20261203';
    assert(args.length === 4 && (delta || ['--owned-child', '--owned-followup-viewport-close', '--owned-recover-full-results'].includes(args[0])) &&
      path.basename(args[1]) === requestFile && path.dirname(args[1]) + '/' + requestFile === args[1] &&
      /^\/mnt\/c\/Users\/Administrator\/AppData\/Local\/FAMS\/native-publication-recovery\/observation-frontend-install-[A-Za-z0-9][A-Za-z0-9_-]{0,79}$/.test(path.dirname(args[1])) &&
      /^[a-f0-9]{64}$/.test(args[2]) && args[3] === out &&
      /^\/home\/administrator\/\.local\/share\/fams-platform\/frontend-result-live-[A-Za-z0-9]{6}$/.test(out));
    if (delta) assert.equal(path.dirname(args[1]), twoPageDeltaRequest.observation);
    if (args[0] === twoPageDeltaRequest.sourceEntry) assert.equal(args[2], twoPageDeltaRequest.sourceRequestSha);
    if (args[0] === '--owned-followup-viewport-close' || args[0] === '--owned-recover-full-results') {
      assert.equal(args[1], observation + '/' + requestFile);
      assert.equal(args[2], 'c1fac338632aa112efc8917286ba660fe8608787de58e46472c1dd2a7756e092');
    }
  }
}

export async function runOwnedVerification({ entry, args, cwd, out, signal }) {
  assert.equal(cwd, native);
  assert.equal(fs.realpathSync(out), out);
  assert(out.startsWith(privateRoot + '/') && (fs.statSync(out).mode & 0o777) === 0o700);
  assertOwnedVerificationEntry(entry, args, out);
  assert.equal(fs.realpathSync(entry), entry);
  for (const filename of ['stdout.log', 'stderr.log', 'scope-result.json', 'scope-config.json', 'scope-ready.json',
    'scope-start.json', 'scope-child-result.json', 'scope-finish.json']) assert(!exists(path.join(out, filename)));
  assert(fs.statfsSync(out).bavail * fs.statfsSync(out).bsize >= 512 * 1024 * 1024, 'native capacity insufficient');
  assert(fs.statfsSync(path.dirname(dumpRoot)).bavail * fs.statfsSync(path.dirname(dumpRoot)).bsize >= 8 * 1024 ** 3,
    'host capacity insufficient');
  const busEnv = { ...process.env, XDG_RUNTIME_DIR: '/run/user/' + process.getuid(),
    DBUS_SESSION_BUS_ADDRESS: 'unix:path=/run/user/' + process.getuid() + '/bus' };
  const systemctl = (...parameters) => new Promise(resolve => execFile('/usr/bin/systemctl', ['--user', ...parameters],
    { env: busEnv, timeout: 4000, killSignal: 'SIGKILL', maxBuffer: 16384, encoding: 'utf8' },
    (error, stdout) => resolve({ exitCode: error ? Number.isInteger(error.code) ? error.code : null : 0,
      error: error ? error.killed ? 'SYSTEMCTL_TIMEOUT' : String(error.code) : null, stdout })));
  const show = async unit => {
    const result = await systemctl('show', unit, ...properties.flatMap(name => ['-p', name]));
    const state = parseScope(result.stdout);
    if (result.exitCode !== 0 && state.LoadState !== 'not-found') throw fault('SCOPE_OBSERVATION_FAILED');
    return state;
  };
  const slice = await systemctl('show', 'app.slice', '-p', 'ControlGroup', '--value');
  const slicePath = slice.stdout.trim();
  assert(slice.exitCode === 0 && /^\/user\.slice\/(?:[\w.@-]+\/)+app\.slice$/.test(slicePath), 'unverified user slice');
  const unit = 'fams-owned-verification-' + randomUUID() + '.scope';
  const group = slicePath + '/' + unit;
  const absent = await show(unit);
  assert.equal(absent.LoadState, 'not-found');
  assert(!absent.ControlGroup && !absent.InvocationID, 'unit already owned');
  const counter = file => Object.fromEntries(read(file, 8192).toString().trim().split('\n').map(line => {
    const [key, value] = line.split(' '); assert(/^\d+$/.test(value)); return [key, Number(value)];
  }));
  const dumpObserver = createDumpObserver({
    *list() {
      if (!exists(dumpRoot)) return;
      assert.equal(fs.realpathSync(dumpRoot), dumpRoot);
      const directory = fs.opendirSync(dumpRoot);
      try { for (let item; (item = directory.readSync());) yield item.name; }
      finally { directory.closeSync(); }
    },
    stat(name) {
      const stat = fs.lstatSync(path.join(dumpRoot, name), { bigint: true });
      if (!stat.isFile() || stat.isSymbolicLink()) throw fault('DUMP_METADATA_UNVERIFIED');
      return { ino: String(stat.ino), size: String(stat.size), mtimeNs: String(stat.mtimeNs) };
    },
  });
  const hostBefore = dumpObserver.sample(true);
  const nonce = randomUUID();
  const configFile = out + '/scope-config.json';
  write(configFile, { entry, args, cwd, out, group, nonce, entrySha256: sha(read(entry, 2 * 1024 * 1024)) });
  const configSha = sha(read(configFile));
  const cpus = read('/proc/self/status', 32768).toString().match(/^Cpus_allowed_list:\s*(.+)$/m)?.[1];
  assert(cpus);
  const available = parseCpuSet(cpus).slice(0, 2);
  assert(available.length && os.availableParallelism() >= 1);
  let invocationId = null, ready = null, baseline = null, transportPid = null, lastObservedState = null;
  const observations = [];
  let observationsDropped = 0, actualProfile = null;
  const groupRoot = '/sys/fs/cgroup' + group;
  const groupMembers = () => read(groupRoot + '/cgroup.procs', 16384).toString().trim().split(/\s+/).filter(Boolean).map(Number);
  const stateCounters = (forceDump = false) => {
    const pids = counter(groupRoot + '/pids.events');
    const memory = counter(groupRoot + '/memory.events');
    return { pidsMax: pids.max, oom: memory.oom, oomKill: memory.oom_kill,
      memoryMaxEvents: memory.max, memoryHighEvents: memory.high, dumps: dumpObserver.sample(forceDump),
      logBytes: ['stdout.log', 'stderr.log'].map(name => fs.statSync(out + '/' + name).size) };
  };
  const owned = state => verifyScopeIdentity(state, { group, invocationId });
  const record = value => {
    observations.push(value);
    if (observations.length > 24) { observations.splice(1, 1); observationsDropped++; }
  };
  let report;
  try {
    report = await superviseVerification({ signal,
      start(adopt) {
        const fds = [];
        try {
          for (const name of ['stdout', 'stderr']) fds.push(fs.openSync(out + '/' + name + '.log', 'wx', 0o600));
          const child = spawn('/usr/bin/systemd-run', ['--user', '--scope', '--quiet', '--slice=app.slice', '--unit=' + unit,
            '--property=MemoryMax=4G', '--property=MemorySwapMax=0', '--property=CPUQuota=200%',
            '--property=TasksMax=' + verificationProfile.tasks, '--property=RuntimeMaxSec=300', '/usr/bin/taskset', '-c', available.join(','),
            '/usr/bin/env', '-i', 'HOME=/home/administrator', 'PATH=/usr/bin:/bin', 'LANG=C.UTF-8', 'TZ=Asia/Shanghai',
            'NODE_OPTIONS=--max-old-space-size=2048 --v8-pool-size=1', 'UV_THREADPOOL_SIZE=2', 'GOMAXPROCS=2',
            'TOKIO_WORKER_THREADS=2', 'RAYON_NUM_THREADS=2', '/usr/bin/node', self, '--scope-child', configFile, configSha],
          { cwd, env: busEnv, stdio: ['ignore', ...fds] });
          transportPid = child.pid;
          const finished = new Promise((resolve, reject) => {
            child.once('error', reject); child.once('close', (code, signal) => resolve({ code, signal }));
          });
          const transport = { finished, terminate: signal => child.kill(signal), detach: () => child.unref() };
          adopt(transport);
          return transport;
        } finally { for (const fd of fds) fs.closeSync(fd); }
      },
      async inspect() {
        const state = await show(unit);
        lastObservedState = state;
        if (!invocationId && !state.ControlGroup && !exists(out + '/scope-ready.json')) return { ready: false };
        owned(state);
        invocationId ??= state.InvocationID;
        if (!exists(out + '/scope-ready.json')) return { ready: false };
        if (!ready) {
          ready = json(out + '/scope-ready.json');
          assert.equal(ready.nonce, nonce); assert.equal(ready.group, group);
          assert(Number.isSafeInteger(ready.pid) && ready.pid > 1 && ready.pid !== process.pid);
          const members = groupMembers();
          assert(members.includes(ready.pid) && !members.includes(process.pid));
          const processStat = pid => {
            const stat = read('/proc/' + pid + '/stat', 8192).toString();
            return stat.slice(stat.lastIndexOf(')') + 2).split(' ');
          };
          assert.equal(processStat(ready.pid)[19], ready.startTime);
          assert.deepEqual(parseCpuSet(ready.cpusAllowed), available, 'gate CPU affinity differs from requested CPUs');
          let ancestor = ready.pid;
          for (let index = 0; index < 32 && ancestor !== transportPid && ancestor > 1; index++) {
            ancestor = Number(processStat(ancestor)[1]);
          }
          assert.equal(ancestor, transportPid, 'gate is not owned by the launched transport');
          verifyScopeProfile(state);
          actualProfile = Object.fromEntries(properties.filter(key => !['LoadState', 'ActiveState', 'SubState'].includes(key))
            .map(key => [key, state[key]]));
          baseline = { pidsMax: 0, oom: 0, oomKill: 0, dumps: hostBefore, logBytes: [0, 0],
            ...([twoPageDeltaRequest.entry, twoPageDeltaRequest.followupEntry, twoPageDeltaRequest.sourceEntry].includes(args[0]) &&
              { memoryMaxEvents: 0, memoryHighEvents: 0 }) };
        }
        verifyScopeProfile(state);
        const finished = exists(out + '/scope-child-result.json');
        const counters = stateCounters(finished);
        const failure = resourceFailure(baseline, counters);
        record({ at: new Date().toISOString(), pidsMax: counters.pidsMax, oom: counters.oom, oomKill: counters.oomKill,
          memoryMaxEvents: counters.memoryMaxEvents, memoryHighEvents: counters.memoryHighEvents,
          relatedDumps: counters.dumps, logBytes: counters.logBytes, failure });
        if (failure) return { failure };
        let commandResult = null;
        if (finished) {
          const saved = json(out + '/scope-child-result.json');
          assert.equal(saved.nonce, nonce);
          commandResult = { code: saved.code, signal: saved.signal, error: saved.error ?? null, pid: saved.pid };
          assert.deepEqual(groupMembers(), [ready.pid], 'verification descendants have not exited');
        }
        return { ready: true, finished, commandResult };
      },
      async release(phase) {
        const state = await show(unit); owned(state); verifyScopeProfile(state);
        write(out + (phase === 'start' ? '/scope-start.json' : '/scope-finish.json'), { nonce, group });
      },
      cleanup: () => settleVerificationScope({ observe: () => show(unit), stop: () => systemctl('stop', unit),
        groupAbsent: () => !exists(groupRoot), expected: { unit, invocationId, controlGroup: group },
        initialObservation: lastObservedState }),
    });
  } catch (error) {
    report = { status: 'failed', primary: error.message, primaryCode: error.code ?? error.name,
      transportResult: null, cleanupVerified: false };
  }
  const result = { schemaVersion: 'fams.owned-verification-scope.v1', ...report, unit, invocationId, controlGroup: group,
    profile: verificationProfile, actualProfile, cpus: available, observedGateCpus: ready?.cpusAllowed ?? null,
    nativeWorkspace: native, hostDumpBaseline: hostBefore, dumpObserver: dumpObserver.statistics(),
    observations, observationsDropped, observationsTruncated: observationsDropped > 0, hostDumpPayloadRead: false,
    productionProcessControl: false, databaseAccess: false };
  return persistScopeResult(result, value => write(out + '/scope-result.json', value));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv[2], '--scope-child');
  assert.equal(process.argv.length, 5);
  scopedChild(process.argv[3], process.argv[4]).catch(error => {
    console.error(JSON.stringify({ scopeChildFailure: error.code ?? error.name })); process.exitCode = 1;
  });
}
