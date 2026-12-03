import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { request } from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  assertFileCas, assertProcessIdentity, freezePublicationFiles, groupMembers,
  listenerEvidence, processIdentity, readRegular, restoreInstalledFile,
  safeTarget, sha256,
} from './mainline-publication-safety.mjs';
import {
  assertScPlan, audit, backupRoot, captureScFiles, captureScProcesses, filePin, frontendMembers, frontendPidPath,
  isEntry, journalName, jsonBytes, leasePath, loadScBundle, planName, readListeners, readOptional, recoveryLibrary,
  regularStat, resultName, rollbackMarkerName, rollbackJournalName, rollbackResultName, scFileSpecs, startup, target,
} from './prepare-mainline-publication.mjs';

const message = error => error instanceof Error ? error.message : String(error);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
const startupMs = 15000;
const stopMs = 10000;

function withClosedFd(fd, action, write) {
  let primary;
  try {
    write(fd);
  } catch (error) { primary = error; }
  try { fs.closeSync(fd); }
  catch (error) {
    if (!primary) primary = error;
    else primary.secondary = [...(primary.secondary ?? []), { action, error: message(error) }];
  }
  if (primary) throw primary;
}

function writeExclusive(filename, bytes, mode, capture, action) {
  withClosedFd(fs.openSync(filename, 'wx', mode), action, fd => {
    capture(inodeEvidence(fs.fstatSync(fd, { bigint: true })));
    fs.fchmodSync(fd, mode);
    fs.writeFileSync(fd, bytes);
    fs.fsyncSync(fd);
  });
}

function writeReceipt(receipt, name = resultName) {
  const filename = safeTarget(audit, name);
  let identity;
  try {
    writeExclusive(filename, jsonBytes(receipt), 0o600, owned => { identity = owned; }, 'receipt_close');
    withClosedFd(fs.openSync(path.dirname(filename), 'r'), 'receipt_directory_close', fs.fsyncSync);
  } catch (primary) {
    if (identity) {
      try {
        assert(sameInode(identity, inodeAt(filename)), 'receipt path changed');
        fs.unlinkSync(filename);
      } catch (error) {
        primary.secondary = [...(primary.secondary ?? []), { action: 'incomplete_receipt_preserved', error: message(error) }];
      }
    }
    throw primary;
  }
}

function sameInode(first, second) {
  return first && second && first.dev === second.dev && first.ino === second.ino;
}

const inodeEvidence = stat => ({ dev: String(stat.dev), ino: String(stat.ino) });
function inodeAt(filename) {
  if (!regularStat(filename)) return null;
  const stat = fs.lstatSync(filename, { bigint: true });
  assert(stat.isFile(), 'inode ceased to be a regular file');
  return inodeEvidence(stat);
}

// The staged inode is proof of ownership if link/rename committed before a
// subsequent error. A matching payload hash alone cannot establish ownership.
export function commitPostcondition(staged, current, expected, next) {
  if (sameInode(staged, current?.identity) && current.pin?.sha256 === next) return 'committed';
  if ((current?.pin?.sha256 ?? null) === expected) return 'unwritten';
  return 'unknown';
}

export function commitTracked(filename, bytes, expected, mode, capture, beforeCommit = () => {}, removeStage = fs.unlinkSync) {
  const temporary = filename + '.fams-sc-' + randomUUID() + '.tmp';
  const next = sha256(bytes);
  let staged;
  let primary;
  const secondary = [];
  let ownership = 'unwritten';
  let currentIdentity;
  let currentMode;
  fs.mkdirSync(path.dirname(filename), { recursive: true });
  try {
    assertFileCas(filename, expected);
    writeExclusive(temporary, bytes, mode, owned => { staged = owned; }, 'temporary_close');
    assertFileCas(temporary, next);
    assertFileCas(filename, expected);
    beforeCommit();
    assertFileCas(filename, expected);
    if (expected === null) fs.linkSync(temporary, filename);
    else fs.renameSync(temporary, filename);
    withClosedFd(fs.openSync(path.dirname(filename), 'r'), 'commit_directory_close', fs.fsyncSync);
  } catch (error) {
    primary = error;
  }
  try {
    currentIdentity = inodeAt(filename);
    ownership = commitPostcondition(staged, currentIdentity ? { identity: currentIdentity, pin: filePin(readRegular(filename)) } : null, expected, next);
    currentMode = currentIdentity ? regularStat(filename).mode & 0o777 : null;
    assert(primary || ownership === 'committed', 'SC_COMMIT_NOT_CONFIRMED');
  } catch (error) {
    ownership = 'unknown';
    if (primary) secondary.push({ action: 'commit_observation', error: message(error) });
    else primary = error;
  }
  capture({ ownership, sha256: next, filename, identity: currentIdentity ?? null, mode: currentMode ?? null });
  try {
    const remaining = inodeAt(temporary);
    if (remaining) {
      assert(sameInode(staged, remaining), 'unverified temporary file preserved: ' + temporary);
      removeStage(temporary);
    }
  } catch (error) {
    if (primary) secondary.push({ action: 'temporary_cleanup', error: message(error), temporary });
    else {
      primary = error;
      secondary.push({ action: 'temporary_cleanup', error: message(error), temporary });
    }
  }
  if (primary) {
    primary.secondary = [...(primary.secondary ?? []), ...secondary];
    throw primary;
  }
}

function sameProcess(pinned, current) {
  return pinned && ['pid', 'uid', 'startTime', 'pgid', 'cwd', 'exe'].every(key => pinned[key] === current[key])
    && JSON.stringify(pinned.command) === JSON.stringify(current.command);
}

async function until(deadline, probe, failure, now = () => performance.now(), wait = pause) {
  while (now() < deadline) {
    const result = probe();
    if (result && now() < deadline) return result;
    const remaining = deadline - now();
    if (remaining > 0) await wait(Math.min(50, remaining));
  }
  throw new Error(failure);
}

export async function stopTracked(attempt, {
  members = groupMembers, identify = processIdentity, signal = pid => process.kill(pid, 'SIGTERM'),
  listeners = readListeners, now = () => performance.now(), wait = pause, timeout = stopMs,
} = {}) {
  const observed = { expectedMembers: attempt?.members ?? [], signaledMembers: [], remainingMembers: [], listeners: [] };
  const observe = () => {
    const live = attempt?.pid ? identify(attempt.pid) : null;
    const group = attempt?.pid ? members(attempt.pid) : [];
    observed.remainingMembers = live && !group.some(row => row.pid === live.pid) ? [...group, live] : group;
    observed.listeners = listeners(3000);
    for (const member of observed.remainingMembers) {
      assert(observed.expectedMembers.some(pinned => sameProcess(pinned, member)), 'SC_UNKNOWN_GROUP_MEMBER');
    }
    return observed.remainingMembers;
  };
  try {
    const deadline = now() + timeout;
    for (const member of observe()) {
      assert(now() < deadline, 'FRONTEND_STOP_NOT_CONFIRMED');
      const current = identify(member.pid);
      if (!current) continue;
      assert(sameProcess(member, current), 'SC_STOP_IDENTITY_CHANGED');
      try { signal(member.pid); observed.signaledMembers.push(member); }
      catch (error) { if (error.code !== 'ESRCH') throw error; }
    }
    await until(deadline, () => observe().length === 0, 'FRONTEND_STOP_NOT_CONFIRMED', now, wait);
    assert.equal(observed.listeners.length, 0, 'SC_PORT_NOT_QUIESCENT');
    return observed;
  } catch (error) {
    error.stopObservation = observed;
    throw error;
  }
}

function observeAttempt(attempt) {
  const leader = attempt.pid ? processIdentity(attempt.pid) : null;
  if (!leader) return null;
  if (attempt.identity) assert(sameProcess(attempt.identity, leader), 'SC_FRONTEND_IDENTITY_CHANGED');
  else {
    const launch = startup();
    assert.equal(leader.ppid, process.pid, 'SC_FRONTEND_NOT_DIRECT_CHILD');
    assert.equal(leader.uid, process.getuid());
    assert.equal(leader.pgid, leader.pid);
    assert.equal(leader.cwd, launch.cwd);
    assert.equal(leader.exe, launch.executable);
    assert.deepEqual(leader.command, [launch.executable, ...launch.args]);
    attempt.identity = leader;
    attempt.members = [leader];
  }
  for (const member of frontendMembers(leader, groupMembers(leader.pgid))) {
    if (!attempt.members.some(pinned => sameProcess(pinned, member))) attempt.members.push(member);
  }
  return leader;
}

export async function awaitTrackedStartup(attempt, notification, observe = observeAttempt, now = () => performance.now(), wait = pause) {
  return until(attempt.deadline, () => {
    if (notification.error) throw notification.error;
    const identity = observe(attempt);
    return notification.spawned && identity;
  }, 'SC_FRONTEND_START_DEADLINE', now, wait);
}

// The same state machine is exercised by the isolated controls with in-memory
// operations. Only the real frontend adapter below has launch/stop capabilities.
export async function executeScTransaction(ops, original, publication = null) {
  const status = {
    originalState: original.state, stopAttempted: false, originalStopped: false,
    installed: [], uncertainWrites: [], newFrontend: null, newAttempt: null, restartedFrontend: null,
    stopObservation: null, cleanup: [], cleanupFailures: [], recovered: false,
  };
  const cleanup = async (action, run) => {
    let result;
    try {
      result = await run();
      status.cleanup.push({ action, result });
    } catch (error) {
      status.cleanupFailures.push({ action, error: message(error) });
      if (error.stopObservation) status.stopObservation = error.stopObservation;
      status.cleanupFailures.push(...(error.secondary ?? []));
    }
    try { ops.event('cleanup', { action, result, failures: status.cleanupFailures }); }
    catch (error) { status.cleanupFailures.push({ action: 'journal:' + action, error: message(error) }); }
    return result;
  };
  const recover = async attempt => {
    status.stopObservation = await ops.stopForRecovery(attempt);
    const files = await ops.restoreFiles(status.installed, attempt);
    status.recoveryFiles = files.outcomes;
    const barrier = files.outcomes?.find(row => row.stopObservation);
    if (barrier) status.stopObservation = barrier.stopObservation;
    status.cleanupFailures.push(...(files.logErrors ?? []).map(row => ({ action: 'journal:file_recovery', ...row })));
    assert(files.ready && !status.uncertainWrites.length, 'SC_FILE_RECOVERY_INCOMPLETE');
    ops.restorePid(attempt);
    const originalState = await ops.reconcileOriginal(original, next => { status.restartedFrontend = next; });
    status.recovered = true;
    return originalState;
  };
  try {
    if (publication) {
      status.installed = ops.verifyRollback(publication);
      status.newFrontend = publication.newFrontendIdentity;
      status.newAttempt = { pid: status.newFrontend.pid, identity: status.newFrontend, members: publication.newFrontendMembers };
      ops.beginRollback();
      const restored = await recover(status.newAttempt);
      return { receipt: ops.writeRollbackSuccess(status, restored), status };
    }
    ops.verifyBeforeStop();
    await ops.backup();
    ops.event('code_backup_verified');
    ops.verifyBeforeStop();
    if (original.state === 'running') {
      status.stopAttempted = true;
      status.originalStopObservation = await ops.stopOriginal(original);
      status.originalStopped = true;
      ops.event('original_frontend_stopped', { identity: original.identity });
    }
    await ops.install(status.installed, status.uncertainWrites);
    await ops.startFrontend(attempt => { status.newAttempt = attempt; });
    status.newFrontend = status.newAttempt.identity;
    const verification = await ops.verifyServed(status.newAttempt);
    ops.event('finite_readonly_verified', { verification, newFrontendIdentity: status.newFrontend });
    const receipt = ops.writeSuccess(status, verification);
    return { receipt, status };
  } catch (primary) {
    if (primary.stopObservation) status.stopObservation = primary.stopObservation;
    status.cleanupFailures.push(...(primary.secondary ?? []));
    await cleanup('journal_primary_error', () => ops.event('publication_failed', { error: message(primary) }));
    status.newFrontend ??= status.newAttempt?.identity ?? null;
    const changed = status.stopAttempted || status.installed.length > 0 || status.uncertainWrites.length || status.newAttempt;
    if (!publication && changed) {
      if (status.stopAttempted && !status.originalStopped && !status.newAttempt && !status.installed.length) {
        await cleanup('verify_original_after_stop_error', async () => {
          const originalState = await ops.checkOriginalAfterStopError(original);
          if (originalState) { status.recovered = true; return originalState; }
          return recover({ pid: original.pid, identity: original.identity, members: original.members });
        });
      } else await cleanup('recover_after_publication_failure', () => recover(status.newAttempt));
    }
    if (status.restartedFrontend && !status.recovered) {
      await cleanup('stop_unverified_restart', async () => {
        await ops.stopForRecovery(status.restartedFrontend);
        ops.restorePid(status.restartedFrontend);
      });
    }
    status.needsRecovery = Boolean(publication || (changed && !status.recovered));
    return { primary, status };
  }
}

function verifiedFrontend(identity) {
  assertProcessIdentity(identity);
  const listeners = listenerEvidence(identity.pid, 3000);
  assert(listeners.every(row => row.table === 'tcp' && row.address === '0100007F:0BB8'), 'frontend must listen only on 127.0.0.1:3000');
}

export function verifyRollbackFrontend(receipt, {
  identify = processIdentity, members = groupMembers, listeners = readListeners, ownedListener = listenerEvidence,
} = {}) {
  const expected = receipt.newFrontendIdentity;
  const identity = identify(expected.pid);
  const group = members(expected.pgid);
  const observed = listeners(3000);
  if (identity) assert(sameProcess(expected, identity), 'published frontend changed');
  assert(group.every(member => receipt.newFrontendMembers.some(pinned => sameProcess(pinned, member))),
    'published frontend has unknown members');
  if (observed.length) {
    assert(identity, 'listener present after published leader exit');
    const owned = ownedListener(expected.pid, 3000);
    assert.deepEqual(owned.map(({ heldByExpectedPid, ...row }) => row), observed, 'rollback listener set changed');
    assert(owned.every(row => row.heldByExpectedPid && row.table === 'tcp' && row.address === '0100007F:0BB8'),
      'foreign or non-local rollback listener');
  }
  return { identity, members: group, listeners: observed };
}

export function leaseNeedsRecovery(effect, released) {
  return effect?.ownership === 'unknown' || effect?.ownership === 'committed' && !released;
}

const origin = 'http://127.0.0.1:3000';
const history = '/api/v1/research-history';
const runtimeHeader = 'x-fams-readonly-runtime-sha256';
export async function boundedRequest(identity, relative, status, init = {}, runtimeSha = null, timeout = 3000) {
  verifiedFrontend(identity);
  // Open a direct local socket regardless of the executor's proxy environment.
  const result = await new Promise((resolve, reject) => {
    const outgoing = request({ hostname: '127.0.0.1', port: 3000, path: relative, agent: false,
      ...init, signal: AbortSignal.timeout(timeout) }, response => {
      response.on('error', reject);
      if (response.statusCode !== status || (runtimeSha && response.headers[runtimeHeader] !== runtimeSha)) {
        response.destroy();
        reject(new Error('unexpected served status or runtime identity: ' + relative));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > 32 * 1024 * 1024) response.destroy(new Error('served response too large: ' + relative));
        else chunks.push(chunk);
      });
      response.on('end', () => resolve({ headers: response.headers, bytes: Buffer.concat(chunks) }));
    });
    outgoing.on('error', reject);
    outgoing.end();
  }).catch(error => {
    const failure = new Error(`frontend ${init.method ?? 'GET'} ${relative}: ${message(error)}`, { cause: error });
    failure.name = error.name ?? 'Error';
    throw failure;
  });
  verifiedFrontend(identity);
  return result;
}

export async function waitForIndex(attempt, indexSha, verifyPeers, {
  now = () => performance.now(), observe = observeAttempt, listeners = readListeners, probe = boundedRequest, wait = pause,
} = {}) {
  while (now() < attempt.deadline) {
    verifyPeers();
    const identity = observe(attempt);
    assert(identity, 'SC_FRONTEND_DISAPPEARED_DURING_START');
    if (listeners(3000).length) {
      const remaining = Math.floor(attempt.deadline - now());
      assert(remaining > 0, 'SC_FRONTEND_START_DEADLINE');
      const { bytes } = await probe(identity, '/', 200, {}, null, remaining);
      assert(now() < attempt.deadline, 'SC_FRONTEND_START_DEADLINE');
      assert.equal(sha256(bytes), indexSha, 'served index mismatch');
      return;
    }
    await wait(Math.min(50, Math.max(0, attempt.deadline - now())));
  }
  throw new Error('FRONTEND_LISTENER_NOT_READY');
}

export async function waitForReadonlyRuntime(attempt, runtimeSha, verifyPeers,
  probe = boundedRequest, now = () => performance.now()) {
  verifyPeers();
  const started = now();
  const remaining = Math.floor(attempt.deadline - started);
  assert(remaining > 0, 'SC_READONLY_START_DEADLINE');
  const { bytes } = await probe(attempt.identity, history, 401, {}, runtimeSha, Math.min(10000, remaining));
  assert(now() < attempt.deadline, 'SC_READONLY_START_DEADLINE');
  assert.equal(JSON.parse(bytes).code, 'SESSION_REQUIRED', 'readonly initialization must prove the real permission gate');
  verifyPeers();
  return { elapsedMs: now() - started, request: 'GET ' + history, expectedStatus: 401, researchReadLimitMs: 10000 };
}

async function verifyFinite(attempt, bundle, verifyPeers) {
  const { build } = bundle;
  await waitForIndex(attempt, build.indexSha256, verifyPeers);
  const identity = attempt.identity;
  const readonlyInitialization = await waitForReadonlyRuntime(attempt, build.runtime.sha256, verifyPeers);
  for (const row of [...build.artifacts, { path: 'fams-user-guide.html', sha256: build.guideSha256 }]) {
    const { bytes } = await boundedRequest(identity, '/' + row.path, 200);
    assert.equal(sha256(bytes), row.sha256, 'served asset mismatch: ' + row.path);
  }
  const runtimeSha = build.runtime.sha256;
  const bootstrap = history + '/session';
  const json = async (url, status, init) => {
    const { bytes } = await boundedRequest(identity, url, status, init, runtimeSha);
    return JSON.parse(bytes);
  };
  assert.equal((await json(bootstrap, 403, { method: 'POST', headers: { Origin: 'http://localhost:3000' } })).code, 'ORIGIN_REJECTED');
  const session = await boundedRequest(identity, bootstrap, 200, { method: 'POST', headers: { Origin: origin } }, runtimeSha);
  assert.deepEqual(JSON.parse(session.bytes).scopes, ['research-history:read']);
  assert.equal(session.headers['set-cookie']?.length, 1);
  const setCookie = session.headers['set-cookie'][0];
  assert.match(setCookie ?? '', /^fams_readonly=[^;]+; Path=\/api\/v1\/; HttpOnly; SameSite=Strict;/);
  const auth = { headers: { Cookie: setCookie.split(';')[0], Origin: origin } };
  const catalog = await json(history, 200, auth);
  assert.equal(catalog.consumptionMode, 'read_only');
  assert.equal(catalog.inputs.manifestCrossCheck, 'matched');
  assert.deepEqual(catalog.strategies.map(row => row.strategyKey).sort(), [
    'dividend_low_vol_cn', 'equity_leader_policy_cycle_cn', 'industry_etf_rotation_cn', 'permanent_portfolio', 'qqq_us_index_research',
  ]);
  assert(catalog.strategies.every(row => row.versionCount === 1 && row.executionEligible === false), 'catalog incomplete or scope expanded');
  const capabilities = await json('/api/v1/platform-performance/capabilities', 200, auth);
  assert.equal(capabilities.supported, false);
  assert.equal(capabilities.status, 'source_unavailable');
  assert.equal((await json('/api/v1/platform-performance/actual', 403, auth)).code, 'SCOPE_REQUIRED');
  for (const relative of ['/' + build.runtime.path.slice('frontend/'.length),
    ...bundle.manifest.inputRows.map(row => '/platform-readonly/repository/' + row.path),
    '/platform-readonly/repository/docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json']) {
    const { bytes } = await boundedRequest(identity, relative, 404);
    assert.equal(JSON.parse(bytes).code, 'NOT_PUBLIC');
  }
  verifyPeers();
  return {
    servedIndexSha256: build.indexSha256, runtimeSha256: runtimeSha, servedGuideSha256: build.guideSha256,
    servedAssets: build.artifacts.length, sameOriginReadonlySession: true, catalogStrategies: catalog.strategies.length,
    readonlyInitialization,
    permissionAndPrivateArtifactControls: true, actualSavedRunPositive: 'UNVERIFIED', actualAccountPositive: 'UNVERIFIED',
    liveAuthenticatedUiVerified: false, humanAcceptance: false, controllerRequests: 0,
  };
}

const changedRows = plan => plan.files.filter(row => row.sha256 !== row.previous?.sha256);
const recoveryRows = plan => changedRows(plan).map(row => ({
  path: row.relative, previous: row.previous, next: { bytes: row.bytes, sha256: row.sha256 },
  mode: row.previous ? row.previousMode : 0o600,
}));
const processRecoveryState = (plan, planSha) => ({
  planSha256: planSha, recoveryScope: 'frontend code, private admitted display copies, and frontend PID file',
  processes: plan.processes, originalPidFile: plan.processes.states[0].pidFile,
});

export function readRecoveryPackage(plan, planSha, read, mode) {
  const privateRead = relative => {
    const bytes = read(relative);
    assert.equal(mode(relative), 0o600, 'non-private recovery file: ' + relative);
    return bytes;
  };
  const manifest = privateRead('recovery.json');
  const processState = privateRead('original-process-state.json');
  const rows = recoveryRows(plan);
  assert.deepEqual(JSON.parse(manifest), { planSha, tempAbsenceVerified: true, rows }, 'recovery manifest mismatch');
  assert.deepEqual(JSON.parse(processState), processRecoveryState(plan, planSha), 'recovery process state mismatch');
  const original = plan.processes.states[0];
  const originalPidBytes = original.pidFile ? privateRead('original-frontend.pid') : null;
  if (originalPidBytes) {
    assert.deepEqual({ ...filePin(originalPidBytes), mode: original.pidFile.mode }, original.pidFile, 'recovery PID pin mismatch');
    assert.equal(Number(originalPidBytes.toString()), original.pid, 'recovery PID identity mismatch');
  }
  const entries = changedRows(plan).map((row, index) => {
    const bytes = privateRead('next/' + row.relative);
    const previousBytes = row.previous ? privateRead(row.relative) : null;
    assert.deepEqual(filePin(bytes), rows[index].next, 'recovery candidate pin mismatch: ' + row.relative);
    assert.deepEqual(previousBytes ? filePin(previousBytes) : null, row.previous, 'recovery original pin mismatch: ' + row.relative);
    return { row, bytes, previousBytes };
  });
  return { entries, originalPidBytes, proof: {
    manifestSha256: sha256(manifest), originalProcessStateSha256: sha256(processState),
    originalPidFile: original.pidFile, verifiedRows: entries.length,
  } };
}

export function verifyRollbackBindings(plan, planSha, bundle, receipt) {
  assert.equal(plan.schemaVersion, 'fams.mainline.sc-frontend-publication.v1');
  assert.equal(plan.stage, 'S-C');
  assert.equal(plan.target, target);
  assert.equal(plan.backupRoot, backupRoot);
  assert.deepEqual(plan.startup, startup());
  for (const [key, value] of Object.entries(bundle.identityPins)) {
    assert.deepEqual(plan[key], value, 'rollback plan pin mismatch: ' + key);
    assert.deepEqual(receipt[key], value, 'rollback publication receipt pin mismatch: ' + key);
  }
  const specs = scFileSpecs(bundle);
  assert.equal(plan.files.length, specs.length);
  for (const [index, { previous, previousMode, ...row }] of plan.files.entries()) {
    const spec = specs[index];
    assert.deepEqual(row, { ...spec, bytes: spec.bytes ?? row.bytes });
    assert(Number.isSafeInteger(row.bytes) && row.bytes > 0);
    if (previous) {
      assert.match(previous.sha256, /^[a-f0-9]{64}$/);
      assert(Number.isSafeInteger(previous.bytes) && previous.bytes > 0);
      assert(Number.isInteger(previousMode) && previousMode >= 0 && previousMode <= 0o777);
    } else assert.equal(previousMode, null);
  }
  assert.equal(plan.originalIndexSha256, plan.files.at(-1).previous.sha256);
  assert.deepEqual(plan.processes.states.map(row => row.name), ['frontend', 'backend', 'controller']);
  assert.equal(receipt.status, 'PUBLISHED_FINITE_READONLY_VERIFIED');
  assert.equal(receipt.planSha256, planSha);
  assert.equal(receipt.servedIndexSha256, bundle.build.indexSha256);
  assert.equal(receipt.servedGuideSha256, bundle.build.guideSha256);
  assert.equal(receipt.servedAssets, bundle.build.artifacts.length);
  assert.equal(receipt.sameOriginReadonlySession, true);
  assert.equal(receipt.permissionAndPrivateArtifactControls, true);
  assert.deepEqual(receipt.originalProcesses, plan.processes);
  assert.deepEqual(receipt.installedFiles, changedRows(plan).map(row => row.relative));
  assert.deepEqual(receipt.installedModes.map(row => row.relative), receipt.installedFiles);
  assert(receipt.installedModes.every(row => Number.isInteger(row.mode) && row.mode >= 0 && row.mode <= 0o777));
  assert.equal(receipt.newFrontendIdentity.pid, receipt.newFrontendIdentity.pgid);
  frontendMembers(receipt.newFrontendIdentity, receipt.newFrontendMembers);
  assert.equal(new Set(receipt.newFrontendMembers.map(row => row.pid)).size, receipt.newFrontendMembers.length);
  assert.equal(receipt.publishedPidFile.sha256, sha256(receipt.newFrontendIdentity.pid + '\n'));
  assert(Number.isInteger(receipt.publishedPidFile.mode) && receipt.publishedPidFile.mode >= 0 && receipt.publishedPidFile.mode <= 0o777);
  assert.match(receipt.recovery.manifestSha256, /^[a-f0-9]{64}$/);
  assert.match(receipt.recovery.originalProcessStateSha256, /^[a-f0-9]{64}$/);
  assert.equal(receipt.recovery.verifiedRows, receipt.installedFiles.length);
  assert.deepEqual(receipt.recovery.originalPidFile, plan.processes.states[0].pidFile);
}

export function assertRollbackUnstarted(marker, result) {
  assert(!marker && !result, 'existing S-C rollback marker or result requires inspection');
}

function publicationAdapter({ plan, planSha, receiptSha, bundle, createRecovery, durableNew, event, onMarker }) {
  const original = plan.processes.states.find(row => row.name === 'frontend');
  const peers = plan.processes.states.filter(row => row !== original);
  const priorPidSha = original.pidFile?.sha256 ?? null;
  const pidFilename = safeTarget(target, frontendPidPath);
  let registeredPidSha = priorPidSha;
  let registeredPidMode = original.pidFile?.mode ?? null;
  let frozen;
  let recovery;
  let unknownPidWrite = false;
  const sameContext = snapshot => {
    assert.equal(snapshot.bootId, plan.processes.bootId, 'boot changed after preparation');
    assert.equal(snapshot.networkNamespace, plan.processes.networkNamespace, 'network namespace changed after preparation');
  };
  const verifyPeers = () => {
    const snapshot = captureScProcesses({ only: ['backend', 'controller'] });
    sameContext(snapshot);
    assert.deepEqual(snapshot.states, peers, 'backend/controller identity changed');
    for (const row of plan.preserved) assertFileCas(safeTarget(target, row.relative), row.sha256);
  };
  const verifyPrevious = () => {
    for (const row of plan.files) {
      const file = safeTarget(target, row.relative);
      assertFileCas(file, row.previous?.sha256 ?? null);
      if (row.previous) assert.equal(regularStat(file).mode & 0o777, row.previousMode, 'original mode drift: ' + row.relative);
    }
  };
  const verifyStartup = () => {
    for (const row of plan.normalStartupDependencies) assertFileCas(safeTarget(target, row.relative), row.sha256);
  };
  const assertAbsent = () => {
    const snapshot = captureScProcesses({ only: ['frontend'] });
    sameContext(snapshot);
    assert.equal(snapshot.states[0].state, 'absent', 'an existing frontend prevents maintenance');
  };
  const readPackage = () => readRecoveryPackage(plan, planSha, relative => readRegular(safeTarget(backupRoot, relative)),
    relative => regularStat(safeTarget(backupRoot, relative)).mode & 0o777);
  const quiescent = attempt => {
    const remainingMembers = attempt?.pid ? groupMembers(attempt.pid) : [];
    const listeners = readListeners(3000);
    try {
      assert(!remainingMembers.length && !listeners.length, 'SC_RECOVERY_NOT_QUIESCENT');
      assertAbsent();
    } catch (error) {
      error.stopObservation = { expectedMembers: attempt?.members ?? [], remainingMembers, listeners };
      throw error;
    }
  };
  async function startFrontend(capture) {
    verifyPeers();
    verifyStartup();
    assertFileCas(pidFilename, registeredPidSha);
    assertAbsent();
    const previewLog = safeTarget(backupRoot, 'preview.log');
    regularStat(previewLog);
    const fd = fs.openSync(previewLog, fs.constants.O_WRONLY | fs.constants.O_CREAT | fs.constants.O_APPEND | fs.constants.O_NOFOLLOW, 0o600);
    const attempt = { pid: null, identity: null, members: [], deadline: performance.now() + startupMs };
    let primary;
    try {
      const { executable, args, cwd, env } = startup();
      const child = spawn(executable, args, { cwd, env, detached: true, stdio: ['ignore', fd, fd] });
      const notification = { spawned: false, error: null };
      child.once('spawn', () => { notification.spawned = true; });
      child.once('error', error => { notification.error = error; });
      attempt.pid = child.pid ?? null;
      capture(attempt);
      child.unref();
      const identity = await awaitTrackedStartup(attempt, notification);
      const bytes = Buffer.from(identity.pid + '\n');
      commitTracked(pidFilename, bytes, registeredPidSha, original.pidFile?.mode ?? 0o600, effect => {
        if (effect.ownership === 'committed') {
          registeredPidSha = effect.sha256;
          registeredPidMode = effect.mode;
        }
        if (effect.ownership === 'unknown') unknownPidWrite = true;
      });
      event('frontend_registered', { identity, pidFile: filePin(bytes) });
    } catch (error) {
      primary = error;
      throw error;
    } finally {
      try { fs.closeSync(fd); }
      catch (error) {
        if (!primary) throw error;
        primary.secondary = [...(primary.secondary ?? []), { action: 'preview_log_close', error: message(error) }];
      }
    }
    return attempt;
  }

  return {
    event,
    verifyBeforeStop() {
      assert.deepEqual(captureScProcesses(), plan.processes, 'service ownership/port state changed since preparation');
      verifyPeers();
      verifyStartup();
      verifyPrevious();
      assertFileCas(pidFilename, priorPidSha);
    },
    backup() {
      assert(!fs.lstatSync(backupRoot, { throwIfNoEntry: false }), 'existing backup; inspect prior attempt without replay');
      assert.equal(fs.realpathSync(path.dirname(backupRoot)), path.dirname(backupRoot));
      const all = freezePublicationFiles(target, plan.files, plan.inputPaths);
      assert(all.every(entry => entry.bytes.length === entry.row.bytes
        && (entry.previousBytes?.length ?? null) === (entry.row.previous?.bytes ?? null)));
      frozen = all.filter(entry => entry.row.sha256 !== entry.row.previous?.sha256);
      const total = all.reduce((sum, entry) => sum + entry.bytes.length + (entry.previousBytes?.length ?? 0), 0);
      assert(total < 128 * 1024 * 1024, 'publication exceeds bounded backup allowance');
      const originalPidBytes = readOptional(pidFilename);
      assert.deepEqual(originalPidBytes ? { ...filePin(originalPidBytes), mode: regularStat(pidFilename).mode & 0o777 } : null, original.pidFile);
      const payload = new Map(frozen.map(({ row, bytes }) => [row.relative, bytes]));
      createRecovery(target, backupRoot, recoveryRows(plan), planSha, payload);
      if (originalPidBytes) durableNew(safeTarget(backupRoot, 'original-frontend.pid'), originalPidBytes);
      durableNew(safeTarget(backupRoot, 'original-process-state.json'), jsonBytes(processRecoveryState(plan, planSha)));
      recovery = readPackage();
      assert.deepEqual(recovery.entries, frozen, 'persisted recovery bytes differ from frozen bytes');
      event('recovery_readback_verified', recovery.proof);
    },
    async stopOriginal() {
      verifyPeers();
      assertFileCas(pidFilename, priorPidSha);
      verifiedFrontend(original.identity);
      const observed = await stopTracked({ pid: original.pid, identity: original.identity, members: original.members });
      assertAbsent();
      return observed;
    },
    async checkOriginalAfterStopError() {
      verifyPrevious();
      verifyPeers();
      if (!processIdentity(original.pid)) return null;
      const snapshot = captureScProcesses({ only: ['frontend'] });
      sameContext(snapshot);
      assert.deepEqual(snapshot.states[0], original, 'original state changed after stop failure');
      const { bytes } = await boundedRequest(original.identity, '/', 200);
      assert.equal(sha256(bytes), plan.originalIndexSha256);
      return { state: 'original_still_running', identity: original.identity };
    },
    install(installed, uncertainWrites) {
      assertAbsent();
      const applied = new Set();
      for (const entry of frozen) {
        verifyPeers();
        assertFileCas(pidFilename, registeredPidSha);
        if (entry.row.kind === 'entry_html') {
          assertAbsent();
          for (const row of plan.files) {
            assertFileCas(safeTarget(target, row.relative), applied.has(row.relative) ? row.sha256 : row.previous?.sha256 ?? null);
          }
        }
        commitTracked(safeTarget(target, entry.row.relative), entry.bytes, entry.row.previous?.sha256 ?? null,
          entry.row.previousMode ?? 0o600, effect => {
            if (effect.ownership === 'committed') installed.push({ ...entry, installedMode: effect.mode });
            if (effect.ownership === 'unknown') uncertainWrites.push(effect);
          });
        applied.add(entry.row.relative);
        event('file_installed', { relative: entry.row.relative, sha256: entry.row.sha256 });
      }
      for (const row of plan.files) assertFileCas(safeTarget(target, row.relative), row.sha256);
    },
    startFrontend,
    verifyServed: attempt => verifyFinite(attempt, bundle, verifyPeers),
    writeSuccess(status, verification) {
      verifyPeers();
      assertFileCas(pidFilename, registeredPidSha);
      for (const row of plan.files) assertFileCas(safeTarget(target, row.relative), row.sha256);
      verifiedFrontend(status.newFrontend);
      observeAttempt(status.newAttempt);
      assert.equal(new Set(status.newAttempt.members.map(row => row.pid)).size, status.newAttempt.members.length, 'ambiguous frontend member history');
      const receipt = {
        status: 'PUBLISHED_FINITE_READONLY_VERIFIED', at: new Date().toISOString(), planSha256: planSha,
        ...bundle.identityPins, ...verification, newFrontendIdentity: status.newFrontend,
        originalProcesses: plan.processes, installedFiles: status.installed.map(entry => entry.row.relative),
        installedModes: status.installed.map(entry => ({ relative: entry.row.relative, mode: entry.installedMode })),
        newFrontendMembers: status.newAttempt.members, recovery: recovery.proof,
        publishedPidFile: { ...filePin(readRegular(pidFilename)), mode: regularStat(pidFilename).mode & 0o777 },
        backendUnchanged: true, controllerUnchanged: true, databaseOrLockAccess: false,
      };
      writeReceipt(receipt);
      return receipt;
    },
    verifyRollback(receipt) {
      verifyPeers();
      verifyStartup();
      const observed = verifyRollbackFrontend(receipt);
      const pidFile = { ...filePin(readRegular(pidFilename)), mode: regularStat(pidFilename).mode & 0o777 };
      assert.deepEqual(pidFile, receipt.publishedPidFile, 'published PID file changed');
      for (const row of plan.files) assertFileCas(safeTarget(target, row.relative), row.sha256);
      recovery = readPackage();
      assert.deepEqual(recovery.proof, receipt.recovery, 'published recovery proof changed');
      registeredPidSha = receipt.publishedPidFile.sha256;
      registeredPidMode = receipt.publishedPidFile.mode;
      event('rollback_inputs_verified', { recovery: recovery.proof, current: { ...observed, pidFile } });
      return recovery.entries.map((entry, index) => {
        const installedMode = receipt.installedModes[index].mode;
        assert.equal(regularStat(safeTarget(target, entry.row.relative)).mode & 0o777, installedMode,
          'published file mode drift: ' + entry.row.relative);
        return { ...entry, installedMode };
      });
    },
    beginRollback() {
      onMarker();
    },
    writeRollbackSuccess(status, restored) {
      const receipt = {
        status: 'ROLLED_BACK_VERIFIED', at: new Date().toISOString(), planSha256: planSha, publicationReceiptSha256: receiptSha,
        ...bundle.identityPins, restored, restoredFiles: status.installed.map(entry => entry.row.relative), stopObservation: status.stopObservation,
        cleanupFailures: status.cleanupFailures, backendUnchanged: true, controllerUnchanged: true, databaseOrLockAccess: false,
      };
      writeReceipt(receipt, rollbackResultName);
      return receipt;
    },
    async stopForRecovery(attempt) {
      sameContext(captureScProcesses({ only: [] }));
      // Adopt a late direct-child identity before sending any signal. A leader
      // already gone leaves only the exact members captured while it was alive.
      if (attempt?.deadline && !attempt.identity) {
        try { observeAttempt(attempt); }
        catch { /* stopTracked will record and reject the unowned observation. */ }
      }
      const observed = await stopTracked(attempt);
      quiescent(attempt);
      return observed;
    },
    restoreFiles(installed, attempt) {
      const outcomes = [];
      const logErrors = [];
      for (const entry of [...installed].reverse()) {
        verifyPeers();
        quiescent(attempt);
        const relative = entry.row.relative;
        const destination = safeTarget(target, relative);
        let restored = false;
        let failure;
        try {
          const verifyInstalledMode = () => assert.equal(regularStat(destination)?.mode & 0o777, entry.installedMode,
            'installed file mode drift: ' + relative);
          verifyInstalledMode();
          if (entry.previousBytes) {
            assert.deepEqual(filePin(entry.previousBytes), entry.row.previous);
            commitTracked(destination, entry.previousBytes, entry.row.sha256, entry.row.previousMode,
              effect => { restored = effect.ownership === 'committed'; }, () => { quiescent(attempt); verifyInstalledMode(); });
            assertFileCas(destination, entry.row.previous.sha256);
            assert.equal(regularStat(destination).mode & 0o777, entry.row.previousMode);
          } else restored = restoreInstalledFile(destination, entry.row.sha256, null).restored;
        } catch (error) {
          failure = { error: message(error), secondary: error.secondary ?? [], stopObservation: error.stopObservation };
        }
        const row = { relative, restored, ...failure };
        outcomes.push(row);
        try { event('file_recovery', row); }
        catch (error) { logErrors.push({ relative, error: message(error) }); }
      }
      return { ready: outcomes.every(row => row.restored && !row.error), outcomes, logErrors };
    },
    restorePid(attempt) {
      verifyPeers();
      quiescent(attempt);
      assert(!unknownPidWrite, 'unverified frontend PID write preserved');
      if (registeredPidSha !== priorPidSha) {
        const verifyPublishedPidMode = () => assert.equal(regularStat(pidFilename)?.mode & 0o777, registeredPidMode,
          'published PID mode drift');
        verifyPublishedPidMode();
        if (recovery.originalPidBytes) {
          commitTracked(pidFilename, recovery.originalPidBytes, registeredPidSha, original.pidFile.mode, effect => {
            if (effect.ownership === 'committed') {
              registeredPidSha = priorPidSha;
              registeredPidMode = effect.mode;
            }
            if (effect.ownership === 'unknown') unknownPidWrite = true;
          }, () => { quiescent(attempt); verifyPublishedPidMode(); });
        } else {
          const outcome = restoreInstalledFile(pidFilename, registeredPidSha, null);
          assert(outcome.restored, 'frontend PID CAS conflict: foreign contents preserved');
          registeredPidSha = priorPidSha;
          registeredPidMode = null;
        }
      }
      assertFileCas(pidFilename, priorPidSha);
      if (original.pidFile) assert.equal(regularStat(pidFilename).mode & 0o777, original.pidFile.mode, 'original PID mode drift');
    },
    async reconcileOriginal(state, capture) {
      verifyPrevious();
      verifyPeers();
      assertFileCas(pidFilename, priorPidSha);
      const snapshot = captureScProcesses({ only: ['frontend'] });
      sameContext(snapshot);
      const current = snapshot.states[0];
      if (state.state === 'absent') {
        assert.deepEqual(current, state, 'original absent frontend state changed');
        return { state: 'absent' };
      }
      assert.equal(current.state, 'absent', 'unexpected frontend before restoring original startup');
      const restarted = await startFrontend(capture);
      await waitForIndex(restarted, plan.originalIndexSha256, verifyPeers);
      return { state: 'original_version_restarted', identity: restarted.identity };
    },
  };
}

async function main() {
  const [mode, planSha, receiptSha, ...extra] = process.argv.slice(2);
  const rollback = mode === 'sc-rollback';
  assert(!extra.length && (rollback ? receiptSha : mode === 'sc-publish' && !receiptSha),
    'Use sc-publish PLAN_SHA256 or sc-rollback PLAN_SHA256 PUBLICATION_RECEIPT_SHA256. Historical publish/rollback is sealed.');
  assert.match(planSha ?? '', /^[a-f0-9]{64}$/);
  if (rollback) assert.match(receiptSha, /^[a-f0-9]{64}$/);
  const fixed = readRegular(safeTarget(audit, planName));
  assert.equal(sha256(fixed), planSha, 'immutable S-C plan changed');
  const plan = JSON.parse(fixed);
  const bundle = loadScBundle(readRegular, rollback ? plan.toolPins : null);
  const marker = safeTarget(audit, rollbackMarkerName);
  const exists = file => fs.lstatSync(file, { throwIfNoEntry: false });
  assertRollbackUnstarted(exists(marker), exists(safeTarget(audit, rollbackResultName)));
  let publication = null;
  if (rollback) {
    const bytes = readRegular(safeTarget(audit, resultName));
    assert.equal(sha256(bytes), receiptSha, 'immutable publication receipt changed');
    publication = JSON.parse(bytes);
    verifyRollbackBindings(plan, planSha, bundle, publication);
  } else {
    assert(!exists(safeTarget(audit, resultName)), 'S-C publication result already exists');
    assert(!exists(backupRoot), 'S-C recovery directory already exists');
    assertScPlan(plan, bundle, captureScFiles(bundle), captureScProcesses());
  }
  const { createRecovery, durableNew } = await import(pathToFileURL(recoveryLibrary).href);
  const journal = safeTarget(audit, rollback ? rollbackJournalName : journalName);
  const log = fs.openSync(journal, 'wx', 0o600);
  const event = (phase, details = {}) => {
    fs.writeFileSync(log, JSON.stringify({ at: new Date().toISOString(), mode, planSha256: planSha,
      publicationReceiptSha256: receiptSha, phase, ...details }) + '\n');
    fs.fsyncSync(log);
  };
  const lease = safeTarget(target, leasePath);
  const leaseBytes = jsonBytes({ pid: process.pid, planSha256: planSha, mode, nonce: randomUUID() });
  const markerBytes = jsonBytes({ pid: process.pid, planSha256: planSha, publicationReceiptSha256: receiptSha, nonce: randomUUID() });
  let leaseEffect;
  let leaseReleased = false;
  let markerEffect;
  let primary;
  let outcome;
  const terminalCleanup = [];
  const removeOwned = effect => {
    assert(sameInode(effect.identity, inodeAt(effect.filename)), 'owned control file identity changed');
    const removed = restoreInstalledFile(effect.filename, effect.sha256, null);
    assert(removed.restored, 'owned control file changed');
    return removed;
  };
  try {
    commitTracked(lease, leaseBytes, null, 0o600, effect => { leaseEffect = effect; });
    event('begin', { originalProcesses: plan.processes, activeControllerCommandStateVerified: false });
    const operations = publicationAdapter({ plan, planSha, receiptSha, bundle, createRecovery, durableNew, event,
      onMarker: () => commitTracked(marker, markerBytes, null, 0o600, effect => { markerEffect = effect; }),
    });
    outcome = await executeScTransaction(operations, plan.processes.states[0], publication);
    primary = outcome.primary;
  } catch (error) {
    primary = error;
    terminalCleanup.push(...(error.secondary ?? []));
  } finally {
    if (markerEffect?.ownership === 'committed' && !primary) {
      try { event('rollback_marker_released', removeOwned(markerEffect)); }
      catch (error) { terminalCleanup.push({ action: 'rollback_marker_release_or_journal', error: message(error) }); }
    }
    if (leaseEffect?.ownership === 'committed') {
      let released;
      try {
        released = removeOwned(leaseEffect);
        leaseReleased = true;
      } catch (error) { terminalCleanup.push({ action: 'lease_release', error: message(error) }); }
      if (leaseReleased) {
        try { event('lease_released', released); }
        catch (error) { terminalCleanup.push({ action: 'journal:lease_released', error: message(error) }); }
      }
    }
    try { fs.closeSync(log); }
    catch (error) { terminalCleanup.push({ action: 'journal_close', error: message(error) }); }
  }
  if (primary) {
    const failure = {
      status: rollback ? 'NEEDS_RECOVERY' : 'SC_PUBLICATION_FAILED',
      disposition: rollback || outcome?.status.needsRecovery || leaseNeedsRecovery(leaseEffect, leaseReleased) ? 'NEEDS_RECOVERY' : 'FAILED',
      at: new Date().toISOString(), planSha256: planSha, publicationReceiptSha256: receiptSha, ...bundle.identityPins,
      primaryError: message(primary), originalProcesses: plan.processes,
      recovery: outcome?.status ? {
        ...outcome.status, installed: outcome.status.installed.map(entry => entry.row.relative),
      } : null, terminalCleanup, leaseEffect, leaseReleased, markerEffect,
    };
    try { writeReceipt(failure, rollback ? rollbackResultName : resultName); }
    catch (error) { failure.resultWriteError = { error: message(error), secondary: error.secondary ?? [] }; }
    console.error(JSON.stringify(failure));
    throw primary;
  }
  if (terminalCleanup.length) {
    console.error(JSON.stringify({ planSha256: planSha, terminalCleanup, receipt: outcome.receipt, leaseReleased,
      disposition: leaseNeedsRecovery(leaseEffect, leaseReleased) ? 'NEEDS_RECOVERY' : 'AUDIT_CLEANUP_FAILED' }));
    throw new Error('S-C publication receipt exists; terminal cleanup requires inspection');
  }
  console.log(JSON.stringify(outcome.receipt));
}

if (isEntry(import.meta.url)) await main();
