import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  assertScPlan, browserToolchain, captureScProcesses, filePin, jsonBytes, loadScBundle, makeScPlan, recoveryLibrary,
  repo, scFileSpecs, servedToolNames, startup, target,
} from './prepare-mainline-publication.mjs';
import {
  assertRollbackUnstarted, awaitTrackedStartup, commitPostcondition, commitTracked, executeScTransaction, readRecoveryPackage,
  leaseNeedsRecovery, stopTracked, verifyRollbackBindings, verifyRollbackFrontend, waitForReadonlyRuntime, waitForIndex,
} from './execute-mainline-publication.mjs';

// Only technical receipts and the reviewed library need mapping. No production
// directory, candidate financial bytes, PID files, listeners or services are used.
const [fixtureRoot, ...extra] = process.argv.slice(2);
assert(fixtureRoot && path.isAbsolute(fixtureRoot) && !extra.length, 'pass the absolute technical fixture directory');
const fixtures = new Map([
  ['SC_STABLE_CANDIDATE_ENGINEERING_ACCEPTANCE_20261201.json', 'acceptance.json'],
  ['source-identity.json', 'source-identity.json'],
  ['normal-build-manifest.json', 'normal-build-manifest.json'],
  ['launcher-result.json', 'launcher-result.json'],
  ['runtime-build.json', 'runtime-build.json'],
  ['669_FAMS_FRONTEND_CONTINUING_AUTHORIZATION.md', '669.md'],
  ['G1_INPUT_MANIFEST.json', 'G1_INPUT_MANIFEST.json'],
]);
const scriptNames = ['prepare-mainline-publication.mjs', 'execute-mainline-publication.mjs', 'mainline-publication-safety.mjs', ...servedToolNames];
function technicalRead(filename) {
  const name = path.basename(filename);
  if (scriptNames.includes(name)) {
    assert.equal(filename, repo + '/scripts/' + name);
    return fs.readFileSync(new URL('./' + name, import.meta.url));
  }
  if (filename === recoveryLibrary) return fs.readFileSync(path.join(fixtureRoot, 'frontend-publication-v2.mjs'));
  if (filename === browserToolchain.root + '/SHA256SUMS') return fs.readFileSync(path.join(fixtureRoot, 'toolchain-SHA256SUMS'));
  assert(fixtures.has(name), 'unexpected fixture access: ' + filename);
  return fs.readFileSync(path.join(fixtureRoot, fixtures.get(name)));
}

const checks = [];
async function check(name, run) {
  await run();
  checks.push({ name, status: 'passed' });
}
const bundle = loadScBundle(technicalRead);
const fakeProcesses = {
  readPid: () => null,
  pidMode: () => 0o640,
  identify: () => null,
  members: () => [],
  listeners: () => [],
  ownedListener: () => { throw new Error('owner inspection on an absent listener'); },
  unregistered: () => [],
  uid: 1000,
  boot: () => 'isolated-boot',
  network: () => 'isolated-network',
};
const absentProcesses = captureScProcesses(fakeProcesses);
const rows = scFileSpecs(bundle);
const oldIndex = filePin(Buffer.from('original index'));
const captured = {
  files: rows.map(row => ({ ...row, bytes: row.bytes ?? 42, previous: row.kind === 'entry_html' ? oldIndex : null,
    previousMode: row.kind === 'entry_html' ? 0o644 : null })),
  preserved: [{ relative: 'frontend/src/pages/Dashboard.tsx',
    bytes: 24584, sha256: 'eeed66d9ec16250d9046e0c22f97e702a50b919b99da22bdd8c8b96eaf0d6f0b' }],
  sourcePins: [], inputPaths: bundle.manifest.inputRows.map(row => row.path), originalIndexSha256: oldIndex.sha256,
};
const sealed = makeScPlan(bundle, captured, absentProcesses, '2026-12-01T10:00:00.000Z');

await check('acceptance, source, build, runtime and ten admitted inputs bind to 056', () => {
  assert.equal(sealed.jobId, 'fams-mainline-integration-056');
  assert.equal(bundle.identity.mode, 'sc-ui');
  assert.equal(bundle.build.artifacts.length, 56);
  assert.equal(rows.filter(row => row.kind === 'sealed_display_input').length, 10);
  assert.equal(rows.at(-1).kind, 'entry_html');
  assert.deepEqual(sealed.browserToolchain, browserToolchain);
  assert.equal(sealed.normalStartupDependencies.length, 14);
  assert.equal(sealed.normalStartupDependencies[0].sha256, '096985df17d3ba02c437de4b25f22cde3c99eb0d958172cac1333ed3feb20220');
  assert(servedToolNames.every(name => sealed.toolPins.some(row => row.path === repo + '/scripts/' + name)));
  assertScPlan(sealed, bundle, captured, absentProcesses);
});
for (const name of ['SC_STABLE_CANDIDATE_ENGINEERING_ACCEPTANCE_20261201.json', 'normal-build-manifest.json',
  'frontend-publication-v2.mjs', 'SHA256SUMS']) {
  await check('rejects bad pin for ' + name, () => {
    assert.throws(() => loadScBundle(file => {
      const bytes = technicalRead(file);
      return path.basename(file) === name ? Buffer.concat([bytes, Buffer.from(' ')]) : bytes;
    }), /PIN_MISMATCH/);
  });
}
await check('executor changes invalidate a fixed plan tool identity', () => {
  const alteredBundle = loadScBundle(file => {
    const bytes = technicalRead(file);
    return file.endsWith('/execute-mainline-publication.mjs') ? Buffer.concat([bytes, Buffer.from(' ')]) : bytes;
  });
  assert.throws(() => assertScPlan(sealed, alteredBundle, captured, absentProcesses), /SC_PLAN_OR_TARGET_CAS_CONFLICT/);
});
await check('served tool drift invalidates publish but preserves original rollback tool bindings', () => {
  const alteredRead = file => {
    const bytes = technicalRead(file);
    return file.endsWith('/verify-mainline-served.mjs') ? Buffer.concat([bytes, Buffer.from(' ')]) : bytes;
  };
  assert.throws(() => assertScPlan(sealed, loadScBundle(alteredRead), captured, absentProcesses), /SC_PLAN_OR_TARGET_CAS_CONFLICT/);
  assert.deepEqual(loadScBundle(alteredRead, sealed.toolPins).identityPins.toolPins, sealed.toolPins);
});
await check('Dashboard build override remains distinct from the preserved target and native source', () => {
  assert.match(sealed.buildComposition.buildSource.sha256, /^b8bc6a50/);
  assert.match(sealed.buildComposition.preservedNativeSources[0].sha256, /^eeed66d9/);
  assert.equal(sealed.buildComposition.preservedNativeSources[0].sha256, captured.preserved[0].sha256);
  assert(rows.every(row => row.relative !== captured.preserved[0].relative));
  const drift = { ...captured, preserved: [{ ...captured.preserved[0], sha256: sealed.buildComposition.buildSource.sha256 }] };
  assert.throws(() => assertScPlan(sealed, bundle, drift, absentProcesses), /SC_PLAN_OR_TARGET_CAS_CONFLICT/);
});
await check('rejects an unlisted path and duplicate case-folded target', () => {
  for (const [asset, reason] of [
    [{ ...bundle.build.artifacts[0], path: '../../src/pages/Dashboard.tsx' }, /SC_SCOPE_REFUSED/],
    [{ ...bundle.build.artifacts[0], path: bundle.build.artifacts[0].path.replace('Actual', 'actual') }, /SC_DUPLICATE_TARGET/],
  ]) {
    assert.throws(() => scFileSpecs({ ...bundle, build: { ...bundle.build, artifacts: [...bundle.build.artifacts, asset] } }), reason);
  }
  const edited = structuredClone(sealed);
  edited.files[0].relative = 'frontend/src/pages/Assets.tsx';
  assert.throws(() => assertScPlan(edited, bundle, captured, absentProcesses), /SC_PLAN_OR_TARGET_CAS_CONFLICT/);
});
await check('rejects original target CAS drift before stop', () => {
  const changed = captured.files.map(row => row.kind === 'entry_html'
    ? { ...row, previous: filePin(Buffer.from('external change')) } : row);
  assert.throws(() => assertScPlan(sealed, bundle, { ...captured, files: changed }, absentProcesses), /SC_PLAN_OR_TARGET_CAS_CONFLICT/);
});
await check('stale frontend PID, group absent, and empty ports permit a frontend-only plan', () => {
  const processes = captureScProcesses({ ...fakeProcesses,
    readPid: relative => relative.endsWith('frontend.pid') ? Buffer.from('923\n') : null });
  assert.deepEqual(processes.states.map(row => row.state), ['absent', 'absent', 'absent']);
  assert.equal(processes.states[0].pid, 923);
  assert.deepEqual(sealed.startup, startup());
  assert.equal(sealed.startup.executable, '/usr/bin/node');
  assert.equal(sealed.startup.cwd, target + '/frontend');
  assert.deepEqual(sealed.startup.args, ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '3000', '--strictPort']);
  assert.equal(sealed.startup.env.FAMS_CONTROLLER_PORT, '4011');
  assert.equal(sealed.backendRestartAllowed, false);
  assert.equal(sealed.controllerRestartAllowed, false);
});
const frontendListener = { table: 'tcp', address: '0100007F:0BB8', inode: '8361' };
const originalFrontend = {
  pid: 923, pgid: 923, startTime: '17694', ppid: 1, uid: 1000,
  cwd: startup().cwd, exe: startup().executable, command: ['node', ...startup().args],
};
const frontendProbe = {
  ...fakeProcesses,
  readPid: relative => relative.endsWith('frontend.pid') ? Buffer.from('923\n') : null,
  identify: () => originalFrontend,
  members: () => [originalFrontend],
  listeners: port => port === 3000 ? [frontendListener] : [],
  ownedListener: () => [{ ...frontendListener, heldByExpectedPid: true }],
};
const runningState = captureScProcesses(frontendProbe).states[0];
await check('rejects foreign PID, unknown listener, and unregistered frontend', () => {
  assert.throws(() => captureScProcesses({ ...frontendProbe, identify: () => ({ ...originalFrontend, uid: 1001 }) }), /foreign PID uid/);
  assert.throws(() => captureScProcesses({ ...frontendProbe, identify: () => ({ ...originalFrontend, command: ['node', 'foreign.js'] }) }), /foreign PID argv/);
  assert.throws(() => captureScProcesses({ ...fakeProcesses, listeners: port => port === 3000 ? [frontendListener] : [] }), /unknown or foreign listener/);
  assert.throws(() => captureScProcesses({ ...fakeProcesses, unregistered: () => [923] }), /unregistered service/);
  assert.throws(() => captureScProcesses({ ...frontendProbe, ownedListener: () => [{ ...frontendListener, heldByExpectedPid: false }] }), /foreign listener/);
  for (const port of [4000, 4011]) {
    assert.throws(() => captureScProcesses({ ...fakeProcesses, listeners: requested => requested === port ? [frontendListener] : [] }),
      /unknown or foreign listener/);
  }
  assert.throws(() => captureScProcesses({ ...frontendProbe,
    members: () => [originalFrontend, { ...originalFrontend, pid: 1111, uid: 1001 }] }), /foreign frontend group uid/);
});

function simulate(original, { primary, journal, restoreError, recoveryError, preStopError, stopError, launchError,
  commitError, rollbackPreflight, explicitRollback = false } = {}) {
  const calls = [];
  let state = explicitRollback ? 'candidate' : original.state;
  let pid = explicitRollback ? 924 : original.pid;
  let index = explicitRollback ? 'candidate' : 'original';
  const record = (phase, value) => {
    calls.push(phase);
    if (journal && (phase === 'publication_failed' || phase === 'cleanup')) throw journal;
    return value;
  };
  const operations = {
    verifyBeforeStop() { if (preStopError) throw preStopError; },
    backup: () => record('backup'),
    event: record,
    async stopOriginal() { record('stop-original'); state = 'absent'; },
    install(installed) {
      record('install'); installed.push('index'); index = 'candidate';
      if (commitError) throw commitError;
    },
    async startFrontend(capture) {
      record('launch-frontend'); state = 'candidate'; pid = 924;
      const identity = { pid };
      capture({ pid, identity, members: [identity] });
      if (launchError) throw launchError;
    },
    verifyServed() { if (primary) throw primary; return { finite: true }; },
    writeSuccess: () => record('result', { status: 'PUBLISHED_FINITE_READONLY_VERIFIED' }),
    verifyRollback() { record('validate-publication-and-recovery'); rollbackPreflight?.(); return ['index']; },
    beginRollback() { record('write-rollback-marker'); },
    writeRollbackSuccess() { return record('write-rollback-result', { status: 'ROLLED_BACK_VERIFIED' }); },
    async stopForRecovery(attempt) {
      record(attempt ? 'stop-attempt-frontend' : 'verify-no-attempt');
      if (stopError) throw stopError;
      state = 'absent';
      return { remainingMembers: [], listeners: [] };
    },
    restoreFiles(installed) {
      record('restore-files');
      assert.deepEqual(installed, ['index']);
      if (restoreError) throw restoreError;
      index = 'original';
      return { ready: true, outcomes: [{ relative: 'index', restored: true }], logErrors: [] };
    },
    restorePid() { record('restore-pid'); pid = original.pid; },
    async reconcileOriginal(previous, capture) {
      assert.equal(index, 'original', 'cannot restart an incompletely recovered version');
      if (previous.state === 'running') {
        record('restart-original-frontend');
        state = 'running';
        pid = 925;
        capture({ pid, identity: { pid }, members: [{ pid }] });
      }
      if (recoveryError) throw recoveryError;
      return { state };
    },
  };
  const publication = explicitRollback ? { newFrontendIdentity: { pid: 924 }, newFrontendMembers: [{ pid: 924 }] } : null;
  return { calls, observed: () => ({ state, pid, index }), result: executeScTransaction(operations, original, publication) };
}
await check('absent frontend publication starts only frontend', async () => {
  const probe = simulate(absentProcesses.states[0]);
  assert.equal((await probe.result).receipt.status, 'PUBLISHED_FINITE_READONLY_VERIFIED');
  assert.deepEqual(probe.observed(), { state: 'candidate', pid: 924, index: 'candidate' });
  assert.deepEqual(probe.calls, ['backup', 'code_backup_verified', 'install', 'launch-frontend', 'finite_readonly_verified', 'result']);
});
await check('absent frontend is restored to absent with original PID contents on failure', async () => {
  const primary = Error('served check failed');
  const probe = simulate({ ...absentProcesses.states[0], pid: 923 }, { primary });
  const result = await probe.result;
  assert.equal(result.primary, primary);
  assert.deepEqual(result.status.cleanupFailures, []);
  assert.deepEqual(probe.observed(), { state: 'absent', pid: 923, index: 'original' });
  assert(!probe.calls.includes('restart-original-frontend'));
});
await check('running frontend restores old code and restarts only the original frontend on failure', async () => {
  const primary = Error('served check failed');
  const probe = simulate(runningState, { primary });
  const result = await probe.result;
  assert.equal(result.primary, primary);
  assert.deepEqual(result.status.cleanupFailures, []);
  assert.equal(result.status.originalStopped, true);
  assert.deepEqual(probe.observed(), { state: 'running', pid: 925, index: 'original' });
  assert.deepEqual(probe.calls.filter(name => /^(stop-|launch-|restart-)/.test(name)),
    ['stop-original', 'launch-frontend', 'stop-attempt-frontend', 'restart-original-frontend']);
});
await check('pre-stop CAS failure never creates backup or invokes maintenance', async () => {
  const primary = Error('target drift');
  const probe = simulate(runningState, { preStopError: primary });
  assert.equal((await probe.result).primary, primary);
  assert.deepEqual(probe.calls, ['publication_failed', 'cleanup']);
});
await check('journal and restoration errors do not replace the primary error or skip cleanup', async () => {
  const primary = Error('primary failure');
  const probe = simulate(runningState, { primary, journal: Error('journal EIO'), restoreError: Error('foreign drift preserved') });
  const result = await probe.result;
  assert.equal(result.primary, primary);
  assert(result.status.cleanupFailures.some(row => row.error === 'journal EIO'));
  assert(result.status.cleanupFailures.some(row => row.error === 'foreign drift preserved'));
  assert(!probe.calls.includes('restore-pid'));
  assert(!probe.calls.includes('restart-original-frontend'));
});
await check('a failed original restart is stopped and its PID update unwound', async () => {
  const primary = Error('primary failure');
  const probe = simulate(runningState, { primary, recoveryError: Error('original served check failed') });
  const result = await probe.result;
  assert.equal(result.primary, primary);
  assert(result.status.cleanupFailures.some(row => row.error === 'original served check failed'));
  assert(result.status.cleanup.some(row => row.action === 'stop_unverified_restart'));
  assert.deepEqual(probe.observed(), { state: 'absent', pid: 923, index: 'original' });
});

await check('success followed by explicit rollback restores each original frontend state and invalidates served acceptance', async () => {
  for (const original of [absentProcesses.states[0], runningState]) {
    const publication = simulate(original);
    assert.equal((await publication.result).receipt.status, 'PUBLISHED_FINITE_READONLY_VERIFIED');
    const rollback = simulate(original, { explicitRollback: true });
    assert.equal((await rollback.result).receipt.status, 'ROLLED_BACK_VERIFIED');
    const expected = original.state === 'running' ? { state: 'running', pid: 925 } : { state: 'absent', pid: null };
    assert.deepEqual(rollback.observed(), { ...expected, index: 'original' });
    assert(rollback.calls.indexOf('write-rollback-marker') < rollback.calls.indexOf('stop-attempt-frontend'));
    assert(rollback.calls.indexOf('restore-pid') < rollback.calls.indexOf('write-rollback-result'));
    assert(!rollback.calls.includes('result'), 'rollback may not overwrite publication receipt');
  }
  assert.doesNotThrow(() => assertRollbackUnstarted(false, false));
  for (const [marker, result] of [[true, false], [false, true], [true, true]]) {
    assert.throws(() => assertRollbackUnstarted(marker, result), /requires inspection/);
  }
});

await check('a failed stop makes both publication recovery and explicit rollback refuse all file and PID writes', async () => {
  const primary = Error('served failure');
  const stopError = Object.assign(Error('FRONTEND_STOP_NOT_CONFIRMED'), { stopObservation: {
    expectedMembers: [originalFrontend], remainingMembers: [originalFrontend], listeners: [frontendListener],
  } });
  for (const explicitRollback of [false, true]) {
    const probe = simulate(runningState, { primary, stopError, explicitRollback });
    const result = await probe.result;
    assert.equal(result.primary, explicitRollback ? stopError : primary);
    assert.deepEqual(result.status.stopObservation, stopError.stopObservation);
    assert.equal(result.status.needsRecovery, true);
    assert.deepEqual(probe.observed(), { state: 'candidate', pid: 924, index: 'candidate' });
    assert(!probe.calls.includes('restore-files'));
    assert(!probe.calls.includes('restore-pid'));
  }
});

await check('live owned frontend without a listener can roll back but a foreign listener causes zero recovery writes', async () => {
  const receipt = { newFrontendIdentity: originalFrontend, newFrontendMembers: [originalFrontend] };
  for (const foreign of [false, true]) {
    const rollbackPreflight = () => verifyRollbackFrontend(receipt, {
      identify: () => originalFrontend, members: () => [originalFrontend],
      listeners: () => foreign ? [frontendListener] : [],
      ownedListener: () => {
        assert(foreign, 'an absent listener needs no ownership query');
        return [{ ...frontendListener, heldByExpectedPid: false }];
      },
    });
    const probe = simulate(runningState, { explicitRollback: true, rollbackPreflight });
    const result = await probe.result;
    if (foreign) {
      assert.match(result.primary.message, /foreign or non-local rollback listener/);
      for (const action of ['write-rollback-marker', 'stop-attempt-frontend', 'restore-files', 'restore-pid'])
        assert(!probe.calls.includes(action), 'foreign listener caused recovery action: ' + action);
    } else {
      assert.equal(result.receipt.status, 'ROLLED_BACK_VERIFIED');
      assert(probe.calls.includes('restore-files'));
    }
  }
});

await check('lease removal and journal outcomes have distinct recovery classification', () => {
  assert.equal(leaseNeedsRecovery({ ownership: 'committed' }, false), true);
  assert.equal(leaseNeedsRecovery({ ownership: 'unknown' }, false), true);
  // A failed journal append after confirmed removal must not resurrect the lease.
  assert.equal(leaseNeedsRecovery({ ownership: 'committed' }, true), false);
  assert.equal(leaseNeedsRecovery({ ownership: 'unwritten' }, false), false);
  assert.equal(leaseNeedsRecovery(undefined, false), false);
});

await check('cold readonly initialization uses the existing startup/read deadline and rejects expired or invalid gates', async () => {
  let time = 0, calls = 0;
  const attempt = { identity: originalFrontend, deadline: 15000 };
  const ready = await waitForReadonlyRuntime(attempt, 'runtime-pin', () => {}, async (...args) => {
    calls++;
    assert.equal(args[1], '/api/v1/research-history');
    assert.equal(args[2], 401);
    assert.equal(args[4], 'runtime-pin');
    assert.equal(args[5], 10000);
    time = 5000;
    return { bytes: Buffer.from('{"code":"SESSION_REQUIRED"}') };
  }, () => time);
  assert.equal(ready.elapsedMs, 5000);
  assert.equal(calls, 1);
  await assert.rejects(waitForReadonlyRuntime({ ...attempt, deadline: 0 }, 'runtime-pin', () => {},
    () => assert.fail('expired startup made a request'), () => 0), /READONLY_START_DEADLINE/);
  await assert.rejects(waitForReadonlyRuntime(attempt, 'runtime-pin', () => {},
    async () => ({ bytes: Buffer.from('{"code":"UNEXPECTED"}') }), () => 0), /real permission gate/);
  await assert.rejects(waitForReadonlyRuntime(attempt, 'runtime-pin', () => {}, async () => {
    time = attempt.deadline;
    return { bytes: Buffer.from('{"code":"SESSION_REQUIRED"}') };
  }, () => time), /READONLY_START_DEADLINE/);
});

await check('index readiness uses the remaining startup deadline rather than the warm request limit', async () => {
  const body = Buffer.from('synthetic original index');
  const attempt = { identity: originalFrontend, deadline: 15000 };
  for (const scenario of ['cold-ready', 'late', 'wrong-index', 'expired']) {
    let time = scenario === 'expired' ? 15000 : 600;
    let calls = 0;
    const options = { now: () => time, observe: () => originalFrontend, listeners: () => [frontendListener],
      probe: async (...args) => {
        calls++;
        assert.equal(args[5], 14400);
        time = scenario === 'late' ? 15000 : 5700;
        return { bytes: scenario === 'wrong-index' ? Buffer.from('foreign index') : body };
      } };
    const pending = waitForIndex(attempt, filePin(body).sha256, () => {}, options);
    if (scenario === 'cold-ready') await pending;
    else await assert.rejects(pending, scenario === 'wrong-index' ? /served index mismatch/ : /DEADLINE|NOT_READY/);
    assert.equal(calls, scenario === 'expired' ? 0 : 1);
  }
});

await check('stop accepts a pinned orphan, rejects unknown members, refuses a residual group or foreign listener', async () => {
  const child = { ...originalFrontend, pid: 930, ppid: 1, command: ['esbuild', '--service=0.24.0', '--ping'] };
  const attempt = { pid: originalFrontend.pid, members: [originalFrontend, { ...child, ppid: originalFrontend.pid }] };
  for (const scenario of ['owned-orphan', 'unknown-group', 'residual-child', 'foreign-listener']) {
    let time = 0;
    let live = child;
    const signaled = [];
    const options = {
      members: () => live ? [live] : [], identify: pid => pid === child.pid ? live : null,
      signal: pid => { signaled.push(pid); if (scenario !== 'residual-child') live = null; },
      listeners: () => scenario === 'foreign-listener' ? [frontendListener] : [],
      wait: async ms => { time += ms; }, now: () => time, timeout: 90,
    };
    if (scenario === 'owned-orphan') {
      const observation = await stopTracked(attempt, options);
      assert.deepEqual(observation.remainingMembers, []);
      assert.deepEqual(signaled, [child.pid]);
    } else {
      if (scenario === 'unknown-group') live = { ...child, startTime: 'foreign-start' };
      const failure = { 'unknown-group': /UNKNOWN_GROUP_MEMBER/, 'residual-child': /STOP_NOT_CONFIRMED/,
        'foreign-listener': /PORT_NOT_QUIESCENT/ }[scenario];
      await assert.rejects(stopTracked(attempt, options), error => {
        assert.match(error.message, failure);
        assert(error.stopObservation);
        return true;
      });
      if (scenario === 'unknown-group') assert.deepEqual(signaled, []);
    }
  }
});

await check('startup deadline retains a late owned identity for cleanup and preserves the primary launch error', async () => {
  let time = 0;
  const attempt = { deadline: 20, members: [] };
  const notification = { spawned: false };
  const clock = () => time;
  const advance = async ms => { time += ms; };
  await assert.rejects(awaitTrackedStartup(attempt, notification, () => null, clock, advance), /START_DEADLINE/);
  assert.equal(time, 20);
  time = 0;
  await assert.rejects(awaitTrackedStartup(attempt, { spawned: true }, tracked => {
    tracked.identity = originalFrontend;
    time = 21;
    return tracked.identity;
  }, clock, advance), /START_DEADLINE/);
  assert.equal(attempt.identity, originalFrontend, 'late identity must remain available for cleanup');
  const probe = simulate(runningState, { launchError: Error('SC_FRONTEND_START_DEADLINE') });
  const result = await probe.result;
  assert.equal(result.primary.message, 'SC_FRONTEND_START_DEADLINE');
  assert.equal(result.status.newFrontend.pid, 924);
  assert(probe.calls.includes('stop-attempt-frontend'));
  assert.equal(result.status.recovered, true);
});

await check('committed content, PID and lease are recognized by staged inode despite cleanup failure', async () => {
  for (const relative of ['frontend/dist/index.html', 'frontend PID', 'maintenance lease']) {
    const staged = { dev: 1, ino: 2 };
    const next = filePin(Buffer.from(relative));
    assert.equal(commitPostcondition(staged, { identity: staged, pin: next }, null, next.sha256), 'committed');
    assert.equal(commitPostcondition(staged, { identity: { dev: 1, ino: 3 }, pin: next }, null, next.sha256), 'unknown');
    assert.equal(commitPostcondition(staged, null, null, next.sha256), 'unwritten');
  }
  const primary = Object.assign(Error('temporary name cleanup failed'), { secondary: [{ action: 'temporary_cleanup', error: 'EIO' }] });
  const probe = simulate(runningState, { commitError: primary });
  const result = await probe.result;
  assert.equal(result.primary, primary);
  assert.deepEqual(result.status.installed, ['index']);
  assert(result.status.cleanupFailures.some(row => row.action === 'temporary_cleanup'));
  assert.deepEqual(probe.observed(), { state: 'running', pid: 925, index: 'original' });
});

await check('temporary filesystem injection records post-link commit and preserves an unrelated competing inode', () => {
  const root = fs.mkdtempSync('/tmp/sc-publication-commit-');
  try {
    for (const basename of ['index.html', 'fams-frontend.pid', 'lease.json']) {
      const filename = path.join(root, basename);
      const bytes = Buffer.from('fixture ' + basename);
      let effect;
      const failure = Error('injected unlink error');
      assert.throws(() => commitTracked(filename, bytes, null, 0o600, row => { effect = row; },
        undefined, () => { throw failure; }), error => error === failure);
      assert.equal(effect.ownership, 'committed');
      assert.deepEqual(fs.readFileSync(filename), bytes);
      assert.equal(effect.identity.ino, String(fs.statSync(filename, { bigint: true }).ino));
      assert.equal(failure.secondary[0].action, 'temporary_cleanup');
    }
    const filename = path.join(root, 'foreign.html');
    const next = Buffer.from('candidate');
    let effect;
    assert.throws(() => commitTracked(filename, next, null, 0o600, row => { effect = row; },
      () => fs.writeFileSync(filename, next, { flag: 'wx' })), /FILE_CAS_CONFLICT/);
    assert.equal(effect.ownership, 'unknown');
    assert.deepEqual(fs.readFileSync(filename), next);
  } finally {
    fs.rmSync(root, { force: true, recursive: true });
  }
});

await check('rollback bindings reject receipt or member drift and preserve the exact install set', () => {
  const planSha = 'a'.repeat(64);
  const publication = {
    ...bundle.identityPins, status: 'PUBLISHED_FINITE_READONLY_VERIFIED', planSha256: planSha,
    originalProcesses: sealed.processes, servedIndexSha256: bundle.build.indexSha256,
    servedGuideSha256: bundle.build.guideSha256, servedAssets: bundle.build.artifacts.length,
    sameOriginReadonlySession: true, permissionAndPrivateArtifactControls: true,
    installedFiles: sealed.files.map(row => row.relative), newFrontendIdentity: originalFrontend,
    installedModes: sealed.files.map(row => ({ relative: row.relative, mode: 0o600 })),
    newFrontendMembers: [originalFrontend], publishedPidFile: { ...filePin(Buffer.from('923\n')), mode: 0o600 },
    recovery: { manifestSha256: 'a'.repeat(64), originalProcessStateSha256: 'b'.repeat(64),
      originalPidFile: null, verifiedRows: sealed.files.length },
  };
  verifyRollbackBindings(sealed, planSha, bundle, publication);
  assert.throws(() => verifyRollbackBindings(sealed, planSha, bundle, { ...publication, planSha256: 'b'.repeat(64) }));
  assert.throws(() => verifyRollbackBindings(sealed, planSha, bundle, { ...publication, installedFiles: publication.installedFiles.slice(1) }));
  assert.throws(() => verifyRollbackBindings(sealed, planSha, bundle, { ...publication, newFrontendMembers: [originalFrontend, originalFrontend] }));
});

await check('recovery package readback covers row order, candidate, old bytes, original PID and preserved mode', () => {
  const planSha = 'a'.repeat(64);
  const pid = Buffer.from('923\n');
  const original = { ...runningState, pidFile: { ...filePin(pid), mode: 0o640 } };
  const processes = { ...absentProcesses, states: [original, ...absentProcesses.states.slice(1)] };
  const candidate = Buffer.from('new index');
  const previous = Buffer.from('old index');
  const newRuntime = Buffer.from('new runtime');
  const runtime = 'frontend/platform-readonly/runtime.mjs';
  const index = 'frontend/dist/index.html';
  const rows = [
    { relative: runtime, ...filePin(newRuntime), previous: null, previousMode: null },
    { relative: index, ...filePin(candidate), previous: filePin(previous), previousMode: 0o644 },
  ];
  const fixture = new Map([
    ['recovery.json', jsonBytes({ planSha, tempAbsenceVerified: true, rows: [
      { path: runtime, previous: null, next: filePin(newRuntime), mode: 0o600 },
      { path: index, previous: filePin(previous), next: filePin(candidate), mode: 0o644 },
    ] })],
    ['original-process-state.json', jsonBytes({ planSha256: planSha,
      recoveryScope: 'frontend code, private admitted display copies, and frontend PID file', processes, originalPidFile: original.pidFile })],
    ['original-frontend.pid', pid],
    ['next/' + runtime, newRuntime],
    ['next/' + index, candidate],
    [index, previous],
  ]);
  const plan = { files: rows, processes };
  const proof = readRecoveryPackage(plan, planSha, name => fixture.get(name), () => 0o600);
  assert.deepEqual(proof.originalPidBytes, pid);
  assert.equal(proof.proof.verifiedRows, 2);
  assert.equal(proof.proof.originalPidFile.mode, 0o640);
  assert.throws(() => readRecoveryPackage({ ...plan, files: [...rows].reverse() }, planSha, name => fixture.get(name), () => 0o600), /manifest mismatch/);
  assert.throws(() => readRecoveryPackage(plan, planSha, name => fixture.get(name), () => 0o644), /non-private recovery file/);
  for (const name of ['next/' + index, index, 'original-frontend.pid']) {
    assert.throws(() => readRecoveryPackage(plan, planSha, relative => name === relative ? Buffer.from('foreign') : fixture.get(relative), () => 0o600), /pin mismatch/);
  }
});

console.log(JSON.stringify({ status: 'passed', checks }));
