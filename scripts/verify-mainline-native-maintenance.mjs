import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

import { controlAbandonedLease, controlCompleteOwnedRecovery, controlCloseServiceLog, controlFrontendMaintenance, controlLease, controlLegacyController, controlMaintenance, controlPrivateDirectory, executeMaintenance, normalizeHealth,
  servedRequestDecision, validateOwnedResumeRequest, validateRequest, verifyBackup, verifySavedRunReadback } from './mainline-native-maintenance.mjs';
import { assertProcessIdentity, groupMembers, launchOwnedProcess, listenerEvidence, processIdentity,
  stopOwnedGroup } from './mainline-publication-safety.mjs';
import { lockLifecycle } from './fams-lifecycle-coordination.mjs';
import { commitTracked } from './execute-mainline-publication.mjs';

const root = '/mnt/c/Users/Administrator/AppData/Local/FAMS/normal-lifecycle-controls-20261202/codex-fix/vite-owned-recovery';
const node = '/usr/bin/node';
const main = fileURLToPath(new URL('./mainline-native-maintenance.mjs', import.meta.url));
const planSha = '53aaa8ca36af457db809c0164ae9cb7c84e40756566514ce22d31ad97595d535';
const databaseFile = '/synthetic-only/fams-test.db';
const oldControllerSha = 'de81ff66552271dd24c5e6ab56e66048b6a6fbfb72ae8f94bbfc2f16d0425300';
const handoffScope = operation => ({ action: 'handoff_pinned_legacy_controller', operation, planSha,
  sourceSha256: oldControllerSha, restoreOriginalController: true, acceptsInterruptedLegacyCommands: true });
const now = '2026-12-02T10:00:00.000Z';
const bad = (code = 'TEST_FAILURE', message = code) => Object.assign(new Error(message), { code });
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const cases = [];
const responses = new Map();

async function check(name, test) {
  if (process.env.FAMS_OWNED_RECOVERY_CONTROL_ONLY === 'true' && !name.startsWith('owned recovery ')) return;
  if (process.env.FAMS_LEGACY_HANDOFF_CONTROL_ONLY === 'true' && !name.startsWith('legacy ')) return;
  try {
    const data = await test();
    cases.push({ name, status: 'passed', ...(data && { data }) });
    console.log('PASS ' + name);
  } catch (error) {
    cases.push({ name, status: 'failed', error: String(error) });
    process.exitCode = 1;
    console.error('FAIL ' + name + '\n' + error.stack);
  }
}

const authorization = {
  schemaVersion: 'fams.native.maintenance.request.v1', operation: 'install',
  target: '/mnt/c/workspace/financial-asset-manager', run: 'control-only', planSha, databaseFile,
  candidates: {
    backend: { jobId: 'fams-sb-transition-844', manifestSha: '25b0dcc2273ab2d573c0eaf30e52b4c176fd9d33034efbc0133f15046e6614b5' },
    frontend: { jobId: 'fams-mainline-integration-077', manifestSha: '2bf3d52fcd9f94bdc55574323a0301bed121f1c72f0a9251786bfc2846e8a052' },
  },
  authorization: { approvedBy: 'Control fixture', approvedAt: now, reference: 'NON-FINANCIAL CONTROL ONLY' },
  scope: { code: 'install', healthRead: true, consistentBackup: true, services: { backend: true, frontend: true },
    failureRecovery: { code: true, services: true }, servedReads: false },
};

function healthFixture() {
  const runtime = { localRunning: false, taskStarted: true };
  const row = name => ({ name, runtime: { ...runtime }, lease: null });
  return {
    schemaVersion: 'fams.health.v1', service: 'fams-backend', status: 'degraded',
    generatedAt: now, startedAt: now, uptimeSeconds: 1, database: 'ok',
    operations: { runningOperations: 0, queuedOperations: 0, activeFivdRRefresh: null },
    runtimeHealth: { schemaVersion: 'fams.runtime_health.v1', status: 'critical', databaseUrlKind: 'sqlite',
      databaseFile, databaseFileStat: { exists: true }, sqliteHealthy: true,
      structuralCheck: { status: 'completed', healthy: true },
      integrityCheck: { status: 'skipped_lightweight', rows: [] },
      quickCheck: { status: 'skipped_lightweight', rows: [] },
      recoveryReadiness: { requirement: 'verified_backup_younger_than_49_hours', ready: false, backupPath: null },
      decision: { reason: 'recent_verified_recovery_backup_missing' },
    },
    schedulers: { factsetRefresh: row('factset_refresh'), dailyPortfolioReview: row('daily_portfolio_review'),
      alipayResearchWorkflow: { ...row('unused'), schemaVersion: 'fams.alipay-research-workflow-scheduler.v1' },
      brokerReviewReminder: row('broker_daily_review_reminder'),
      industryCrowdingBackfill: row('industry_crowding_backfill'),
      dividendLowVolV3Shadow: { name: 'dlv3-forward-shadow-v3', enabled: false, running: false },
      sqliteBackup: { schemaVersion: 'fams.sqlite-backup-scheduler.v1', enabled: true, status: 'scheduled', databasePath: databaseFile },
    },
  };
}

const processFixture = pid => ({ info: { pid }, members: [{ pid }], listeners: [{ inode: String(pid) }] });
function fakePlatform(folder, options) {
  const request = { planSha, operation: 'install', run: 'test', ...options.request };
  const recoveryRoot = path.join(folder, request.run);
  const backupDirectory = path.join(folder, request.run + '-backup');
  const plan = { target: path.join(folder, 'target'), ...(options.lifecycle && { rows: [
    { side: 'lifecycle', path: 'scripts/fams-service-controller.mjs', previous: { sha256: oldControllerSha }, next: { sha256: 'new' } },
  ] }), ...options.plan };
  const context = { planSha, target: plan.target, synthetic: true, recoveryRoot, backupDirectory,
    ...(request.releaseBindingSha && { releaseBindingSha: request.releaseBindingSha }), ...options.context };
  const calls = [];
  const secondary = [];
  const leaseDir = path.join(folder, '.maintenance-lease');
  const code = path.join(folder, 'code.fixture');
  const resultFile = path.join(folder, 'result.fixture.json');
  fs.writeFileSync(code, 'before');
  if (options.unknownLease) fs.mkdirSync(leaseDir);
  const running = { backend: options.noBackend ? null : processFixture(11), frontend: options.noFrontend ? null : processFixture(12) };
  let controller = options.cooperativeController || options.legacyController ? processFixture(13) : null;
  let controllerKind = options.legacyController ? 'legacy' : controller ? 'cooperative' : 'absent';
  const controllerRecord = () => ({ pid: controller?.info.pid ?? 13, stopped: controller === null });
  let pid = 20;
  let toolChecks = 0;
  let health = () => healthFixture();
  if (options.badHealth) health = () => { const input = healthFixture(); options.badHealth(input); return input; };
  responses.set(options.httpToken, () => health());

  // Each failure is injected at a hook or profile boundary. The code fixture
  // models the accepted profile's result/effect contract without reimplementing its installer.
  const profile = {
    async install({ hooks }) {
      const outcome = { status: 'FAILED' };
      const ensure = (receipt, name) => {
        assert(receipt.synthetic && receipt.receiptId === 'fixture-nonce', name);
        assert.equal(receipt.releaseBindingSha, request.releaseBindingSha, name);
        calls.push(name);
        return receipt;
      };
      const fence = async phase => {
        const quiet = ensure(await hooks.checkQuiescence(context, phase), 'quiet:' + phase);
        ensure(await hooks.verifyMaintenanceWriter(context, phase), 'writer:' + phase);
        if (quiet.stopRequired) ensure(await hooks.stopGracefully(context, phase, 'SIGTERM'), 'stop:' + phase);
        ensure(hooks.assertCommitFence(context, phase), 'fence:' + phase);
      };
      try {
        ensure(await hooks.bindApproval(context, 'install'), 'approval');
        ensure(await hooks.checkQuiescence(context, 'before-backup'), 'quiet:before-backup');
        ensure(await hooks.createConsistentBackup(context), 'backup');
        ensure(await hooks.checkQuiescence(context, 'after-backup'), 'quiet:after-backup');
        await fence('install');
        if (options.earlyThrow) throw bad('EARLY_THROW');
        if (options.early) throw bad('CANNOT_CREATE_PROFILE_LOG');
        fs.writeFileSync(code, 'after');
        calls.push('commit');
        if (options.commitError) throw bad('CONTROL_COMMIT_FAILED');
        ensure(await hooks.startControlled(context), 'startup');
        const served = ensure(await hooks.verifyServed(context), 'served');
        return { status: served.status === 'verified' ? 'CODE_INSTALLED_SELF_CHECK_VERIFIED' : 'CODE_INSTALLED_SELF_CHECK_PENDING' };
      } catch (error) {
        if (error.code === 'EARLY_THROW') throw error;
        outcome.primary = { code: error.code, error: error.message };
        if (String(fs.readFileSync(code)) === 'after') {
          try {
            await fence('rollback');
            if (options.foreign) {
              fs.writeFileSync(code, 'foreign drift');
              throw bad('FOREIGN_INODE');
            }
            fs.writeFileSync(code, 'before');
            calls.push('rollback');
            outcome.rollback = { pending: [], restored: ['code.fixture'], retainedAssets: [], secondary: [] };
          } catch (rollback) {
            outcome.status = 'ROLLBACK_PENDING';
            outcome.rollback = { pending: [{ code: rollback.code }], restored: [] };
          }
        } else if (error.code === 'WAIT_QUIESCENCE') outcome.status = error.code;
        return outcome;
      }
    },
    async rollback({ hooks }) {
      await hooks.bindApproval(context, 'rollback');
      await hooks.checkQuiescence(context, 'rollback');
      await hooks.verifyMaintenanceWriter(context, 'rollback');
      await hooks.stopGracefully(context, 'rollback', 'SIGTERM');
      hooks.assertCommitFence(context, 'rollback');
      calls.push('explicit-rollback');
      return { status: 'CODE_ROLLBACK_COMPLETE', pending: [], restored: ['code.fixture'], retainedAssets: [], secondary: [] };
    },
  };

  const platform = {
    profile, synthetic: true, recoveryRoot, backupDirectory, secondary, nonce: 'fixture-nonce',
    index: { previous: { sha256: 'old' }, next: { sha256: 'new' } },
    previousOriginal: { running: { backend: true, frontend: false },
      ...(options.previousLegacy && { failureRecoveryTarget: { backend: true, frontend: false, controller: 'legacy' },
        beforeHandoff: { kind: 'legacy' }, afterHandoff: { verified: true } }) },
    acquireLease: () => controlLease(folder, { pid: process.pid }, 'fixture-nonce'),
    verifyTools() {
      toolChecks++;
      if (options.drift || (options.driftAfter && toolChecks > options.driftAfter)) throw bad('TOOL_DRIFT');
    },
    journal(action, value) {
      calls.push('journal:' + action);
      if (options.logError && action === 'maintenance_result') throw bad('CONTROL_LOG_WRITE');
      if (options.handoffLogError && action === 'legacy_controller_handoff_verified') throw bad('CONTROL_HANDOFF_LOG_WRITE');
      if (options.restoreLogError && action === 'legacy_controller_restored') throw bad('CONTROL_RESTORE_LOG_WRITE');
      if (options.postStopLog && action === 'service_stopped' && value.side === 'backend') throw bad('CONTROL_EFFECT_LOG_WRITE');
      fs.appendFileSync(path.join(folder, 'events.fixture.jsonl'), JSON.stringify({ action, value }) + '\n');
    },
    preflight() {
      if (options.planDrift) throw bad('CAS_CONFLICT');
    },
    verifyBootstrap() {
      calls.push('bootstrap-bind');
      if (options.bootstrapDrift) throw bad('WAIT_QUIESCENCE');
    },
    backup() {
      calls.push('backup-use-case');
      if (options.backupError) throw bad('BACKUP_FAILED');
      if (options.backupNewTask) health = () => { const input = healthFixture(); input.operations.runningOperations = 1; return input; };
      return { destination: backupDirectory };
    },
    codeMatches: before => String(fs.readFileSync(code)) === (before ? 'before' : 'after'),
    persist(value) {
      if (options.persistError) throw bad('CONTROL_RESULT_WRITE');
      fs.writeFileSync(resultFile, JSON.stringify(value));
    },
    services: {
      boot: { bootId: 'non-financial-control', network: 'fixture-http' },
      checkBoot() {},
      bindController: () => controller,
      controllerKind: () => controllerKind,
      pidRecords: () => ({ controller: controllerRecord(), backend: { pid: running.backend?.info.pid },
        frontend: { pid: running.frontend?.info.pid } }),
      observeBusiness: side => running[side],
      verifyController() {},
      async stopLegacyController(expected, beforeSignal) {
        assert.equal(controller, expected);
        if (options.handoffFreshBusy) health = () => {
          const input = healthFixture(); input.operations.runningOperations = 1; return input;
        };
        try { await beforeSignal(); }
        catch (error) { error.signalStarted = false; throw error; }
        calls.push('TERM:legacy-controller');
        if (options.handoffUnknownExit) throw bad('SERVICE_STOP_PENDING');
        controller = null;
        controllerKind = 'absent';
        if (options.handoffLateBackend) running.backend = processFixture(++pid);
        if (options.handoffPostProbe) {
          const old = health;
          let probes = 0;
          health = () => { if (!probes++) return {}; return old(); };
        }
        return controllerRecord();
      },
      restoreLegacyController(register, effect) {
        calls.push('launch:legacy-controller-status');
        assert.equal(controller, null);
        assert.equal(String(fs.readFileSync(code)), 'before');
        if (options.legacyRestoreError) throw bad('CONTROLLED_START_FAILED');
        controller = processFixture(++pid);
        controllerKind = 'legacy';
        register(controller.info);
        effect({ handoff: 'verified', pid: controller.info.pid });
        return controller;
      },
      startController(register, effect) {
        calls.push('launch:controller');
        assert.equal(controller, null);
        controller = processFixture(++pid);
        controllerKind = 'cooperative';
        register(controller.info);
        effect({ handoff: 'verified', pid: controller.info.pid });
        return controller;
      },
      stopController() {
        calls.push('TERM:controller');
        assert(controller);
        controller = null;
        controllerKind = 'absent';
      },
      observe(side) {
        if (side === 'backend' && options.unknownBackend) throw bad('WAIT_QUIESCENCE');
        return running[side];
      },
      absent(side) { assert.equal(running[side], null); },
      async stop(side, expected) {
        assert.equal(running[side], expected);
        calls.push('TERM:' + side);
        running[side] = null;
      },
      async launch(side, registered, phase, effect) {
        calls.push('launch:' + side);
        if (side === 'frontend' && options.startupError && String(fs.readFileSync(code)) === 'after') {
          throw bad('CONTROLLED_START_FAILED');
        }
        const child = processFixture(++pid);
        running[side] = child;
        registered(child.info);
        if (side === 'backend' && (options.spawnFailure && phase === 'candidate' ||
            options.bootstrapUnknown && phase === 'offline-original-bootstrap')) {
          if (!options.cleanupFailed) {
            running.backend = null;
            effect({ cleanup: 'stopped', pid: child.info.pid });
          }
          const error = bad('CONTROLLED_START_FAILED');
          if (options.cleanupFailed) {
            const pending = { cleanup: 'pending', code: 'WAIT_QUIESCENCE',
              message: 'fixture listener health unknown', pid: child.info.pid, identity: child.info };
            effect(pending);
            error.secondary = [{ action: 'launch_cleanup:backend', ...pending }];
          }
          throw error;
        }
        if (phase === 'offline-original-bootstrap' && options.bootstrapBusy) {
          health = () => { const input = healthFixture(); input.operations.runningOperations = 1; return input; };
        }
        if (side === 'frontend' && options.closeError) {
          const fd = fs.openSync(path.join(folder, 'service.fixture.log'), 'wx');
          controlCloseServiceLog(folder, fd, secondary, descriptor => {
            fs.closeSync(descriptor);
            throw bad('CONTROL_CLOSE');
          });
          assert.throws(() => fs.fstatSync(fd), { code: 'EBADF' });
        }
        return child;
      },
      frontendReady(indexSha) {
        assert(running.frontend);
        calls.push('readiness:frontend:' + indexSha);
        if (indexSha === 'new' && options.frontendReadyError) throw bad('CONTROLLED_START_FAILED');
      },
      async health() {
        if (!options.healthURL) return normalizeHealth(health(), options.expectedDatabase ?? databaseFile);
        const reply = await fetch(options.healthURL + (options.offline ? '/offline' : '/health'), {
          headers: { 'x-case': options.httpToken }, signal: AbortSignal.timeout(1500),
        }).catch(() => null);
        if (!reply?.ok) throw bad('WAIT_QUIESCENCE', 'control endpoint unavailable');
        return normalizeHealth(await reply.json(), databaseFile);
      },
    },
    served(assertOwners) {
      assertOwners();
      if (options.postCheckAlive) health = () => {
        const input = healthFixture();
        input.operations.queuedOperations = 1;
        return input;
      };
      if (options.postCheckError || options.postCheckAlive || options.foreign) throw bad('SERVED_CHECK_FAILED');
      return { status: options.pending ? 'pending' : 'verified', interactions: true,
        ...(options.savedReadback && { savedRunReadback: [options.savedReadback],
          realAccount: { status: 'pending', gaps: ['NON_FINANCIAL_CONTROL_NO_ACCOUNT_IDENTITY'] } }) };
    },
  };
  return { request, plan, platform, calls, code, running, leaseDir, resultFile };
}

if (process.argv[2] === '--frontend-component-controls-only') {
  assert.equal(process.argv.length, 3);
  const releaseBindingSha = hash('frontend binding');
  const releaseBindingFile = 'SF_TWO_PAGE_FRONTEND_BINDING_20261203.json';
  const frontend = { jobId: 'fams-mainline-integration-088', manifestSha: hash('frontend manifest') };
  const frontendRequest = {
    schemaVersion: 'fams.native.maintenance.frontend-request.v1', operation: 'install',
    target: authorization.target, run: 'frontend-control', planSha, releaseBindingSha, releaseBindingFile, candidates: { frontend },
    scope: { code: 'install', codeRecovery: true, processActions: 'none', servedReads: 'frontend_static_only' },
    authorization: { ...authorization.authorization, operation: 'install', planSha, releaseBindingSha, releaseBindingFile,
      continuingAuthorizationSha: '7e582b45a1c6f2d13c2ed54b9a7e0701d3ef3a3f195f22bc0d2d05c94d0e0847' },
  };
  await check('frontend request denies expanded approval, process actions and backend scope before any production work', async () => {
    for (const changed of [
      { authorization: { ...frontendRequest.authorization, continuingAuthorizationSha: hash('wrong authority') } },
      { authorization: { ...frontendRequest.authorization, operation: 'rollback' } },
      { authorization: { ...frontendRequest.authorization, planSha: hash('other plan') } },
      { authorization: { ...frontendRequest.authorization, releaseBindingFile: undefined } },
      { releaseBindingFile: 'SF_OTHER_FRONTEND_BINDING_20261203.json' },
      { releaseBindingPath: '/unapproved/binding.json' },
      { scope: { ...frontendRequest.scope, processActions: 'restart' } },
      { scope: { ...frontendRequest.scope, healthRead: true } },
      { scope: { ...frontendRequest.scope, consistentBackup: true } },
      { databaseFile },
      { candidates: { frontend, backend: authorization.candidates.backend } },
      { target: '/unknown/target' },
    ]) {
      const result = await executeMaintenance({ ...frontendRequest, ...changed });
      assert.equal(result.status, 'PREPARED_NOT_AUTHORIZED');
      assert.equal(result.recovery, null);
      assert.equal(result.profile, null);
    }
    assert.equal(validateRequest(authorization), authorization);
    assert.throws(() => validateRequest({ ...authorization, releaseBindingFile }), { code: 'PREPARED_NOT_AUTHORIZED' });
    assert.throws(() => validateRequest({ ...authorization, ...frontendRequest }), { code: 'PREPARED_NOT_AUTHORIZED' });
  });
  const frontendRoot = '/mnt/c/Users/Administrator/AppData/Local/FAMS/normal-lifecycle-controls-20261202/codex-fix/live-handoff';
  assert.equal(fs.realpathSync(frontendRoot), frontendRoot);
  async function withFrontend(options, decide) {
    const folder = fs.mkdtempSync(frontendRoot + '/control-');
    const calls = [];
    const target = path.join(folder, 'target');
    const request = { ...frontendRequest, target, ...options.request };
    const plan = { target, synthetic: true, components: ['frontend'], processActions: 'none',
      releaseBinding: { path: path.join(folder, options.planFile ?? releaseBindingFile), sha256: releaseBindingSha,
        document: JSON.stringify({ candidates: { frontend } }) },
      rows: [{ side: 'frontend', path: 'frontend/dist/index.html' }], ...options.plan };
    const forbidden = () => assert.fail('Frontend component attempted a task, database, or process action');
    const profile = {
      releaseCandidates() {
        if (options.pending) throw bad('PREPARED_NOT_AUTHORIZED', 'fixture pending');
        return { frontend };
      },
      prepare() { calls.push('prepare'); return { planSha, plan }; },
      async install({ hooks }) {
        calls.push('install');
        assert.deepEqual(Object.keys(hooks).sort(), ['assertCommitFence', 'bindApproval', 'verifyMaintenanceWriter', 'verifyServed']);
        const context = { target, synthetic: true, planSha, releaseBindingSha, component: 'frontend',
          processActions: 'none', recoveryRoot: path.join(folder, 'recovery', request.run) };
        assert.equal(hooks.bindApproval(context, 'install').operation, 'install');
        assert.equal(hooks.verifyMaintenanceWriter(context).controllerCooperative, true);
        assert.equal(hooks.assertCommitFence(context).frontendStable, true);
        const served = await hooks.verifyServed(context);
        return { status: served.status === 'verified' ? 'CODE_INSTALLED_SELF_CHECK_VERIFIED' : 'CODE_INSTALLED_SELF_CHECK_PENDING' };
      },
    };
    const platform = {
      synthetic: true, profile(input) {
        assert.equal(input.releaseBindingFile, releaseBindingFile);
        return profile;
      },
      acquireWriter() {
        calls.push('acquire');
        if (options.noController) throw bad('WAIT_QUIESCENCE', 'controller cooperation absent');
        return { nonce: 'control-only', observation: folder,
          verify() {},
          release() {
            calls.push('release');
            if (options.releaseFailure) throw bad('CONTROL_RELEASE_FAILED');
          },
          persist(value) {
            calls.push('persist');
            fs.writeFileSync(path.join(folder, 'result.json'), JSON.stringify(value));
          },
        };
      },
      served() { calls.push('served'); return { status: 'pending', indexSha: 'fixture-only' }; },
      createConsistentBackup: forbidden, taskStatus: forbidden, health: forbidden, startControlled: forbidden, stopGracefully: forbidden,
    };
    try {
      const result = await controlFrontendMaintenance(folder, request, platform);
      if (calls.includes('persist')) assert.deepEqual(JSON.parse(fs.readFileSync(path.join(folder, 'result.json'))), result);
      await decide(result, calls);
      fs.rmSync(folder, { recursive: true });
      assert(!fs.existsSync(folder));
      return { status: result.status, calls };
    } catch (error) {
      console.error('Failure evidence preserved: ' + folder);
      throw error;
    }
  }
  await check('frontend pending, wrong candidate and wrong components stop before the writer', async () => {
    for (const [options, expected] of [
      [{ pending: true }, []],
      [{ request: { candidates: { frontend: { ...frontend, jobId: 'fams-mainline-integration-085' } } } }, []],
      [{ request: { candidates: { frontend: { ...frontend, manifestSha: hash('wrong request manifest') } } } }, []],
      [{ planFile: 'SF_OTHER_FRONTEND_BINDING_20261203.json' }, ['prepare']],
      [{ plan: { components: ['backend', 'frontend'] } }, ['prepare']],
      [{ plan: { rows: [{ side: 'backend', path: 'backend/dist/index.js' }] } }, ['prepare']],
    ]) {
      await withFrontend(options, (result, calls) => {
        assert.equal(result.status, 'PREPARED_NOT_AUTHORIZED');
        assert.deepEqual(calls, expected);
      });
    }
  });
  await check('frontend requires the controller writer, preserves pending served and durably reports cleanup failure', async () => {
    const denied = await withFrontend({ noController: true }, (result, calls) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert.deepEqual(calls, ['prepare', 'acquire']);
    });
    const pending = await withFrontend({}, (result, calls) => {
      assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_PENDING');
      assert.equal(result.exitCode, 1);
      assert.equal(result.served.status, 'pending');
      assert.deepEqual(calls, ['prepare', 'acquire', 'install', 'served', 'release', 'persist']);
    });
    const cleanup = await withFrontend({ releaseFailure: true }, result => {
      assert.equal(result.status, 'FINALIZATION_PENDING');
      assert.equal(result.operationStatus, 'CODE_INSTALLED_SELF_CHECK_PENDING');
      assert.equal(result.secondary[0].code, 'CONTROL_RELEASE_FAILED');
    });
    return { denied, pending, cleanup };
  });
  console.log(JSON.stringify({ passed: cases.filter(row => row.status === 'passed').length, total: cases.length, cases }));
} else if (process.argv[2] === '--release-binding-controls-only') {
  assert.equal(process.argv.length, 3);
  const releaseBindingSha = hash('synthetic release identity');
  const requestFor = operation => ({
    ...authorization, operation, releaseBindingSha,
    scope: { ...authorization.scope, code: operation },
    authorization: { ...authorization.authorization, releaseBindingSha, planSha, operation },
  });
  await check('release binding exact authorization and legacy request validation', async () => {
    assert.equal(validateRequest(authorization), authorization);
    for (const operation of ['install', 'rollback']) {
      const valid = requestFor(operation);
      assert.equal(validateRequest(valid), valid);
      for (const changed of [
        { releaseBindingSha: hash('other binding') },
        { releaseBindingSha: undefined, candidates: {} },
        { authorization: authorization.authorization },
        { authorization: { ...valid.authorization, planSha: hash('other plan') } },
        { authorization: { ...valid.authorization, operation: 'other operation' } },
        { lifecycleScopeSha: hash('other scope') },
        { legacyControllerHandoff: handoffScope(operation) },
        { offlineBootstrap: { action: 'start_original_backend_for_health' } },
        { target: '/different/target' },
      ]) {
        const invalid = { ...valid, ...changed };
        assert.throws(() => validateRequest(invalid), { code: 'PREPARED_NOT_AUTHORIZED' });
        const result = await executeMaintenance(invalid);
        assert.equal(result.status, 'PREPARED_NOT_AUTHORIZED');
        assert.equal(result.recovery, null);
      }
    }
  });
  assert.equal(fs.realpathSync(root), root);
  const manifestCandidates = {
    backend: { jobId: 'fams-sb-transition-850', manifestSha: hash('synthetic backend') },
    frontend: { jobId: 'fams-mainline-integration-080', manifestSha: hash('synthetic frontend') },
  };
  const releasePlan = { releaseBinding: { sha256: releaseBindingSha,
    document: JSON.stringify({ candidates: manifestCandidates }) } };
  async function releaseControl(options, verify) {
    const folder = fs.mkdtempSync(root + '/control-');
    try {
      const fixture = fakePlatform(folder, {
        ...options, request: { run: 'test', releaseBindingSha, candidates: manifestCandidates, ...options.request },
        plan: { ...releasePlan, ...options.plan },
      });
      const result = await controlMaintenance(folder, fixture.request, fixture.plan, fixture.platform);
      if (!options.persistError) assert.deepEqual(JSON.parse(fs.readFileSync(fixture.resultFile)), result);
      assert(!fs.existsSync(fixture.leaseDir));
      await verify(result, fixture);
      return { status: result.status, serviceState: result.services.status, calls: fixture.calls };
    } finally {
      fs.rmSync(folder, { recursive: true });
      assert(!fs.existsSync(folder));
    }
  }
  await check('release binding maintenance passes its SHA through normal approval, backup, fence and served hooks', () =>
    releaseControl({ cooperativeController: true }, (result, fixture) => {
      assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
      assert.equal(result.releaseBindingSha, releaseBindingSha);
      assert.equal(result.backup.verified, true);
      assert(fixture.calls.includes('fence:install') && fixture.calls.includes('served'));
      assert(!fixture.calls.some(call => call.includes('legacy-controller')));
    }));
  await check('release binding maintenance rejects wrong request, plan, candidate and hook identities', async () => {
    const results = [];
    for (const options of [
      { request: { releaseBindingSha: undefined } },
      { plan: { releaseBinding: undefined } },
      { request: { candidates: authorization.candidates } },
      { request: { candidates: { ...manifestCandidates, frontend: { ...manifestCandidates.frontend, manifestSha: hash('wrong') } } } },
      { context: { releaseBindingSha: hash('wrong') } },
    ]) {
      results.push(await releaseControl(options, (result, fixture) => {
        assert.equal((result.primary ?? result.profile?.primary)?.code, 'PREPARED_NOT_AUTHORIZED');
        assert(!fixture.calls.includes('approval') && !fixture.calls.includes('backup-use-case'));
        assert(!fixture.calls.includes('commit'));
      }));
    }
    return results;
  });
  await check('release binding maintenance rejects wrong scoped DB and a task appearing during backup', async () => {
    const wrongDatabase = await releaseControl({ expectedDatabase: '/synthetic-only/other.db' }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(!fixture.calls.includes('backup-use-case'));
    });
    const busy = await releaseControl({ backupNewTask: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(fixture.calls.includes('backup-use-case') && !fixture.calls.includes('commit'));
    });
    const item = { operationId: 'fixture-op', runId: 'fixture-run', userId: 'fixture-user', accountId: 'default', currency: 'CNY' };
    const wrongAccount = { schemaVersion: 'portfolio.strategy_backtest.saved_run.v1', operationId: item.operationId,
      status: 'completed', resultAvailable: true,
      result: { runId: item.runId, request: { userId: item.userId, accountId: 'another-account', currency: 'CNY' } } };
    assert.throws(() => verifySavedRunReadback(200, Buffer.from(JSON.stringify(wrongAccount)), item), /account or currency/);
    return { wrongDatabase, busy };
  });
  await check('release binding maintenance restores service and persists the failure after a partial commit', () =>
    releaseControl({ commitError: true }, (result, fixture) => {
      assert.equal(result.exitCode, 1);
      assert.equal(result.profile.primary.code, 'CONTROL_COMMIT_FAILED');
      assert.equal(result.services.status, 'ORIGINAL_STATE_VERIFIED');
      assert.equal(fs.readFileSync(fixture.code, 'utf8'), 'before');
      const log = fs.readFileSync(path.join(path.dirname(fixture.resultFile), 'events.fixture.jsonl'), 'utf8');
      assert.match(log, /maintenance_result/);
    }));
  await check('release binding maintenance leaves an explicit finalization failure on journal or result cleanup errors', async () => {
    for (const options of [{ logError: true }, { persistError: true }]) {
      await releaseControl(options, result => {
        assert.equal(result.status, 'FINALIZATION_PENDING');
        assert.equal(result.exitCode, 1);
        assert(result.secondary.length > 0);
      });
    }
  });
  console.log(JSON.stringify({ passed: cases.filter(row => row.status === 'passed').length, total: cases.length, cases }));
} else if (process.argv[2] === '--served-timeout-controls-only') {
  assert.equal(process.argv.length, 3);
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'offline-v1');
  await check('checker-only served failure retains the first safe technical diagnostic and recovery lease', async () => {
    const folder = fs.mkdtempSync('/work/control-');
    try {
      for (const kind of ['timeout', 'EIO']) {
        const mechanical = { statuses: 'fixture' };
        const step = kind === 'EIO' ? 'evidence:viewport_768' : 'page:768';
        const served = { status: 'failed', gaps: ['SERVED_CHECK_FAILED'], diagnostic: { step, kind },
          cleanup: [{ step: 'context:768', status: 'awaiting_handle' }] };
        const calls = [];
        const result = await controlCompleteOwnedRecovery(folder, {
          indexSha: 'fixture', checkerOnly: true, preflight: () => mechanical, take: () => 'fixture-owner',
          ready: () => mechanical, serve: () => served,
          journal(name) { calls.push(name); if (name === 'failure' && kind === 'EIO') throw bad('EIO'); },
          release() { assert.fail('failed checker must preserve the lease'); },
        });
        assert.deepEqual(result.served, served);
        assert.equal(result.primary.code, 'SERVED_CHECK_FAILED');
        assert(result.primary.message.includes(step));
        assert.deepEqual(calls, ['mechanical', 'failure']);
        assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_FAILED');
        assert.equal(result.services.status, 'MECHANICAL_RECOVERY_VERIFIED');
        assert.equal(result.services.lease, 'PRESERVED_PENDING_RECOVERY');
        assert.equal(result.realAccount, 'pending');
        assert.equal(result.humanAcceptance, 'pending');
        assert.deepEqual(result.secondary.map(row => row.code), kind === 'EIO' ? ['EIO'] : []);
      }
    } finally { fs.rmSync(folder, { recursive: true }); }
  });
  console.log(JSON.stringify({ passed: cases.filter(row => row.status === 'passed').length, total: cases.length }));
} else {
fs.mkdirSync(root, { recursive: true });
const evidenceRoot = process.argv[2] ?? fs.mkdtempSync(root + '/run-');
assert.equal(path.dirname(evidenceRoot), root);
assert.match(path.basename(evidenceRoot), /^run-[A-Za-z0-9-]+$/);
assert(fs.lstatSync(evidenceRoot).isDirectory() && fs.realpathSync(evidenceRoot) === evidenceRoot);
const server = http.createServer((request, response) => {
  const health = responses.get(request.headers['x-case']);
  if (request.url !== '/health' || !health) {
    response.writeHead(503).end();
    return;
  }
  response.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify(health()));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const healthURL = 'http://127.0.0.1:' + server.address().port;
assert(![3000, 4000, 4001, 4011, 5173].includes(server.address().port));
console.log(JSON.stringify({ evidenceRoot, scope: 'isolated Windows fixtures and ephemeral non-financial listener' }));

async function withFake(options, verify) {
  const folder = fs.mkdtempSync(root + '/control-');
  const httpToken = randomUUID();
  try {
    const fixture = fakePlatform(folder, { ...options, healthURL, httpToken });
    if (options.rollback) fixture.request.operation = 'rollback';
    if (options.handoff) fixture.request.legacyControllerHandoff = handoffScope(fixture.request.operation);
    if (options.bootstrap) fixture.request.offlineBootstrap = {
      action: 'start_original_backend_for_health', operation: fixture.request.operation,
    };
    const result = await controlMaintenance(folder, fixture.request, fixture.plan, fixture.platform);
    if (!options.persistError) assert.deepEqual(JSON.parse(fs.readFileSync(fixture.resultFile)), result);
    assert.equal(fs.existsSync(fixture.leaseDir),
      Boolean(options.unknownLease || result.services.lease === 'PRESERVED_PENDING_RECOVERY'));
    await verify(result, fixture);
    return { status: result.status, exitCode: result.exitCode, code: result.code, serviceState: result.services.status,
      effects: result.services.effects.map(({ side, phase, action, outcome }) => ({ side, phase, action, outcome })),
      backupVerified: result.backup?.verified ?? null, calls: fixture.calls,
      ...(options.handoff && { controller: result.services.controller, beforeHandoff: result.services.beforeHandoff,
        afterHandoff: result.services.afterHandoff, failureRecoveryTarget: result.services.failureRecoveryTarget }) };
  } finally {
    responses.delete(httpToken);
    fs.rmSync(folder, { recursive: true });
  }
}

function runNode(args) {
  const result = spawnSync(node, args, { encoding: 'utf8', timeout: 30_000, maxBuffer: 1_048_576 });
  if (result.error) throw result.error;
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

try {
  await check('owned recovery valid request resolves the same pinned helper source as repair', async () => {
    const candidate = { schemaVersion: 'fams.native.maintenance.resume.v1', run: 'mainline-live-20261202',
      planSha: '95f506b5de6871a0ed3c4aa0a2315c4bd9f269421a54d2a881d30a7671369daa',
      originalRequestSha256: 'd8631c714a2e96e5cccf042f3a21d887cad560b53bf9f80fc0e3fd72de0146e7',
      ownerSha256: '3d29612dc90f7d2057c794738460b6ea3d5d9b9e375ad6ada67de9c12f0f6461',
      helperSha256: '929d0b31d09267637af78bae613d777d496d87918c0b288192b153fb6c1380f9' };
    assert.equal(validateOwnedResumeRequest(candidate), candidate);
    assert.equal(hash(fs.readFileSync(new URL('./fams-lifecycle-coordination.mjs', import.meta.url))), candidate.helperSha256);
    for (const patch of [{ run: 'foreign' }, { planSha: 'f'.repeat(64) }, { helperSha256: 'f'.repeat(64) },
      { ownerSha256: 'f'.repeat(64) }, { originalRequestSha256: 'f'.repeat(64) },
      { mechanical: { observation: '../escape', sha256: 'f'.repeat(64) } }]) {
      assert.throws(() => validateOwnedResumeRequest({ ...candidate, ...patch }), { code: 'PREPARED_NOT_AUTHORIZED' });
    }
    return { pureOnly: true, validRequestAccepted: true, invalidVariantsRejected: 6 };
  });
  await check('owned recovery takes only a dead exact lease, preserves bytes and rejects foreign drift', async () => {
    const folder = fs.mkdtempSync(root + '/control-');
    const lease = path.join(folder, '.maintenance-lease');
    const filename = path.join(lease, 'owner.json');
    fs.mkdirSync(lease);
    const lock = lockLifecycle(folder);
    const request = { run: 'fixture-run', planSha };
    const boot = { bootId: 'fixture-boot', network: 'fixture-net' };
    const make = opts => Buffer.from(JSON.stringify({ ...request, boot, pid: 4194304, nonce: 'fixture-owner',
      process: { pid: 4194304, uid: process.getuid() }, ...opts }) + '\n');
    const initial = make({});
    try {
      for (const variant of [{ pid: process.pid, process: { pid: process.pid, uid: process.getuid() } },
        { run: 'another' }, { planSha: 'e'.repeat(64) }, { boot: { ...boot, bootId: 'foreign' } },
        { process: { pid: 4194304, uid: process.getuid() + 1 } }]) {
        const foreign = make(variant);
        fs.writeFileSync(filename, foreign);
        assert.throws(() => controlAbandonedLease(folder, hash(foreign), request, boot, lock.verify), { code: 'WAIT_QUIESCENCE' });
        assert(fs.readFileSync(filename).equals(foreign));
      }
      fs.writeFileSync(filename, initial);
      assert.throws(() => controlAbandonedLease(folder, 'f'.repeat(64), request, boot, lock.verify), { code: 'WAIT_QUIESCENCE' });
      const stale = controlAbandonedLease(folder, hash(initial), request, boot, lock.verify);
      fs.writeFileSync(filename, make({ nonce: 'drifted' }));
      assert.throws(() => stale.take(commitTracked, () => {}), { code: 'WAIT_QUIESCENCE' });
      fs.writeFileSync(filename, initial);
      const held = controlAbandonedLease(folder, hash(initial), request, boot, lock.verify);
      const observed = [];
      const receipt = held.take(commitTracked, (name, value) => observed.push({ name, value }));
      assert.equal(receipt, hash(fs.readFileSync(filename)));
      assert(Buffer.from(observed[0].value.base64, 'base64').equals(initial));
      assert.equal(observed[1].value.ownership, 'committed');
      held.release();
      assert(!fs.existsSync(lease));
      return { ownerReplacementVerified: true, preservedPreimage: true };
    } finally {
      lock.release();
      const after = lockLifecycle(folder);
      after.release();
      fs.rmSync(folder, { recursive: true });
    }
  });
  await check('owned recovery separates pending, failed and verified served and never repeats the install or backup', async () => {
    const folder = fs.mkdtempSync(root + '/control-');
    const cases = [];
    try {
      for (const scenario of ['verified', 'pending', 'served-failed', 'repair-interrupted',
        'tampered-journal', 'active-tasks', 'checker-only', 'release-failed']) {
        const calls = [];
        const state = { frontend: 'exact-original-spawn', controller: 'new-loaded-helper', repairSha256: 'fixture' };
        const platform = {
          indexSha: 'fixture-index', checkerOnly: scenario === 'checker-only',
          preflight() {
            calls.push('preflight');
            if (scenario === 'tampered-journal') throw bad('RECOVERY_EVIDENCE_DRIFT');
            if (scenario === 'active-tasks') throw bad('WAIT_QUIESCENCE');
            return state;
          },
          take() { calls.push('take'); return 'fixture-owner'; },
          repair() { calls.push('repair'); if (scenario === 'repair-interrupted') throw bad('CAS_CONFLICT'); },
          register() { calls.push('register'); },
          ready() { calls.push('ready'); return state; },
          serve() {
            calls.push('serve');
            if (scenario === 'served-failed') throw bad('SERVED_CHECK_FAILED');
            if (scenario === 'pending') return { status: 'pending' };
            return { status: 'verified', identityVerified: true, api: true, interactions: true, indexSha: 'fixture-index' };
          },
          journal(name) { calls.push('journal:' + name); },
          release() { calls.push('release'); if (scenario === 'release-failed') throw bad('RELEASE_FAILED'); },
        };
        const result = await controlCompleteOwnedRecovery(folder, platform);
        const good = ['verified', 'checker-only'].includes(scenario);
        assert.equal(result.exitCode, good ? 0 : 1);
        assert.equal(result.realAccount, 'pending');
        assert.equal(result.humanAcceptance, 'pending');
        assert.equal(calls.includes('release'), good || scenario === 'release-failed');
        if (scenario === 'served-failed') assert.equal(result.served.status, 'failed');
        if (scenario === 'pending') assert.equal(result.services.lease, 'PRESERVED_PENDING_RECOVERY');
        if (scenario === 'release-failed') assert.equal(result.status, 'FINALIZATION_PENDING');
        if (scenario === 'checker-only') assert(!calls.includes('repair') && !calls.includes('register'));
        if (scenario === 'repair-interrupted') assert(!calls.includes('serve'));
        assert(!calls.includes('install') && !calls.includes('backup'));
        cases.push({ scenario, calls, status: result.status });
      }
      return cases;
    } finally { fs.rmSync(folder, { recursive: true }); }
  });
  await check('legacy user-scoped saved run binds raw bytes while leaving real account unverified', async () => {
    const item = { operationId: 'fixture-operation', runId: 'fixture-run', userId: 'fixture-user', accountId: 'default', currency: 'CNY' };
    const payload = { schemaVersion: 'portfolio.strategy_backtest.saved_run.v1', operationId: item.operationId,
      status: 'completed', resultAvailable: true, result: { runId: item.runId, request: { userId: item.userId } } };
    const bytesOf = value => Buffer.from(JSON.stringify(value));
    const bound = value => ({
      ...item, legacySource: { kind: 'legacy_user_scoped_saved_run', sourceAccountId: null, sourceCurrency: null,
        responseSha256: hash(bytesOf(value)) },
    });
    const savedReadback = verifySavedRunReadback(200, bytesOf(payload), bound(payload));
    assert.equal(savedReadback.sourceIdentityMissing, true);
    assert.equal(savedReadback.sourceAccountId, null);
    assert.equal(savedReadback.sourceCurrency, null);
    assert.throws(() => verifySavedRunReadback(200, bytesOf(payload), item), { code: 'SERVED_CHECK_FAILED' });
    const rawDrift = Buffer.from(JSON.stringify(payload, null, 2));
    assert.throws(() => verifySavedRunReadback(200, rawDrift, bound(payload)), /SHA drift/);
    for (const field of ['operationId', 'runId', 'userId']) {
      assert.throws(() => verifySavedRunReadback(200, bytesOf(payload), { ...bound(payload), [field]: 'another' }),
        { code: 'SERVED_CHECK_FAILED' });
    }
    for (const identity of [{ accountId: 'another' }, { currency: 'USD' }, { accountId: 'default' }, { currency: null }]) {
      const changed = { ...payload, result: { ...payload.result, request: { ...payload.result.request, ...identity } } };
      assert.throws(() => verifySavedRunReadback(200, bytesOf(changed), bound(changed)), { code: 'SERVED_CHECK_FAILED' });
    }
    for (const invalid of [{ resultAvailable: false }, { result: null }, { status: 'running' }]) {
      const changed = { ...payload, ...invalid };
      assert.throws(() => verifySavedRunReadback(200, bytesOf(changed), bound(changed)));
    }
    for (const invalid of [{ kind: 'unknown' }, { sourceAccountId: 'default' }, { sourceCurrency: 'CNY' }]) {
      const scoped = bound(payload);
      Object.assign(scoped.legacySource, invalid);
      assert.throws(() => verifySavedRunReadback(200, bytesOf(payload), scoped), { code: 'SERVED_SCOPE_PENDING' });
    }
    assert.throws(() => verifySavedRunReadback(408, bytesOf(payload), bound(payload)), { code: 'SERVED_CHECK_FAILED' });
    const full = { ...payload, result: { ...payload.result, request: { ...payload.result.request, accountId: 'default', currency: 'CNY' } } };
    assert.equal(verifySavedRunReadback(200, bytesOf(full), item).sourceIdentityMissing, false);
    await withFake({ savedReadback }, result => {
      assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
      assert.equal(result.realAccount, 'pending');
      assert.equal(result.served.realAccount.status, 'pending');
      assert.deepEqual(result.served.savedRunReadback, [savedReadback]);
    });
  });
  await check('legacy listener uses exact status binding and restores through the shared PID CAS', async () => {
    const folder = fs.mkdtempSync(root + '/control-');
    const target = path.join(folder, 'target');
    const runtime = path.join(target, '.runtime');
    const scripts = path.join(target, 'scripts');
    for (const dir of [runtime, scripts, path.join(target, 'logs')]) fs.mkdirSync(dir, { recursive: true });
    const probe = http.createServer();
    probe.listen(0, '127.0.0.1');
    await once(probe, 'listening');
    const { port } = probe.address();
    await new Promise(resolve => probe.close(resolve));
    assert(![3000, 4000, 4001, 4011, 5173].includes(port));
    const pidFile = path.join(runtime, 'fams-controller.pid');
    const filename = path.join(scripts, 'fams-service-controller.mjs');
    const source = `
      import http from 'node:http';
      import { spawn } from 'node:child_process';
      import { existsSync, writeFileSync } from 'node:fs';
      const port = Number(process.env.FAMS_CONTROLLER_PORT);
      const signalLog = ${JSON.stringify(path.join(folder, 'signal.log'))};
      let groupPeer;
      const server = http.createServer(async (req, res) => {
        if (req.url !== '/status' || existsSync('deny-status')) { res.writeHead(401).end(); return; }
        if (existsSync('extra-group') && !groupPeer) {
          groupPeer = spawn(process.execPath, ['-e',
            "const fs = require('node:fs'); const watch = setInterval(() => { if (!fs.existsSync('extra-group')) clearInterval(watch); }, 20);"],
            { stdio: 'ignore' });
          await new Promise(resolve => groupPeer.once('spawn', resolve));
          groupPeer.once('exit', () => { groupPeer = null; });
        }
        const status = { running: false, pid: null, owned: false, healthy: false };
        res.setHeader('Content-Type','application/json');
        res.end(JSON.stringify({ schemaVersion: 'fams.service-controller.status.v1',
          controller: { status: 'ready', pid: process.pid, port },
          backend: status, frontend: status, allowedTargets: ['frontend','backend','all'], allowedActions: ['stop','restart'] }));
      });
      process.on('SIGTERM', () => { writeFileSync(signalLog, 'TERM\\n', { flag:'a' });
        server.closeAllConnections(); server.close(); });
      server.listen(port, '127.0.0.1', () => {
        writeFileSync(${JSON.stringify(pidFile)}, process.pid + '\\n', { mode: 0o600 });
        console.log('legacy ready');
      });
    `;
    fs.writeFileSync(filename, source);
    const lock = lockLifecycle(runtime);
    const started = [];
    const firstLog = fs.openSync(path.join(folder, 'original.log'), 'wx');
    const adapter = (options = {}) => controlLegacyController(folder, {
      port, oldSha: hash(source), authorized: true, fence: lock.verify, ...options,
    });
    try {
      const owner = await launchOwnedProcess({ executable: node, cwd: target, args: ['scripts/fams-service-controller.mjs'],
        env: { FAMS_CONTROLLER_PORT: String(port) }, stdout: firstLog, writePid: info => { started.push(info); } });
      for (let i = 0; i < 50 && !fs.existsSync(pidFile); i++) await delay(40);
      assert.equal(fs.readFileSync(pidFile, 'utf8'), owner.pid + '\n');
      await assert.rejects(adapter({ authorized: false }).bindController(), { code: 'WAIT_QUIESCENCE' });
      await assert.rejects(adapter({ oldSha: 'f'.repeat(64) }).bindController(), { code: 'WAIT_QUIESCENCE' });
      fs.writeFileSync(path.join(target, 'deny-status'), '');
      await assert.rejects(adapter().bindController(), { code: 'WAIT_QUIESCENCE' });
      fs.unlinkSync(path.join(target, 'deny-status'));
      fs.writeFileSync(pidFile, process.pid + '\n');
      await assert.rejects(adapter().bindController(), { code: 'WAIT_QUIESCENCE' });
      fs.writeFileSync(pidFile, owner.pid + '\n');
      const marker = path.join(target, 'extra-group');
      fs.writeFileSync(marker, '');
      try {
        await assert.rejects(adapter().bindController(), { code: 'WAIT_QUIESCENCE' });
        assert.equal(groupMembers(owner.pgid).length, 2);
      } finally {
        fs.unlinkSync(marker);
        for (let i = 0; i < 50 && groupMembers(owner.pgid).length !== 1; i++) await delay(20);
      }
      assert.equal(groupMembers(owner.pgid).length, 1);
      const drifted = adapter();
      const seen = await drifted.bindController();
      assert.equal(seen.info.pid, owner.pid);
      assert.equal((await drifted.verifyController()).legacyCommandsObservable, false);
      const foreign = pidFile + '.replacement';
      fs.writeFileSync(foreign, owner.pid + '\n');
      fs.renameSync(foreign, pidFile);
      await assert.rejects(drifted.stopLegacyController(seen, () => assert.fail('drifted PID reached TERM')), /PID_RECORD_DRIFT/);
      assert(!fs.existsSync(path.join(folder, 'signal.log')));
      const verified = adapter();
      const original = await verified.bindController();
      const before = verified.pidRecords().controller;
      const after = await verified.stopLegacyController(original, async () => {});
      assert.deepEqual(after.pid, before.pid);
      assert(after.stopping);
      assert.equal(processIdentity(owner.pid), null);
      assert.equal(fs.readFileSync(path.join(folder, 'signal.log'), 'utf8'), 'TERM\n');
      const restored = await verified.restoreLegacyController(info => {
        started.push(info);
        assert.equal(fs.readFileSync(pidFile, 'utf8'), owner.pid + '\n');
      }, () => {});
      assert.notEqual(restored.info.pid, owner.pid);
      assert.equal(verified.controllerKind(), 'legacy');
      assert.equal(fs.readFileSync(pidFile, 'utf8'), restored.info.pid + '\n');
      assert.equal(verified.pidRecords().controller.stopping, null);
      assert.equal((await verified.verifyController()).pid, restored.info.pid);
      await assert.rejects(verified.life.controller(), { code: 'WAIT_QUIESCENCE' });
      return { originalPid: owner.pid, restoredPid: restored.info.pid, legacyCommandsObservable: false,
        pidReadback: true, candidateProtocolRejectedLegacy: true };
    } finally {
      try {
        for (const info of started) if (processIdentity(info.pid)) {
          await stopOwnedGroup(info, groupMembers(info.pgid), 4000);
          assert.equal(processIdentity(info.pid), null);
        }
      } finally {
        fs.closeSync(firstLog);
        lock.release();
        const reacquired = lockLifecycle(runtime);
        reacquired.release();
        fs.rmSync(folder, { recursive: true });
      }
    }
  });
  await check('legacy scope binds exact operation and source before ordinary maintenance can hand off', async () => {
    const allowed = { ...authorization, lifecycleScopeSha: 'a'.repeat(64),
      scope: { ...authorization.scope, services: { ...authorization.scope.services, controller: true } },
      legacyControllerHandoff: handoffScope('install') };
    assert.equal(validateRequest(allowed), allowed);
    for (const key of Object.keys(allowed.legacyControllerHandoff)) {
      assert.throws(() => validateRequest({ ...allowed, legacyControllerHandoff: { ...allowed.legacyControllerHandoff, [key]: false } }),
        { code: 'PREPARED_NOT_AUTHORIZED' });
    }
    await withFake({ lifecycle: true, legacyController: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(!fixture.calls.includes('TERM:legacy-controller') && !fixture.calls.includes('backup-use-case'));
    });
  });
  await check('legacy handoff stops only the pinned controller before healthy backup and candidate activation', () =>
    withFake({ lifecycle: true, legacyController: true, handoff: true }, (result, fixture) => {
      assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
      assert.equal(result.services.beforeHandoff.controller.info.pid, 13);
      assert.equal(result.services.beforeHandoff.legacyCommandsObservable, false);
      assert.equal(result.services.afterHandoff.verified, true);
      assert.equal(result.services.failureRecoveryTarget.controller, 'legacy');
      for (const [before, after] of [['TERM:legacy-controller', 'backup-use-case'], ['backup-use-case', 'TERM:backend'],
        ['TERM:backend', 'commit'], ['commit', 'launch:controller']]) {
        assert(fixture.calls.indexOf(before) >= 0 && fixture.calls.indexOf(before) < fixture.calls.indexOf(after));
      }
      assert(!fixture.calls.includes('launch:legacy-controller-status'));
    }));
  await check('legacy handoff refuses unknown or newly busy backend and keeps uncertain exits pending', async () => {
    for (const failure of [{ offline: true }, { handoffFreshBusy: true }]) {
      await withFake({ lifecycle: true, legacyController: true, handoff: true, ...failure }, (result, fixture) => {
        assert.equal(result.status, 'WAIT_QUIESCENCE');
        assert(!fixture.calls.includes('TERM:legacy-controller') && !fixture.calls.includes('backup-use-case'));
      });
    }
    for (const failure of [{ handoffUnknownExit: true }, { handoffLateBackend: true }]) {
      await withFake({ lifecycle: true, legacyController: true, handoff: true, ...failure }, (result, fixture) => {
        assert.equal(result.status, 'ROLLBACK_PENDING');
        assert.equal(result.services.lease, 'PRESERVED_PENDING_RECOVERY');
        assert(!fixture.calls.includes('backup-use-case') && !fixture.calls.includes('launch:legacy-controller-status'));
      });
    }
  });
  await check('legacy controller recovery uses the original code after post-handoff failures', async () => {
    for (const failure of [{ handoffPostProbe: true }, { backupError: true }, { earlyThrow: true }, { commitError: true },
      { startupError: true }, { postCheckError: true }, { handoffLogError: true }]) {
      await withFake({ lifecycle: true, legacyController: true, handoff: true, ...failure }, (result, fixture) => {
        assert.equal(result.services.controller.status, 'LEGACY_RESTORED');
        assert.equal(result.services.status, 'ORIGINAL_STATE_VERIFIED');
        assert.equal(result.services.lease, 'RELEASED');
        assert.equal(String(fs.readFileSync(fixture.code)), 'before');
        assert(result.exitCode !== 0);
        assert(fixture.calls.includes('launch:legacy-controller-status'));
      });
    }
    for (const failure of [{ legacyRestoreError: true }, { restoreLogError: true }]) {
      await withFake({ lifecycle: true, legacyController: true, handoff: true, backupError: true, ...failure }, result => {
        assert.equal(result.status, 'ROLLBACK_PENDING');
        assert.equal(result.services.status, 'RESTORE_PENDING');
        assert.equal(result.services.lease, 'PRESERVED_PENDING_RECOVERY');
        assert.equal(result.profile.primary.code, 'BACKUP_FAILED');
      });
    }
  });
  await check('legacy restoration on exact explicit rollback requires recorded custody and approval', async () => {
    await withFake({ lifecycle: true, cooperativeController: true, previousLegacy: true, rollback: true },
      (result, fixture) => {
        assert.equal(result.status, 'PREPARED_NOT_AUTHORIZED');
        assert(!fixture.calls.includes('TERM:controller'));
      });
    await withFake({ lifecycle: true, cooperativeController: true, previousLegacy: true, rollback: true, handoff: true },
      (result, fixture) => {
        assert.equal(result.status, 'CODE_ROLLBACK_COMPLETE');
        assert.equal(result.services.controller.status, 'LEGACY_RESTORED');
        assert(fixture.calls.indexOf('TERM:controller') < fixture.calls.indexOf('launch:legacy-controller-status'));
      });
  });
  await check('maintenance default import has zero operational effects', async () => {
    const trap = `
      import fs from 'node:fs';
      import childProcess from 'node:child_process';
      import { syncBuiltinESMExports } from 'node:module';
      const reject = () => { throw new Error('unexpected operational effect'); };
      globalThis.fetch = reject;
      for (const fn of ['mkdirSync','writeFileSync','appendFileSync','unlinkSync','rmdirSync','renameSync','rmSync']) fs[fn] = reject;
      const open = fs.openSync;
      fs.openSync = (name, flags, ...args) => {
        if ((typeof flags !== 'number' && flags !== 'r') ||
          (typeof flags === 'number' && (flags & (fs.constants.O_WRONLY|fs.constants.O_RDWR|fs.constants.O_CREAT))) ||
          /(?:\\.env|launch\\.json|\\.db|\\.lock)(?:$|[.-])/.test(String(name))) reject();
        return open(name, flags, ...args);
      };
      childProcess.spawn = childProcess.execFile = childProcess.spawnSync = reject;
      syncBuiltinESMExports();`;
    const preload = 'data:text/javascript;base64,' + Buffer.from(trap).toString('base64');
    const imported = runNode(['--import', preload, '--input-type=module', '-e', 'await import(' + JSON.stringify(main) + ')']);
    fs.writeFileSync(path.join(evidenceRoot, 'import.json'), JSON.stringify(imported, null, 2));
    assert.deepEqual(imported, { status: 0, stdout: '', stderr: '' });
    return { importExit: imported.status };
  });
  await check('bare approval, missing exact plan and frontend-only authorization are refused', async () => {
    for (const request of ['approved', { ...authorization, planSha: null },
      { ...authorization, scope: { ...authorization.scope, services: { frontend: true } } }]) {
      assert.throws(() => validateRequest(request), { code: 'PREPARED_NOT_AUTHORIZED' });
      const result = await executeMaintenance(request);
      assert.equal(result.status, 'PREPARED_NOT_AUTHORIZED');
      assert.equal(result.recovery, null);
      assert.equal(result.exitCode, 1);
    }
  });
  await check('unknown lease preserved and no backup executed', () => withFake({ unknownLease: true },
    (result, fixture) => { assert.equal(result.status, 'WAIT_QUIESCENCE'); assert.deepEqual(fixture.calls, []); }));
  await check('plan mismatch before profile hooks', () => withFake({ planDrift: true },
    (result, fixture) => { assert.equal(result.status, 'CAS_CONFLICT'); assert(!fixture.calls.includes('approval')); }));
  await check('tool drift before private lease', () => withFake({ drift: true },
    (result, fixture) => { assert.equal(result.status, 'TOOL_DRIFT'); assert.deepEqual(fixture.calls, []); }));
  for (const [name, options] of [
    ['API offline', { offline: true }],
    ['Operation field missing', { badHealth: value => { delete value.operations.queuedOperations; } }],
    ['scheduler null', { badHealth: value => { value.schedulers.dailyPortfolioReview = null; } }],
    ['active operation', { badHealth: value => { value.operations.runningOperations = 1; } }],
    ['live scheduler lease', { badHealth: value => {
      value.schedulers.dailyPortfolioReview.lease = { leaseOwner: 'fixture', leaseExpiresAt: '2026-12-02T10:01:00.000Z' };
    } }],
    ['SQLite structural anomaly with missing backup', { badHealth: value => { value.runtimeHealth.structuralCheck.healthy = false; } }],
    ['SQLite check unknown', { badHealth: value => { value.runtimeHealth.integrityCheck = null; } }],
  ]) {
    await check(name + ' refuses backup and commit', () => withFake(options, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(!fixture.calls.includes('backup-use-case') && !fixture.calls.includes('commit'));
    }));
  }
  await check('missing recent backup alone permits full ordered maintenance', () => withFake({}, (result, fixture) => {
    assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
    assert.equal(result.exitCode, 0);
    assert.equal(result.backup.verified, true);
    assert(fixture.calls.indexOf('backup') < fixture.calls.indexOf('TERM:backend'));
    assert(fixture.calls.indexOf('TERM:backend') < fixture.calls.indexOf('commit'));
    assert(fixture.calls.indexOf('commit') < fixture.calls.indexOf('launch:backend'));
  }));
  await check('missing actual served identity reports installed pending', () => withFake({ pending: true }, result => {
    assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_PENDING');
    assert.equal(result.code, 'INSTALLED');
    assert.equal(result.exitCode, 1);
    assert.equal(result.humanAcceptance, 'pending');
  }));
  for (const [name, options, status] of [
    ['backup failure', { backupError: true }, 'FAILED'],
    ['task appeared during backup', { backupNewTask: true }, 'WAIT_QUIESCENCE'],
  ]) {
    await check(name + ' leaves zero commits and no stop', () => withFake(options, (result, fixture) => {
      assert.equal(result.status, status);
      assert(fixture.calls.includes('backup-use-case') && !fixture.calls.includes('commit'));
      assert(!fixture.calls.some(call => call.startsWith('TERM:')));
    }));
  }
  for (const [name, options] of [
    ['early recovery directory/log failure', { early: true }],
    ['early profile throw before journal', { earlyThrow: true }],
    ['after stop observation log failure', { postStopLog: true }],
    ['startup failure', { startupError: true }],
    ['served frontend readiness failure', { frontendReadyError: true }],
    ['served checks failure', { postCheckError: true }],
    ['failure with originally absent frontend', { noFrontend: true, postCheckError: true }],
  ]) {
    await check(name + ' restores only original services and exact code', () => withFake(options, (result, fixture) => {
      assert.equal(result.services.status, 'ORIGINAL_STATE_VERIFIED');
      assert.equal(Boolean(fixture.running.frontend), !options.noFrontend);
      assert(fixture.running.backend);
      assert.equal(String(fs.readFileSync(fixture.code)), 'before');
      assert.equal(result.exitCode, 1);
      if (!options.noFrontend) assert(fixture.calls.includes('readiness:frontend:old'));
      else assert(!fixture.calls.includes('readiness:frontend:old'));
      if (options.startupError || options.postCheckError || options.frontendReadyError) {
        assert.equal(result.code, 'CODE_ROLLBACK_COMPLETE');
      }
    }));
  }
  await check('explicit rollback verifies prior original service absence', () => withFake({ rollback: true }, (result, fixture) => {
    assert.equal(result.status, 'CODE_ROLLBACK_COMPLETE');
    assert.equal(result.services.status, 'ORIGINAL_STATE_VERIFIED');
    assert.equal(result.exitCode, 0);
    assert.equal(fixture.running.frontend, null);
    assert(fixture.running.backend);
  }));
  await check('offline rollback waits unless original-code bootstrap is separately scoped', async () => {
    const offlineRequest = { ...authorization, operation: 'rollback', launchProfileSha: 'a'.repeat(64),
      scope: { ...authorization.scope, code: 'rollback' } };
    const offlineBootstrap = { planSha, action: 'start_original_backend_for_health',
      launchProfileSha: offlineRequest.launchProfileSha, originalEntrySha: 'b'.repeat(64), backendEnvSha: null,
      wrapperSha: '773dfaaa0797f3f238bd9a58ff9484bdc88ab729ec26ee1096a0f2cd1da03e9e',
      acceptsFamsStartupWrites: true };
    assert.equal(validateRequest({ ...offlineRequest, offlineBootstrap }).offlineBootstrap, offlineBootstrap);
    for (const field of Object.keys(offlineBootstrap)) {
      assert.throws(() => validateRequest({ ...offlineRequest, offlineBootstrap: { ...offlineBootstrap, [field]: false } }),
        { code: 'PREPARED_NOT_AUTHORIZED' });
    }
    await withFake({ rollback: true, noBackend: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(!fixture.calls.includes('launch:backend'));
    });
    await withFake({ rollback: true, noBackend: true, unknownBackend: true, bootstrap: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(!fixture.calls.includes('bootstrap-bind') && !fixture.calls.includes('launch:backend'));
    });
    await withFake({ rollback: true, noBackend: true, bootstrap: true, bootstrapDrift: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(fixture.calls.includes('bootstrap-bind') && !fixture.calls.includes('launch:backend'));
    });
    await withFake({ rollback: true, noBackend: true, bootstrap: true, bootstrapBusy: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(result.bootstrap.famsStartupWritesPossible);
      assert.equal(result.services.status, 'BOOTSTRAP_RUNNING_WAIT');
      assert(fixture.running.backend && !fixture.calls.includes('TERM:backend') && !fixture.calls.includes('explicit-rollback'));
    });
    await withFake({ rollback: true, noBackend: true, bootstrap: true }, (result, fixture) => {
      assert.equal(result.status, 'CODE_ROLLBACK_COMPLETE');
      assert(result.bootstrap.famsStartupWritesPossible);
      assert(fixture.calls.indexOf('bootstrap-bind') < fixture.calls.indexOf('launch:backend'));
      assert(fixture.calls.indexOf('journal:bootstrap_health_ready') < fixture.calls.indexOf('TERM:backend'));
      assert(fixture.calls.indexOf('TERM:backend') < fixture.calls.indexOf('explicit-rollback'));
    });
  });
  await check('offline install requires exact bootstrap and restores pre-bootstrap absence after failure', async () => {
    const launchProfileSha = 'a'.repeat(64);
    const offlineBootstrap = { operation: 'install', planSha, action: 'start_original_backend_for_health',
      launchProfileSha, originalEntrySha: 'b'.repeat(64), backendEnvSha: null, acceptsFamsStartupWrites: true,
      wrapperSha: '773dfaaa0797f3f238bd9a58ff9484bdc88ab729ec26ee1096a0f2cd1da03e9e' };
    assert.equal(validateRequest({ ...authorization, launchProfileSha, offlineBootstrap }).offlineBootstrap, offlineBootstrap);
    for (const key of Object.keys(offlineBootstrap)) {
      assert.throws(() => validateRequest({ ...authorization, launchProfileSha,
        offlineBootstrap: { ...offlineBootstrap, [key]: false } }), { code: 'PREPARED_NOT_AUTHORIZED' });
    }
    await withFake({ noBackend: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(!fixture.calls.includes('launch:backend') && !fixture.calls.includes('backup-use-case'));
    });
    await withFake({ noBackend: true, bootstrap: true, bootstrapBusy: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert.equal(result.services.status, 'BOOTSTRAP_RUNNING_WAIT');
      assert.equal(result.services.beforeBootstrap.running.backend, false);
      assert.equal(result.services.afterBootstrap.running.backend, true);
      assert.equal(result.services.failureRecoveryTarget.backend, false);
      assert(fixture.running.backend && !fixture.calls.includes('TERM:backend') && !fixture.calls.includes('backup-use-case'));
    });
    for (const fault of [{ earlyThrow: true }, { backupError: true }, { postCheckError: true }]) {
      await withFake({ noBackend: true, bootstrap: true, ...fault }, (result, fixture) => {
        assert.equal(result.services.status, 'ORIGINAL_STATE_VERIFIED');
        assert.equal(fixture.running.backend, null);
        assert.equal(result.services.failureRecoveryTarget.backend, false);
        assert.equal(String(fs.readFileSync(fixture.code)), 'before');
      });
    }
    await withFake({ noBackend: true, bootstrap: true, bootstrapUnknown: true, cleanupFailed: true }, (result, fixture) => {
      assert.equal(result.primary.code, 'CONTROLLED_START_FAILED');
      assert.equal(result.services.lease, 'PRESERVED_PENDING_RECOVERY');
      assert.equal(result.services.status, 'RESTORE_PENDING');
      assert(!fixture.calls.includes('backup-use-case') && !fixture.calls.includes('TERM:backend'));
      assert.equal(result.secondary.find(row => row.cleanup === 'pending').pid, fixture.running.backend.info.pid);
      assert(result.recovery.observation);
    });
    await withFake({ noBackend: true, bootstrap: true }, (result, fixture) => {
      assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
      assert(fixture.calls.indexOf('bootstrap-bind') < fixture.calls.indexOf('launch:backend'));
      assert(fixture.calls.indexOf('journal:bootstrap_health_ready') < fixture.calls.indexOf('backup-use-case'));
      const event = fs.readFileSync(path.join(result.recovery.observation, 'events.fixture.jsonl'), 'utf8').trim().split('\n')
        .map(line => JSON.parse(line)).find(row => row.action === 'original_services').value;
      assert.equal(event.beforeBootstrap.running.backend, false);
      assert.equal(event.afterBootstrap.running.backend, true);
      assert.equal(event.failureRecoveryTarget.backend, false);
      assert.equal(event.running.backend, false);
    });
  });
  await check('spawned-but-unready candidate restores only after owned cleanup is verified', async () => {
    await withFake({ spawnFailure: true }, result => {
      assert.equal(result.code, 'CODE_ROLLBACK_COMPLETE');
      assert.equal(result.services.status, 'ORIGINAL_STATE_VERIFIED');
      assert(result.services.effects.some(row => row.cleanup === 'stopped' && Number.isInteger(row.pid)));
    });
    await withFake({ spawnFailure: true, cleanupFailed: true }, result => {
      assert.equal(result.status, 'ROLLBACK_PENDING');
      assert.equal(result.services.lease, 'PRESERVED_PENDING_RECOVERY');
      assert.equal(result.profile.primary.code, 'CONTROLLED_START_FAILED');
      assert(result.secondary.some(row => row.action === 'launch_cleanup:backend' && Number.isInteger(row.pid)));
    });
  });
  await check('maintenance coexists with a cooperating controller and rolls back its own candidate controller', async () => {
    await withFake({ cooperativeController: true }, (result, fixture) => {
      assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
      assert.equal(result.services.controller.original, 13);
      assert(!fixture.calls.includes('TERM:controller'));
    });
    await withFake({ cooperativeController: true, lifecycle: true }, (result, fixture) => {
      assert.equal(result.status, 'WAIT_QUIESCENCE');
      assert(!fixture.calls.includes('TERM:controller') && !fixture.calls.includes('commit'));
    });
    await withFake({ lifecycle: true, postCheckError: true }, (result, fixture) => {
      assert.equal(result.code, 'CODE_ROLLBACK_COMPLETE');
      assert.equal(result.services.controller.status, 'ORIGINAL_ABSENCE_VERIFIED');
      assert(fixture.calls.indexOf('commit') < fixture.calls.indexOf('launch:controller'));
      assert(fixture.calls.indexOf('launch:controller') < fixture.calls.indexOf('launch:backend'));
      assert(fixture.calls.indexOf('TERM:controller') < fixture.calls.indexOf('rollback'));
    });
  });
  await check('declared served technical GET is narrow and all undeclared reads get an abort category', () => {
    const decide = (href, method = 'GET') => servedRequestDecision({ method, url: new URL(href), history: [], savedRuns: [] });
    const web = 'http://127.0.0.1:3000';
    assert.equal(decide(web + '/vite.svg'), 'allowed');
    assert.equal(decide(web + '/vite.svg?q=x'), 'undeclared_get');
    assert.equal(decide(web + '/api/v1/unknown'), 'undeclared_api_get');
    assert.equal(decide(web + '/api/v1/research-history/unknown'), 'undeclared_scoped_read');
    assert.equal(decide('https://example.invalid/vite.svg'), 'external_origin');
    assert.equal(decide(web + '/vite.svg', 'POST'), 'undeclared_method');
  });
  for (const [name, options] of [
    ['new tasks block rollback', { postCheckAlive: true }],
    ['foreign code blocks rollback', { foreign: true }],
  ]) {
    await check(name + ' and preserves recovery locations', () => withFake(options, (result, fixture) => {
      assert.equal(result.status, 'ROLLBACK_PENDING');
      assert.equal(result.services.status, options.foreign ? 'RESTORE_PENDING' : 'CANDIDATE_READY_ROLLBACK_DEFERRED');
      assert.equal(result.services.lease, options.foreign ? 'PRESERVED_PENDING_RECOVERY' : 'RELEASED');
      assert.equal(result.recovery.code, fixture.platform.recoveryRoot);
      assert.equal(String(fs.readFileSync(fixture.code)), options.foreign ? 'foreign drift' : 'after');
      assert(!fixture.calls.includes('rollback'));
    }));
  }
  for (const [name, options] of [
    ['observation journal write', { logError: true }], ['durable result write', { persistError: true }],
    ['service log descriptor close', { closeError: true }],
  ]) {
    await check(name + ' failure keeps committed effects and nonzero exit', () => withFake(options, (result, fixture) => {
      assert.equal(result.status, 'FINALIZATION_PENDING');
      assert.equal(result.operationStatus, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
      assert.equal(result.code, 'INSTALLED');
      assert.equal(result.services.status, 'CANDIDATE_READY');
      assert.equal(result.exitCode, 1);
      assert.equal(String(fs.readFileSync(fixture.code)), 'after');
    }));
  }
  await check('backup manifest and streamed readback reject wrong target, FK errors and drift', async () => {
    const folder = fs.mkdtempSync(root + '/control-');
    try {
      const bytes = Buffer.from('Non-financial backup readback control.');
      const backupPath = path.join(folder, 'non-financial.db');
      const manifestPath = backupPath + '.manifest.json';
      const manifest = { databasePath: databaseFile, backupPath, integrityCheck: 'ok', foreignKeyViolationCount: 0, sha256: hash(bytes),
        backupSizeBytes: bytes.length, sourceSizeBytes: bytes.length, schemaVersion: 'fams.sqlite-verified-backup.v1',
        reason: 'manual_cli', createdAt: now, method: 'sqlite_online_backup_cli' };
      const report = { manifest, manifestPath, status: 'completed', removed: [] };
      fs.writeFileSync(backupPath, bytes);
      fs.writeFileSync(manifestPath, JSON.stringify(manifest));
      await assert.rejects(verifyBackup(folder, report, '/synthetic-only/wrong.db'), { code: 'BACKUP_FAILED' });
      await assert.rejects(verifyBackup(folder, { ...report, manifest: { ...manifest, foreignKeyViolationCount: 1 } },
        databaseFile), { code: 'BACKUP_FAILED' });
      const verified = await verifyBackup(folder, report, databaseFile);
      assert.equal(verified.sha256, manifest.sha256);
      fs.writeFileSync(backupPath, Buffer.alloc(bytes.length, 'x'));
      await assert.rejects(verifyBackup(folder, report, databaseFile), { code: 'BACKUP_FAILED' });
      return { bytes: bytes.length, backupSha: verified.sha256 };
    } finally { fs.rmSync(folder, { recursive: true }); }
  });
  await check('private Windows ACL is created, read back and existing leaf refused', async () => {
    const folder = root + '/control-acl-' + randomUUID();
    try {
      await controlPrivateDirectory(folder);
      fs.writeFileSync(path.join(folder, 'marker'), 'non-financial');
      assert.equal(fs.readFileSync(path.join(folder, 'marker'), 'utf8'), 'non-financial');
      await assert.rejects(controlPrivateDirectory(folder), { code: 'PRIVATE_RECOVERY_PENDING' });
    } finally { if (fs.existsSync(folder)) fs.rmSync(folder, { recursive: true }); }
  });
  await check('real control child owns socket and group, rejects altered identity and exits on TERM', async () => {
    const folder = fs.mkdtempSync(root + '/control-');
    const logfile = path.join(folder, 'child.log');
    const fd = fs.openSync(logfile, 'wx', 0o600);
    let owned;
    let log;
    try {
      const program = `
        import http from 'node:http';
        const server = http.createServer((req, res) => res.end('non-financial'));
        server.listen(0, '127.0.0.1', () => console.log(server.address().port));
        process.on('SIGTERM', () => server.close(() => console.log('TERM complete')));`;
      let recorded;
      owned = await launchOwnedProcess({ executable: node, args: ['--input-type=module', '-e', program],
        cwd: folder, env: { PATH: '/usr/bin:/bin' }, stdout: fd, writePid(info) { recorded = info; } });
      assert.deepEqual(owned, recorded);
      assert.throws(() => assertProcessIdentity({ ...owned, startTime: '0' }), /PROCESS_IDENTITY_CONFLICT/);
      let port;
      for (let attempt = 0; attempt < 40; attempt++) {
        log = fs.readFileSync(logfile, 'utf8');
        port = Number(log.trim());
        if (Number.isInteger(port) && port > 1024) break;
        await delay(50);
      }
      assert(port > 1024);
      const evidence = listenerEvidence(owned.pid, port);
      assert(evidence.every(row => row.heldByExpectedPid));
      const body = await (await fetch('http://127.0.0.1:' + port, { signal: AbortSignal.timeout(1500) })).text();
      assert.equal(body, 'non-financial');
      await stopOwnedGroup(owned, groupMembers(owned.pgid), 5000);
      assert.equal(processIdentity(owned.pid), null);
      log = fs.readFileSync(logfile, 'utf8');
      assert.match(log, /TERM complete/);
      return { pid: owned.pid, loggedSIGTERM: true, portOwnership: true, remaining: groupMembers(owned.pgid).length };
    } finally {
      try {
        if (owned && processIdentity(owned.pid)) await stopOwnedGroup(owned, groupMembers(owned.pgid), 5000);
      } finally {
        fs.closeSync(fd);
        if (log !== undefined) fs.writeFileSync(path.join(evidenceRoot, 'test-process.stdout-stderr.log'), log);
        fs.rmSync(folder, { recursive: true });
      }
    }
  });
} finally {
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  const summary = { schemaVersion: 'fams.native.maintenance.controls.v1', nonFinancial: true,
    realMaintenanceExecuted: false, exitCode: process.exitCode ?? 0, listenerClosed: !server.listening, cases };
  fs.writeFileSync(path.join(evidenceRoot, 'controls.json'), JSON.stringify(summary, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ passed: cases.filter(row => row.status === 'passed').length, total: cases.length,
    exitCode: summary.exitCode, controls: evidenceRoot + '/controls.json' }));
}
}
