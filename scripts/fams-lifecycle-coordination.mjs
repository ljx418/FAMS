import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { groupMembers, listenerEvidence, processIdentity, stopOwnedGroup } from './mainline-publication-safety.mjs';

export const protocol = 'fams.lifecycle.coordination.v1';
export const maintenanceLease = '/mnt/c/Users/Administrator/AppData/Local/FAMS/native-publication-recovery/.maintenance-lease';
export const problem = (code, message) => Object.assign(new Error(message), { code });
const requireThat = (condition, code, message) => { if (!condition) throw problem(code, message); };
const stat = filename => fs.lstatSync(filename, { throwIfNoEntry: false });
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const encoded = value => Buffer.from(JSON.stringify(value) + '\n');

const schedulerNames = {
  factsetRefresh: 'factset_refresh', dailyPortfolioReview: 'daily_portfolio_review',
  alipayResearchWorkflow: null, brokerReviewReminder: 'broker_daily_review_reminder',
  industryCrowdingBackfill: 'industry_crowding_backfill',
};
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
const count = value => Number.isSafeInteger(value) && value >= 0;

export function normalizeHealth(value, databaseFile) {
  const wait = (valid, message) => requireThat(valid, 'WAIT_QUIESCENCE', message);
  wait(value?.schemaVersion === 'fams.health.v1' && value.service === 'fams-backend' &&
    value.database === 'ok' && iso(value.generatedAt) && iso(value.startedAt) && count(value.uptimeSeconds),
  'FAMS health identity or database connectivity unknown');
  const state = value.runtimeHealth;
  wait(state?.schemaVersion === 'fams.runtime_health.v1' && state.databaseUrlKind === 'sqlite' &&
    state.databaseFile === databaseFile && state.databaseFileStat?.exists === true && state.sqliteHealthy === true &&
    state.structuralCheck?.status === 'completed' && state.structuralCheck.healthy === true,
  'Canonical SQLite connectivity or structural health unknown');
  const readiness = state.recoveryReadiness;
  const missingBackup = readiness?.ready === false && readiness.backupPath === null &&
    state.status === 'critical' && value.status === 'degraded' &&
    state.decision?.reason === 'recent_verified_recovery_backup_missing';
  wait(readiness?.requirement === 'verified_backup_younger_than_49_hours' &&
    (missingBackup || (readiness.ready === true && typeof readiness.backupPath === 'string' &&
      readiness.backupPath.startsWith('/') && value.status === 'ok' && state.status === 'healthy')),
  'Unknown or non-backup runtime degradation');
  for (const field of ['integrityCheck', 'quickCheck']) {
    wait(state[field]?.status === 'skipped_lightweight' && Array.isArray(state[field].rows) &&
      state[field].rows.length === 0, 'Unexpected or failed SQLite check: ' + field);
  }
  const { runningOperations, queuedOperations, activeFivdRRefresh } = value.operations ?? {};
  wait(count(runningOperations) && count(queuedOperations) && Object.hasOwn(value.operations, 'activeFivdRRefresh'),
    'Global Operation counts unknown');
  let busy = runningOperations > 0 || queuedOperations > 0 || activeFivdRRefresh !== null;
  const now = Date.parse(value.generatedAt);
  for (const [key, name] of Object.entries(schedulerNames)) {
    const row = value.schedulers?.[key];
    wait(row && (name === null ? row.schemaVersion === 'fams.alipay-research-workflow-scheduler.v1' : row.name === name) &&
      typeof row.runtime?.localRunning === 'boolean' && typeof row.runtime.taskStarted === 'boolean' &&
      Object.hasOwn(row, 'lease'), 'Scheduler status unknown: ' + key);
    const lease = row.lease;
    // findUnique returning null explicitly means there is no lease row. A null scheduler
    // or a partial/ambiguous lease record cannot establish that fact.
    if (lease !== null) {
      const unowned = lease?.leaseOwner === null && lease.leaseExpiresAt === null;
      const owned = typeof lease?.leaseOwner === 'string' && lease.leaseOwner.length > 0 && iso(lease.leaseExpiresAt);
      wait(unowned || owned, 'Scheduler lease identity unknown: ' + key);
      if (key === 'factsetRefresh') wait(typeof lease.locked === 'boolean' && typeof lease.expired === 'boolean',
        'Factset lease flags unknown');
      busy ||= (owned && Date.parse(lease.leaseExpiresAt) > now) || lease.locked === true;
    }
    busy ||= row.runtime.localRunning;
  }
  const shadow = value.schedulers?.dividendLowVolV3Shadow;
  wait(shadow?.name === 'dlv3-forward-shadow-v3' && shadow.enabled === false && shadow.running === false,
    'DLV3 shadow idle unknown when enabled (running describes the timer)');
  const backup = value.schedulers?.sqliteBackup;
  wait(backup?.schemaVersion === 'fams.sqlite-backup-scheduler.v1' &&
    ((backup.enabled === false && backup.status === 'disabled' && backup.reason === 'disabled_by_configuration') ||
      (backup.enabled === true && backup.databasePath === databaseFile &&
        ['initializing', 'scheduled', 'healthy', 'running'].includes(backup.status))),
  'Backup scheduler status unknown');
  busy ||= ['running', 'initializing'].includes(backup.status);
  return { busy, missingBackup, startedAt: value.startedAt };
}

export function bootIdentity() {
  return { bootId: fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(),
    network: fs.readlinkSync('/proc/self/ns/net') };
}

export function controllerPort(value = '4011') {
  const port = Number(value);
  requireThat(/^[1-9][0-9]{0,4}$/.test(String(value)) && port <= 65535 && ![3000, 4000].includes(port),
    'CONTROLLER_PORT_INVALID', 'Invalid FAMS controller port');
  return port;
}

export function lifeBlock(runtime, lease = maintenanceLease) {
  if (stat(path.join(runtime, 'fams-code-recovery-pending.json'))) return 'code_recovery_pending';
  const parent = path.dirname(lease);
  const recovery = stat(parent);
  if (recovery && (!recovery.isDirectory() || fs.realpathSync(parent) !== parent)) return 'maintenance_lease_location_unknown';
  if (stat(lease)) return 'maintenance_lease_present_or_pending_recovery';
  return null;
}

export function lockLifecycle(runtime) {
  requireThat(fs.realpathSync(runtime) === runtime, 'LIFECYCLE_UNKNOWN', 'Physical runtime directory required');
  const filename = path.join(runtime, 'fams-launcher.lock');
  const seen = stat(filename);
  requireThat(!seen || seen.isFile(), 'LIFECYCLE_UNKNOWN', 'Unknown lifecycle lock file');
  const fd = fs.openSync(filename, fs.constants.O_CREAT | fs.constants.O_NOFOLLOW |
    fs.constants.O_NONBLOCK | fs.constants.O_RDWR, 0o600);
  const verify = () => {
    const current = stat(filename);
    const owned = fs.fstatSync(fd);
    requireThat(current?.isFile() && owned.isFile() && current.ino === owned.ino && current.dev === owned.dev &&
      owned.nlink === 1 && owned.uid === process.getuid(), 'LIFECYCLE_UNKNOWN', 'Lifecycle lock identity changed');
  };
  try {
    verify();
    // flock acts on the shared open-file description. The synchronously reaped
    // utility only acquires it. Node retains the descriptor and closes it on exit.
    try {
      execFileSync('/usr/bin/flock', ['-n', '-E', '75', '3'], { stdio: ['ignore', 'ignore', 'ignore', fd] });
    } catch (error) {
      if (error.status === 75) throw problem('LIFECYCLE_BUSY', 'Another FAMS lifecycle action holds the lock');
      throw error;
    }
    verify();
    return { verify, release: () => fs.closeSync(fd) };
  } catch (error) {
    fs.closeSync(fd);
    throw error;
  }
}

export async function waitDesktopLock(runtime, timeout, waiting) {
  const deadline = performance.now() + timeout;
  let notified = false;
  for (;;) {
    try { return lockLifecycle(runtime); }
    catch (error) {
      if (error.code !== 'LIFECYCLE_BUSY') throw error;
      const remaining = deadline - performance.now();
      if (remaining <= 0) throw problem('LIFECYCLE_BUSY', 'FAMS 仍在启动或维护，等待超时，请稍后重试。');
      if (!notified) { waiting(); notified = true; }
      await delay(Math.min(250, remaining));
    }
  }
}

const canonicalDatabase = value => typeof value === 'string' && value.startsWith('/') &&
  path.normalize(value) === value && !/[\x00-\x1f]/.test(value);

const databaseEnvKeys = ['DATABASE_URL', 'FAMS_SQLITE_DATABASE_PATH', 'FAMS_SQLITE_CONNECTION_LIMIT'];
const configProbe = `
import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
const require = createRequire(path.resolve('package.json'));
const dotenv = require.resolve('dotenv/config');
const resolver = path.resolve('dist/db/databaseUrl.js');
const config = path.resolve('.env');
const files = [resolver, dotenv, require.resolve('dotenv'),
  path.join(path.dirname(dotenv), 'lib/env-options.js'), path.join(path.dirname(dotenv), 'lib/cli-options.js')];
const sha = value => createHash('sha256').update(value).digest('hex');
const describe = () => [...files.map(filename => {
  const physical = fs.realpathSync(filename);
  if (!fs.statSync(physical).isFile()) throw Error('CONFIG_COMPONENT_UNKNOWN');
  return [physical, sha(fs.readFileSync(physical))];
}), (() => {
  const entry = fs.lstatSync(config, { throwIfNoEntry: false });
  if (!entry) return null;
  if (!entry.isFile() || entry.size > 1024 * 1024) throw Error('CONFIG_FILE_UNKNOWN');
  return [config, sha(fs.readFileSync(config))];
})()];
const before = JSON.stringify(describe());
const original = Object.fromEntries(Object.entries(process.env).sort());
require(dotenv);
if (!process.env.DATABASE_URL?.trim() && !process.env.FAMS_SQLITE_DATABASE_PATH?.trim()) throw Error('DATABASE_IDENTITY_NOT_CONFIGURED');
const { resolveDatabaseUrl } = await import(pathToFileURL(resolver).href);
const resolved = resolveDatabaseUrl();
if (resolved.kind !== 'sqlite' || before !== JSON.stringify(describe())) throw Error('DATABASE_IDENTITY_UNKNOWN');
console.log(JSON.stringify({ database: resolved.sqlitePath, identity: sha(JSON.stringify([
  before, original, ${JSON.stringify(databaseEnvKeys)}.map(key => process.env[key] ?? null)
])) }));
`;
const execConfig = promisify(execFile);

export async function resolveBackendDatabase(root, environment) {
  const cwd = path.join(root, 'backend');
  const env = Object.fromEntries([...databaseEnvKeys, 'DOTENV_CONFIG_ENCODING', 'DOTENV_CONFIG_OVERRIDE']
    .filter(key => environment[key] !== undefined).map(key => [key, environment[key]]));
  try {
    requireThat(!environment.DOTENV_KEY && !environment.NODE_OPTIONS &&
      (!environment.DOTENV_CONFIG_PATH || path.resolve(cwd, environment.DOTENV_CONFIG_PATH) === path.join(cwd, '.env')),
    'WAIT_QUIESCENCE', 'Backend configuration uses a different dotenv or Node startup source');
    const { stdout } = await execConfig('/usr/bin/node', ['--input-type=module', '-e', configProbe], {
      cwd, env, timeout: 3000, maxBuffer: 16_384, killSignal: 'SIGTERM',
    });
    const value = JSON.parse(stdout);
    requireThat(canonicalDatabase(value.database) && /^[a-f0-9]{64}$/.test(value.identity),
      'WAIT_QUIESCENCE', 'Backend resolver returned no canonical SQLite identity');
    return value;
  } catch (error) {
    if (error.code === 'WAIT_QUIESCENCE') throw error;
    throw problem('WAIT_QUIESCENCE', 'Backend database configuration could not be verified');
  }
}

export async function backendHealth(url, approvedDatabase, fetchHealth = fetch) {
  requireThat(canonicalDatabase(approvedDatabase), 'WAIT_QUIESCENCE', 'Canonical SQLite identity unavailable');
  try {
    const reply = await fetchHealth(url, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(3000) });
    requireThat(reply.ok, 'WAIT_QUIESCENCE', 'Backend health returned non-2xx');
    const chunks = [];
    let size = 0;
    for await (const chunk of reply.body) {
      size += chunk.length;
      requireThat(size <= 512 * 1024, 'WAIT_QUIESCENCE', 'Backend health response exceeded bound');
      chunks.push(Buffer.from(chunk));
    }
    const body = JSON.parse(Buffer.concat(chunks));
    const normalized = normalizeHealth(body, approvedDatabase);
    requireThat(Math.abs(Date.now() - Date.parse(body.generatedAt)) < 10_000,
      'WAIT_QUIESCENCE', 'Backend health observation is stale or has a mismatched clock');
    return normalized;
  } catch (error) {
    if (error.code === 'WAIT_QUIESCENCE') throw error;
    throw problem('WAIT_QUIESCENCE', 'Backend /health offline, timed out or unreadable');
  }
}

export const codeIdentity = root => ({
  controller: digest(fs.readFileSync(path.join(root, 'scripts/fams-service-controller.mjs'))),
  coordination: digest(fs.readFileSync(path.join(root, 'scripts/fams-lifecycle-coordination.mjs'))),
  safety: digest(fs.readFileSync(path.join(root, 'scripts/mainline-publication-safety.mjs'))),
});

export const viteEsbuild = Object.freeze({ relative: 'node_modules/@esbuild/linux-x64/bin/esbuild',
  version: '0.21.5', bytes: 9707520, sha256: 'b567f467fdac92c606717c86ea5cd1d6c30145c616776c0f2ff5429ad48586ba' });

export function serviceSpecs(root, port, executable = '/usr/bin/node') {
  const log = side => path.join(root, 'logs', 'fams-' + side + '.log');
  const preview = ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '3000', '--strictPort'];
  const wrapper = ['../scripts/fams-platform-backend.mjs', 'dist/index.js'];
  const controller = ['scripts/fams-service-controller.mjs'];
  return {
    backend: { executable, cwd: path.join(root, 'backend'), port: 4000, args: wrapper,
      finalArgs: ['dist/index.js'], log: log('backend') },
    frontend: { executable, cwd: path.join(root, 'frontend'), port: 3000, args: preview, finalArgs: preview,
      esbuild: path.join(root, 'frontend', viteEsbuild.relative), log: log('frontend') },
    controller: { executable, cwd: root, port, args: controller, finalArgs: controller, log: log('controller') },
  };
}

export function portRows(port) {
  return ['/proc/net/tcp', '/proc/net/tcp6'].flatMap(table =>
    fs.readFileSync(table, 'utf8').trim().split('\n').slice(1).map(line => line.trim().split(/\s+/))
      .filter(row => row[3] === '0A' && parseInt(row[1].split(':')[1], 16) === port));
}

function generation(info) {
  if (!info) return null;
  const { pid, uid, startTime, pgid, cwd, exe, command } = info;
  return { pid, uid, startTime, pgid, cwd, exe, command };
}

function validProof(value, side, pid, service) {
  const current = value?.process;
  return value?.schemaVersion === protocol && value.side === side && current?.pid === pid &&
    current.uid === process.getuid() && current.pgid === pid && /^\d+$/.test(current.startTime) &&
    matchesCommand(current, service, service.finalArgs) &&
    typeof value.boot?.bootId === 'string' && typeof value.boot?.network === 'string' && value.port === service.port;
}

const same = (left, right) => JSON.stringify(left) === JSON.stringify(right);
const sameGeneration = (left, right) => left && right && ['pid', 'uid', 'startTime', 'pgid', 'cwd'].every(key => left[key] === right[key]);

function matchesCommand(info, service, argv) {
  return info.cwd === service.cwd && info.exe === fs.realpathSync(service.executable) &&
    Array.isArray(info.command) && [service.executable, path.basename(service.executable)].includes(info.command[0]) &&
    same(info.command.slice(1), argv);
}

function matches(info, service, argv) {
  return info?.uid === process.getuid() && info.pgid === info.pid && info.cwd === service.cwd &&
    matchesCommand(info, service, argv) &&
    fs.readlinkSync('/proc/' + info.pid + '/ns/net') === bootIdentity().network;
}

function knownProcesses(service) {
  const found = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    let cwd;
    try { cwd = fs.readlinkSync('/proc/' + name + '/cwd'); }
    catch (error) {
      if (['ENOENT', 'ESRCH', 'EACCES', 'EPERM'].includes(error.code)) continue;
      throw error;
    }
    if (cwd !== service.cwd) continue;
    const info = processIdentity(Number(name));
    if (info && [service.args[0], service.finalArgs[0]].some(arg =>
      info.command.slice(1).includes(arg) || info.command.slice(1).includes(path.resolve(service.cwd, arg)))) found.push(info);
  }
  return found;
}

function snapshot(filename) {
  const entry = fs.lstatSync(filename, { bigint: true, throwIfNoEntry: false });
  if (!entry) return null;
  requireThat(entry.isFile() && entry.size <= 16_384n && entry.nlink === 1n &&
    entry.uid === BigInt(process.getuid()), 'PID_CAS_CONFLICT', 'Unknown runtime identity file');
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const current = fs.fstatSync(fd, { bigint: true });
    requireThat(current.ino === entry.ino && current.dev === entry.dev && current.size === entry.size &&
      current.ctimeNs === entry.ctimeNs, 'PID_CAS_CONFLICT', 'Runtime identity file changed');
    const bytes = fs.readFileSync(fd, 'utf8');
    requireThat(fs.fstatSync(fd, { bigint: true }).ctimeNs === current.ctimeNs,
      'PID_CAS_CONFLICT', 'Runtime identity file changed while reading');
    return { bytes, inode: String(current.ino), device: String(current.dev), ctime: String(current.ctimeNs) };
  } finally { fs.closeSync(fd); }
}

function writeCas(filename, previous, data, fence) {
  const temp = filename + '.' + randomUUID() + '.tmp';
  const fd = fs.openSync(temp, 'wx', 0o600);
  let staged;
  const owns = current => current && staged && current.ino === staged.ino && current.dev === staged.dev;
  try {
    try {
      staged = fs.fstatSync(fd, { bigint: true });
      fs.writeFileSync(fd, data);
      fs.fsyncSync(fd);
    }
    finally { fs.closeSync(fd); }
    fence();
    requireThat(same(snapshot(filename), previous), 'PID_CAS_CONFLICT', 'Runtime identity preimage changed');
    if (previous) fs.renameSync(temp, filename);
    else {
      fs.linkSync(temp, filename);
      fs.unlinkSync(temp);
    }
    const directory = fs.openSync(path.dirname(filename), fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
    try { fs.fsyncSync(directory); } finally { fs.closeSync(directory); }
    const result = snapshot(filename);
    requireThat(result?.bytes === data.toString() && result.inode === String(staged.ino) &&
      result.device === String(staged.dev), 'PID_CAS_CONFLICT', 'Runtime identity readback failed');
    return result;
  } finally {
    if (owns(fs.lstatSync(temp, { bigint: true, throwIfNoEntry: false }))) fs.unlinkSync(temp);
  }
}

export function serviceRuntime(runtime, specs, initialBoot = bootIdentity()) {
  const checkBoot = () => requireThat(same(bootIdentity(), initialBoot), 'LIFECYCLE_UNKNOWN', 'Boot or network namespace changed');
  const names = side => {
    const pid = path.join(runtime, 'fams-' + side + '.pid');
    return { pid, identity: pid + '.identity.json', stopping: pid + '.stopping.json' };
  };
  const records = side => Object.fromEntries(Object.entries(names(side)).map(([key, file]) => [key, snapshot(file)]));
  const unknown = side => problem('WAIT_QUIESCENCE', 'Unknown process, PID record or listener: ' + side);
  const legacyPid = (side, entry) => {
    if (!entry) return null;
    const pid = /^[1-9][0-9]*\n$/.test(entry.bytes) ? Number(entry.bytes) : null;
    requireThat(Number.isSafeInteger(pid) && pid <= 4194304, 'PID_RECORD_PENDING',
      'Malformed legacy PID record requires owner review: ' + side);
    return pid;
  };
  const requireLegacyAbsent = (side, pid) => {
    requireThat(!stat('/proc/' + pid) && groupMembers(pid).length === 0, 'PID_RECORD_PENDING',
      'Legacy PID or process group still exists: ' + side);
  };
  let checkedEsbuild;
  function executablePin(filename) {
    requireThat(fs.realpathSync(filename) === filename, 'WAIT_QUIESCENCE', 'Unrecognised Vite helper executable path');
    const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
    try {
      const first = fs.fstatSync(fd, { bigint: true });
      const key = value => [value.dev, value.ino, value.size, value.ctimeNs, value.mtimeNs].join(':');
      requireThat(first.isFile() && first.size === BigInt(viteEsbuild.bytes), 'WAIT_QUIESCENCE', 'Vite helper executable size differs');
      if (checkedEsbuild !== key(first)) {
        requireThat(digest(fs.readFileSync(fd)) === viteEsbuild.sha256 && key(first) === key(fs.fstatSync(fd, { bigint: true })),
          'WAIT_QUIESCENCE', 'Vite helper executable bytes differ or changed during read');
        checkedEsbuild = key(first);
      }
      return { dev: first.dev, ino: first.ino };
    } finally { fs.closeSync(fd); }
  }

  function ownedMembers(side, lead) {
    const group = groupMembers(lead.pgid);
    const leader = group.find(member => member.pid === lead.pid);
    requireThat(leader && same(generation(leader), generation(lead)), 'WAIT_QUIESCENCE', 'Service group leader changed: ' + side);
    if (group.length === 1) return [generation(leader)];
    const esbuild = specs[side].esbuild;
    requireThat(side === 'frontend' && esbuild && group.length === 2, 'WAIT_QUIESCENCE', 'Unknown service group member: ' + side);
    const child = group.find(member => member.pid !== lead.pid);
    requireThat(child.ppid === lead.pid && child.uid === lead.uid && child.cwd === lead.cwd &&
      child.pgid === lead.pgid && BigInt(child.startTime) >= BigInt(lead.startTime) &&
      child.exe === esbuild && same(child.command, [esbuild, '--service=' + viteEsbuild.version, '--ping']) &&
      ['net', 'mnt'].every(ns => fs.readlinkSync('/proc/' + child.pid + '/ns/' + ns) ===
        fs.readlinkSync('/proc/' + lead.pid + '/ns/' + ns)), 'WAIT_QUIESCENCE', 'Unknown Vite helper identity');
    const pin = executablePin(esbuild);
    const live = fs.statSync('/proc/' + child.pid + '/exe', { bigint: true });
    requireThat(pin.dev === live.dev && pin.ino === live.ino && same(processIdentity(child.pid), child),
      'WAIT_QUIESCENCE', 'Vite helper process or executable changed');
    return group.map(member => member.pid === lead.pid ? generation(member) :
      { ...generation(member), ppid: member.ppid, executableSha256: viteEsbuild.sha256 });
  }

  function observe(side, { ignoreStopping = false, allowUnregistered = false } = {}) {
    checkBoot();
    const service = specs[side];
    const stored = records(side);
    const rows = portRows(service.port);
    const found = knownProcesses(service);
    const pid = legacyPid(side, stored.pid);
    let proof, pending;
    try {
      proof = stored.identity ? JSON.parse(stored.identity.bytes) : null;
      pending = stored.stopping ? JSON.parse(stored.stopping.bytes) : null;
    } catch { throw unknown(side); }
    if ((stored.pid && !Number.isSafeInteger(pid)) ||
        (stored.identity && !validProof(proof, side, pid, service)) ||
        (stored.stopping && !validProof(pending, side, pid, service))) throw unknown(side);
    if (pending && !ignoreStopping) {
      if (rows.length || found.length || processIdentity(pid) || groupMembers(pending.process.pgid).length ||
          (proof && !same(pending.process, proof.process))) {
        throw Object.assign(problem('SERVICE_STOP_PENDING', 'Previous SIGTERM is unconfirmed: ' + side), { pid });
      }
    }
    if (!rows.length && !found.length) {
      if (pid && !proof && !pending) requireLegacyAbsent(side, pid);
      if (pid && (proof || pending) && processIdentity(pid)) throw unknown(side);
      return null;
    }
    if (rows.length !== 1 || found.length !== 1 || !matches(found[0], service, service.finalArgs)) throw unknown(side);
    const info = generation(found[0]);
    if (!allowUnregistered && pid !== info.pid) throw unknown(side);
    if (proof && pid === info.pid && (!same(proof.boot, initialBoot) || !same(proof.process, info) ||
        proof.port !== service.port)) throw unknown(side);
    const group = ownedMembers(side, info);
    const listeners = listenerEvidence(info.pid, service.port);
    const endpoint = '0100007F:' + service.port.toString(16).toUpperCase().padStart(4, '0');
    if (listeners.length !== 1 || listeners[0].table !== 'tcp' || listeners[0].address !== endpoint ||
        listeners[0].inode !== rows[0][9]) throw unknown(side);
    return { info, members: group, listeners };
  }

  function publish(side, ready, previous, fence, effect) {
    const files = names(side);
    const legacy = previous.pid && !previous.identity && !previous.stopping ? legacyPid(side, previous.pid) : null;
    const verify = () => {
      fence();
      assert.deepEqual(observe(side, { allowUnregistered: true, ignoreStopping: true }), ready);
      if (legacy) requireLegacyAbsent(side, legacy);
    };
    verify();
    requireThat(same(records(side), previous), 'PID_CAS_CONFLICT', 'PID record pair drifted: ' + side);
    if (legacy) {
      const archive = encoded({ schemaVersion: protocol, side, boot: initialBoot, port: specs[side].port,
        record: previous.pid, priorPid: legacy, priorPidAndGroupAbsent: true,
        serviceAbsentBeforeSpawn: true, replacement: ready.info });
      const filename = files.pid + '.legacy-' + digest(archive) + '.json';
      const prior = snapshot(filename);
      if (!prior) writeCas(filename, null, archive, () => {
        verify();
        requireThat(same(records(side), previous), 'PID_CAS_CONFLICT', 'Legacy PID record drifted: ' + side);
      });
      requireThat(snapshot(filename)?.bytes === archive.toString(), 'PID_CAS_CONFLICT', 'Legacy PID archive readback failed');
      effect({ legacyPidArchived: path.basename(filename), priorPid: legacy });
    }
    const identity = { schemaVersion: protocol, side, boot: initialBoot, process: ready.info, port: specs[side].port };
    const written = writeCas(files.identity, previous.identity, encoded(identity), () => {
      verify();
      requireThat(same(records(side), previous), 'PID_CAS_CONFLICT', 'PID record pair drifted: ' + side);
    });
    const next = records(side);
    requireThat(same(next.identity, written) && same(next.pid, previous.pid) && same(next.stopping, previous.stopping),
      'PID_CAS_CONFLICT', 'PID identity publication drifted: ' + side);
    // The pair can be temporarily split. The second CAS verifies the already
    // written evidence and the live process without accepting the old PID pair.
    writeCas(files.pid, previous.pid, Buffer.from(ready.info.pid + '\n'), () => {
      fence();
      checkBoot();
      if (legacy) requireLegacyAbsent(side, legacy);
      requireThat(same(records(side), next) && same(generation(processIdentity(ready.info.pid)), ready.info),
        'PID_CAS_CONFLICT', 'PID pair changed before handoff: ' + side);
    });
    if (next.stopping) {
      fence();
      requireThat(same(snapshot(files.stopping), next.stopping), 'PID_CAS_CONFLICT', 'Stop record changed');
      fs.unlinkSync(files.stopping);
    }
    assert.deepEqual(observe(side), ready, 'PID_HANDOFF_READBACK_FAILED:' + side);
  }

  async function stop(side, expected, fence, timeout = 20_000, beforeSignal = async () => {}) {
    fence();
    assert.deepEqual(observe(side), expected, 'PROCESS_OR_LISTENER_DRIFT:' + side);
    const files = names(side);
    const saved = records(side);
    const record = encoded({ schemaVersion: protocol, side, boot: initialBoot, process: expected.info, port: specs[side].port });
    writeCas(files.stopping, saved.stopping, record, () => {
      fence();
      assert.deepEqual(observe(side), expected, 'PROCESS_OR_LISTENER_DRIFT:' + side);
    });
    const recorded = records(side);
    fence();
    assert.deepEqual(observe(side, { ignoreStopping: true }), expected);
    try { await beforeSignal(); }
    catch (error) {
      fence();
      requireThat(same(snapshot(files.stopping), recorded.stopping), 'PID_CAS_CONFLICT', 'Stop record changed');
      fs.unlinkSync(files.stopping);
      error.signalStarted = false;
      throw error;
    }
    fence();
    requireThat(same(records(side), recorded), 'PID_CAS_CONFLICT', 'PID records changed before SIGTERM');
    assert.deepEqual(observe(side, { ignoreStopping: true }), expected);
    try {
      await stopOwnedGroup(expected.info, expected.members, timeout);
    } catch (error) {
      throw Object.assign(problem('SERVICE_STOP_PENDING', 'SIGTERM exit or identity is unconfirmed: ' + side),
        { cause: error, pid: expected.info.pid });
    }
    requireThat(observe(side) === null && groupMembers(expected.info.pgid).length === 0,
      'SERVICE_STOP_PENDING', 'Stop identity could not be verified: ' + side);
  }

  async function launch(side, { env, fence, checkReady, registered = () => {}, effect = () => {},
    timeout = 180_000, log = specs[side].log, stopTimeout = 20_000 }) {
    fence();
    const previous = records(side);
    requireThat(observe(side) === null, 'WAIT_QUIESCENCE', 'Service is already present: ' + side);
    requireThat(same(records(side), previous), 'PID_CAS_CONFLICT', 'PID record changed before spawn: ' + side);
    const service = specs[side];
    let child;
    let initial;
    let ready;
    const noteCleanup = (error, value) => {
      try { effect(value); }
      catch (failure) {
        error.secondary ??= [];
        error.secondary.push({ action: 'launch_cleanup_evidence:' + side, message: failure.message, pid: child.pid });
      }
    };
    const cleanup = async error => {
      if (!child?.pid) return;
      let lastObserved;
      try {
        fence();
        checkBoot();
        const info = processIdentity(child.pid);
        if (!info) {
          requireThat(groupMembers(child.pid).length === 0 && !portRows(service.port).length,
            'SERVICE_STOP_PENDING', 'Launch exited with an unverified group or listener');
          noteCleanup(error, { cleanup: 'exited', pid: child.pid });
          return;
        }
        requireThat(sameGeneration(info, initial) && (
          matches(info, service, service.args) || matches(info, service, service.finalArgs)),
        'SERVICE_STOP_PENDING', 'Spawn identity cannot be proven for TERM');
        lastObserved = generation(info);
        const members = ownedMembers(side, info);
        const listeners = portRows(service.port).length ? listenerEvidence(info.pid, service.port) : [];
        if (side === 'backend' && listeners.length) {
          const cleanupHealth = await checkReady({ info, members, listeners });
          requireThat(cleanupHealth?.busy === false, 'SERVICE_STOP_PENDING',
            cleanupHealth?.busy === true ? 'New backend has active tasks' : 'New backend cleanup health is incomplete');
        }
        noteCleanup(error, { cleanup: 'term_intent', pid: child.pid });
        fence();
        checkBoot();
        requireThat(same(generation(processIdentity(info.pid)), generation(info)) &&
          same(ownedMembers(side, info), members) &&
          same(portRows(service.port).length ? listenerEvidence(info.pid, service.port) : [], listeners),
        'SERVICE_STOP_PENDING', 'Process or listener changed before cleanup TERM');
        await stopOwnedGroup(generation(info), members, stopTimeout);
        requireThat(!portRows(service.port).length, 'SERVICE_STOP_PENDING', 'Listener still present after TERM');
        noteCleanup(error, { cleanup: 'stopped', pid: child.pid });
      } catch (secondary) {
        error.secondary ??= [];
        const pending = { cleanup: 'pending', code: secondary.code, reason: secondary.message, pid: child.pid,
          identity: lastObserved ?? initial ?? null, spawnIdentity: initial ?? null };
        error.secondary.push({ action: 'launch_cleanup:' + side, ...pending, message: secondary.message });
        noteCleanup(error, pending);
      }
    };
    try {
      const fd = fs.openSync(log, fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW, 0o600);
      let launchError;
      try {
        child = spawn(service.executable, service.args, {
          cwd: service.cwd, env, detached: true, stdio: ['ignore', fd, fd],
        });
        await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
        const info = processIdentity(child.pid);
        if (info && info.uid === process.getuid() && info.pgid === child.pid && info.cwd === service.cwd) initial = generation(info);
        effect({ spawnPid: child.pid, identity: initial ?? null });
        requireThat(initial, 'CONTROLLED_START_FAILED', 'Spawn identity unavailable: ' + side);
        await registered(initial);
      } catch (error) {
        launchError = error;
      } finally {
        try { fs.closeSync(fd); }
        catch (error) {
          if (!launchError) launchError = problem('CONTROLLED_START_FAILED', 'Could not close the service log: ' + side);
          launchError.secondary ??= [];
          launchError.secondary.push({ action: 'service_log_close:' + side, code: error.code, message: error.message });
        }
      }
      if (launchError) throw launchError;
      const deadline = Date.now() + timeout;
      while (Date.now() < deadline) {
        fence();
        checkBoot();
        const info = processIdentity(child.pid);
        requireThat(sameGeneration(info, initial), 'CONTROLLED_START_FAILED', 'Spawn exited or drifted: ' + side);
        if (portRows(service.port).length) {
          ready = observe(side, { allowUnregistered: true, ignoreStopping: true });
          requireThat(sameGeneration(ready?.info, initial), 'CONTROLLED_START_FAILED', 'Launch listener is foreign: ' + side);
          try { await checkReady(ready); }
          catch (error) {
            if (error.code !== 'WAIT_QUIESCENCE') throw error;
            await delay(200);
            continue;
          }
          publish(side, ready, previous, fence, effect);
          effect({ handoff: 'verified', pid: child.pid });
          return ready;
        }
        await delay(100);
      }
      throw problem('CONTROLLED_START_FAILED', 'Launch readiness timed out: ' + side);
    } catch (error) {
      await cleanup(error);
      throw error;
    } finally { child?.unref(); }
  }

  async function resumeFrontend({ spawn, boot, previous, fence, checkReady, effect = () => {} }) {
    const verify = () => {
      fence();
      checkBoot();
      requireThat(same(boot, initialBoot) && same(records('frontend'), previous),
        'PID_CAS_CONFLICT', 'Frontend spawn boot or original PID record changed');
      const ready = observe('frontend', { allowUnregistered: true, ignoreStopping: true });
      requireThat(ready && same(ready.info, spawn) && matchesCommand(spawn, specs.frontend, specs.frontend.args),
        'CONTROLLED_START_FAILED', 'Original frontend spawn no longer owns the listener');
      const priorPid = legacyPid('frontend', previous.pid);
      if (priorPid) requireLegacyAbsent('frontend', priorPid);
      return ready;
    };
    const ready = verify();
    await checkReady(ready);
    assert.deepEqual(verify(), ready, 'Original frontend changed during readiness');
    publish('frontend', ready, previous, fence, effect);
    return ready;
  }

  return { boot: initialBoot, checkBoot, observe, records, launch, stop, resumeFrontend };
}

export async function verifyControllerProtocol(port, boot, ready, source) {
  try {
    const reply = await fetch('http://127.0.0.1:' + port + '/coordination', {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(1200),
    });
    requireThat(reply.ok && reply.headers.get('content-type')?.startsWith('application/json'),
      'WAIT_QUIESCENCE', 'Controller cooperation protocol unavailable');
    const value = await reply.json();
    assert.deepEqual(value, { schemaVersion: protocol, port, pid: ready.info.pid, boot, source });
  } catch {
    throw problem('WAIT_QUIESCENCE', 'Unknown controller protocol, boot or source identity');
  }
}

const controllerReady = (root, port, boot, ready) => verifyControllerProtocol(port, boot, ready, codeIdentity(root));

export function normalRuntime(root, { port = controllerPort(process.env.FAMS_CONTROLLER_PORT), runtime = path.join(root, '.runtime'),
  lease = maintenanceLease, specs = serviceSpecs(root, port), env = process.env, legacyPorts = [4001, 4011] } = {}) {
  const services = serviceRuntime(runtime, specs);
  const block = () => lifeBlock(runtime, lease);
  const fence = lock => {
    lock.verify();
    services.checkBoot();
    const reason = block();
    if (reason) throw problem('LIFECYCLE_BUSY', reason);
  };
  async function controller() {
    // Recognize only the configured listener plus known historical defaults.
    for (const other of new Set(legacyPorts)) {
      if (other !== port && portRows(other).length) throw problem('WAIT_QUIESCENCE', 'Unknown legacy controller listener');
    }
    const ready = services.observe('controller');
    if (ready) {
      await controllerReady(root, port, services.boot, ready);
      assert.deepEqual(services.observe('controller'), ready);
    }
    return ready;
  }
  const bindDatabase = () => resolveBackendDatabase(root, env);
  const verifyDatabase = async expected => {
    const current = await bindDatabase();
    requireThat(same(current, expected), 'WAIT_QUIESCENCE', 'Backend database configuration changed; reobserve before retrying');
  };
  async function checkReady(side, ready, approvedDatabase, expectation) {
    if (side === 'controller') return controllerReady(root, port, services.boot, ready);
    if (side === 'backend') {
      const expected = approvedDatabase === undefined ? expectation ?? await bindDatabase() : null;
      if (expectation) await verifyDatabase(expectation);
      const health = await backendHealth('http://127.0.0.1:' + specs.backend.port + '/health', approvedDatabase ?? expected.database);
      if (expected) await verifyDatabase(expected);
      return health;
    }
    try {
      const reply = await fetch('http://127.0.0.1:' + specs.frontend.port + '/', {
        redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(2200),
      });
      const body = await reply.text();
      if (reply.ok && body.includes('id="root"') && body.includes('<title>金融资产管理系统 - FAMS</title>')) return;
    } catch { /* Treat all transport failures as unknown. */ }
    throw problem('WAIT_QUIESCENCE', 'FAMS frontend readiness unknown');
  }
  const launch = async (side, { expectation, ...options }) => {
    const expected = side === 'backend' && !options.checkReady ? expectation ?? await bindDatabase() : null;
    if (expected) await verifyDatabase(expected);
    return services.launch(side, {
      env: { ...env, FAMS_CONTROLLER_PORT: String(port) },
      checkReady: ready => checkReady(side, ready, undefined, expected), ...options,
    });
  };
  return { ...services, block, fence, controller, checkReady, bindDatabase, launch, runtime, port };
}

async function startup(root) {
  const runtime = path.join(root, '.runtime');
  const logs = path.join(root, 'logs');
  for (const dir of [runtime, logs]) {
    fs.mkdirSync(dir, { recursive: true });
    requireThat(fs.realpathSync(dir) === dir, 'LIFECYCLE_UNKNOWN', 'Physical runtime and log directories required');
  }
  const lifecycle = normalRuntime(root);
  const timeout = Number(process.env.FAMS_STARTUP_TIMEOUT_SECONDS ?? 180) * 1000;
  const existingTimeout = Number(process.env.FAMS_EXISTING_SERVICE_RETRY_SECONDS ?? 30) * 1000;
  requireThat(Number.isFinite(timeout) && timeout > 0 && Number.isFinite(existingTimeout) && existingTimeout > 0,
    'LIFECYCLE_UNKNOWN', 'Invalid startup timeout');
  const log = message => {
    const line = '[' + new Date().toISOString() + '] ' + message + '\n';
    fs.appendFileSync(path.join(logs, 'fams-launcher.log'), line, {
      flag: fs.constants.O_APPEND | fs.constants.O_CREAT | fs.constants.O_WRONLY | fs.constants.O_NOFOLLOW,
    });
    process.stdout.write(line);
  };
  const lock = await waitDesktopLock(runtime, timeout + 30_000, () => log('FAMS 正在启动或维护，正在等待当前操作完成。'));
  try {
    const fence = () => lifecycle.fence(lock);
    fence();
    log('FAMS startup requested. Using installed bundles.');
    if (!await lifecycle.controller()) {
      log('Starting local service controller on port ' + lifecycle.port);
      await lifecycle.launch('controller', { fence, timeout: 15_000, effect: value => log('controller ' + JSON.stringify(value)) });
    }
    async function ensure(side) {
      const ready = lifecycle.observe(side);
      const expectation = side === 'backend' ? await lifecycle.bindDatabase() : undefined;
      if (!ready) {
        log('Starting ' + side + (side === 'frontend' ? ' so preparation is visible' : ' with the installed wrapper'));
        await lifecycle.launch(side, { fence, timeout, expectation, effect: value => log(side + ' ' + JSON.stringify(value)) });
        return;
      }
      const deadline = Date.now() + existingTimeout;
      for (;;) {
        fence();
        assert.deepEqual(lifecycle.observe(side), ready, 'Existing process identity changed: ' + side);
        try {
          await lifecycle.checkReady(side, ready, undefined, expectation);
          assert.deepEqual(lifecycle.observe(side), ready);
          log('Reusing existing ' + side);
          return;
        } catch (error) {
          if (Date.now() >= deadline || error.code !== 'WAIT_QUIESCENCE') throw error;
          await delay(500);
        }
      }
    }
    const results = await Promise.allSettled([ensure('frontend'), ensure('backend')]);
    const errors = results.filter(item => item.status === 'rejected').map(item => item.reason);
    if (errors.length) {
      const [first, ...secondary] = errors;
      first.secondary = [...(first.secondary ?? []), ...secondary.map(error => ({ code: error.code, message: error.message, secondary: error.secondary }))];
      throw first;
    }
    log('FAMS is ready at http://localhost:3000/.');
  } finally { lock.release(); }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assert.deepEqual(process.argv.slice(2), ['--desktop-start']);
    await startup(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'));
  } catch (error) {
    console.error(JSON.stringify({ code: error.code ?? 'STARTUP_FAILED', message: error.message, secondary: error.secondary ?? [] }));
    process.exitCode = 1;
  }
}
