#!/usr/bin/env bash
set -euo pipefail
umask 077
exec /usr/bin/node --input-type=module - "$@" <<'NODE'
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { execFile, spawn } from 'node:child_process';

const controller = new AbortController();
const { signal } = controller;
let interruption = null;
for (const [name, code] of [['SIGINT', 130], ['SIGTERM', 143]]) {
  process.on(name, () => {
    interruption ??= { name, code };
    controller.abort(new Error(`launcher interrupted by ${name}`));
  });
}
const repo = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
const args = process.argv.slice(2);
const sc = args[0] === '--sc';
if (sc) args.shift();
const [jobId, planSha256] = args;
const audit = sc ? '/mnt/c/workspace/financial-asset-manager/docs/audits/platform-productization-2026-11-21'
  : `${repo}/docs/audits/platform-mainline-integration-2026-11-23`;
const job = `/home/administrator/.local/share/fams-research/jobs/${jobId}`;
let unit, group, out, sliceExit, toolPins, report, preflightError, rollbackError;

function sealedBytes(file, sizeLimit = 32 * 1024 * 1024) {
  assert.equal(fs.realpathSync(file), file, 'pinned path must be regular and direct');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd);
    assert(stat.isFile() && stat.size <= sizeLimit, 'pinned file outside byte bound');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

function systemctl(...args) {
  return new Promise(resolve => {
    execFile('/usr/bin/systemctl', ['--user', ...args], { timeout: 4000, killSignal: 'SIGKILL', encoding: 'utf8' },
      (error, stdout, stderr) => resolve({
        exitCode: !error ? 0 : Number.isInteger(error.code) ? error.code : null,
        stdout, stderr, error: error?.message ?? null,
      }));
  });
}

async function observe() {
  const cgroup = group ? `/sys/fs/cgroup${group}` : null;
  const systemd = await systemctl('show', unit, '-p', 'ActiveState', '-p', 'SubState', '-p', 'ControlGroup');
  function property(name, allowEmpty = false) {
    const matches = systemd.stdout.split('\n').filter(line => line.startsWith(`${name}=`));
    const value = matches.length === 1 ? matches[0].slice(name.length + 1) : null;
    return allowEmpty ? value : value || null;
  }
  const activeState = property('ActiveState');
  const subState = property('SubState');
  const controlGroup = property('ControlGroup', true);
  let members = null;
  let populated = null;
  let memberError = null;
  let membership = 'unverified';
  if (cgroup) {
    try {
      const events = fs.readFileSync(`${cgroup}/cgroup.events`, 'utf8');
      const matches = events.match(/^populated [01]$/gm);
      populated = matches?.length === 1 ? matches[0] === 'populated 1' : null;
      members = fs.readFileSync(`${cgroup}/cgroup.procs`, 'utf8').trim().split(/\s+/).filter(Boolean);
      membership = 'observed';
    } catch (error) {
      try {
        const absent = error.code === 'ENOENT' && !fs.statSync(cgroup, { throwIfNoEntry: false });
        if (absent) {
          members = [];
          populated = false;
          membership = 'cgroup_absent';
        } else {
          memberError = error.message;
        }
      } catch (statError) { memberError = statError.message; }
    }
  }
  const terminal = activeState === 'inactive' && subState === 'dead' || activeState === 'failed' && subState === 'failed';
  const verified = systemd.exitCode === 0 && !systemd.error && terminal
    && cgroup !== null && (controlGroup === '' || controlGroup === group)
    && populated === false && members?.length === 0;
  return { systemd, activeState, subState, controlGroup, membership, populated, members, memberError, verified };
}

try {
  assert(args.length === 2 && /^fams-mainline-integration-[0-9]{3}$/.test(jobId) && /^[a-f0-9]{64}$/.test(planSha256));
  if (sc) assert.equal(jobId, 'fams-mainline-integration-056');
  assert.equal(fs.realpathSync(job), job);
  assert(fs.statSync(job).isDirectory());
  if (!sc) {
    for (const name of ['normal-served', 'live-check.stdout.log', 'live-check.stderr.log', 'live-check-launcher.json']) {
      assert(!fs.lstatSync(`${job}/${name}`, { throwIfNoEntry: false }), 'legacy attempt already exists');
    }
  }
  const bytes = sealedBytes(`${audit}/${sc ? 'SC_DEPLOYMENT_PLAN_20261201_ATTEMPT4.json' : 'DEPLOYMENT_PLAN.json'}`);
  assert.equal(sha256(bytes), planSha256, 'publication plan digest');
  const plan = JSON.parse(bytes);
  assert.equal(plan.jobId, jobId);
  const attempt = fs.mkdtempSync(`${job}/${sc ? 'sc-normal-served.' : 'legacy-live-check.'}`);
  out = sc ? attempt : job;
  unit = `fams-mainline-live-${jobId}-${attempt.split('.').at(-1)}.scope`;
  if (sc) {
    toolPins = ['verify-mainline-served.mjs', 'run-mainline-served-check.sh', 'mainline-publication-safety.mjs',
      'mainline-served-lifecycle.mjs'].map(name => {
      const path = `${repo}/scripts/${name}`;
      const rows = plan.toolPins.filter(pin => pin.path === path);
      assert.equal(rows.length, 1, `missing or duplicated execution pin: ${name}`);
      const actual = sha256(sealedBytes(path));
      assert.equal(actual, rows[0].sha256, `execution pin changed: ${name}`);
      return { path, sha256: actual };
    });
  }
  const { settleOwnedScope, superviseOwnedLaunch } = await import(`${repo}/scripts/mainline-served-lifecycle.mjs`);
  signal.throwIfAborted();
  let slice = await systemctl('show', 'app.slice', '-p', 'ControlGroup', '--value');
  if (slice.exitCode === 0 && !slice.stdout.trim()) {
    slice = await systemctl('show', '-p', 'ControlGroup', '--value', '--', '-.slice');
    if (slice.stdout.trim()) slice.stdout = `${slice.stdout.trim()}/app.slice`;
  }
  sliceExit = slice.exitCode;
  const slicePath = slice.stdout.trim();
  assert(sliceExit === 0 && /^\/user\.slice\/(?:[\w.@-]+\/)+app\.slice$/.test(slicePath)
    && fs.existsSync('/sys/fs/cgroup/cgroup.controllers'), 'cannot identify app.slice for owned scope');
  group = `${slicePath}/${unit}`;
  report = await superviseOwnedLaunch({
    signal,
    start(adopt) {
      const descriptors = [];
      let primary;
      try {
        for (const stream of ['stdout', 'stderr']) descriptors.push(fs.openSync(`${out}/live-check.${stream}.log`, 'wx', 0o600));
        const child = spawn('/usr/bin/timeout', [
          '--foreground', '--signal=TERM', '--kill-after=2', '125',
          '/usr/bin/systemd-run', '--user', '--scope', '--quiet', '--slice=app.slice', `--unit=${unit}`,
          '--property=MemoryMax=4G', '--property=MemorySwapMax=0', '--property=CPUQuota=200%',
          '--property=TasksMax=96', '--property=RuntimeMaxSec=130',
          '/usr/bin/timeout', '--foreground', '--signal=TERM', '--kill-after=2', '120',
          '/usr/bin/env', '-i', 'PATH=/usr/bin:/bin', 'HOME=/home/administrator', 'LANG=C.UTF-8', 'TZ=Asia/Shanghai',
          'NODE_OPTIONS=--max-old-space-size=2048 --v8-pool-size=1', 'UV_THREADPOOL_SIZE=2',
          'FAMS_MAINLINE_LIVE_CHECK=669-v1', `FAMS_MAINLINE_SERVED_JOB=${jobId}`, `FAMS_MAINLINE_SERVED_OUT=${sc ? out : ''}`,
          `FAMS_MAINLINE_SERVED_TOOL_PINS=${JSON.stringify(toolPins ?? null)}`,
          '/usr/bin/node', `${repo}/scripts/verify-mainline-served.mjs`, ...(sc ? ['--sc', planSha256] : [planSha256]),
        ], { stdio: ['ignore', ...descriptors] });
        const finished = new Promise((resolve, reject) => {
          child.once('error', reject);
          child.once('close', (code, signal) => resolve({ code, signal }));
        });
        const transport = { finished, terminate: name => child.kill(name), detach: () => child.unref() };
        adopt(transport);
        return transport;
      } catch (error) {
        primary = error;
        throw error;
      } finally {
        const failures = [];
        for (const fd of descriptors) {
          try { fs.closeSync(fd); }
          catch (error) { failures.push(error); }
        }
        if (failures.length) throw new AggregateError([...(primary ? [primary] : []), ...failures],
          primary?.message ?? 'spawned transport log descriptor close failed');
      }
    },
    cleanup: () => settleOwnedScope({ observe, stop: () => systemctl('stop', unit), group }),
  });
} catch (error) {
  preflightError = error.message;
}
const { observations = [], stop = null, cleanupVerified = false } = report?.scopeCleanup ?? {};
const last = observations.at(-1);
const driverExit = report?.transportResult?.code ?? null;
if (!preflightError && sc && out) {
  try {
    for (const name of ['SC_ROLLBACK_IN_PROGRESS_20261201_ATTEMPT4.json', 'SC_ROLLBACK_RESULT_20261201_ATTEMPT4.json']) {
      assert(!fs.lstatSync(`${audit}/${name}`, { throwIfNoEntry: false }), `rollback state present: ${name}`);
    }
  } catch (error) { rollbackError = error.message; }
}
const primaryError = report?.primary ?? preflightError ?? (driverExit !== 0
  ? `scope launcher exit: ${driverExit ?? report?.transportResult?.signal ?? 'unknown'}` : rollbackError ?? null);
const status = interruption?.code ?? (preflightError ? 2 : driverExit || (primaryError || !cleanupVerified ? 1 : 0));
if (out) {
  fs.writeFileSync(`${out}/live-check-launcher.json`, JSON.stringify({
    at: new Date().toISOString(), status: status ? 'failed' : 'passed', exitCode: driverExit, wrapperExitCode: status,
    planSha256, scope: unit, toolPins: toolPins ?? null, launchAttempted: report?.launched ?? false, interruption,
    primaryError, rollbackError: rollbackError ?? null,
    transportCleanupError: report?.transportCleanupError ?? null, scopeCleanupError: report?.scopeCleanupError ?? null,
    transportUnsettled: report?.transportUnsettled ?? false, transportDetached: report?.transportDetached ?? false,
    scopeState: last?.systemd.stdout ?? '', scopeObservationExit: last?.systemd.exitCode ?? null,
    sliceObservationExit: sliceExit ?? null, expectedControlGroup: group ?? null, observations, stop, cleanupVerified,
    productionReadScope: '669 finite frontend only', businessDatabaseAccess: false,
  }, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
}
if (primaryError) console.error(primaryError);
process.exitCode = status;
if (report?.transportUnsettled) process.exit(status || 1);
NODE
