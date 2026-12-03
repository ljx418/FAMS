import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { assertProcessIdentity, groupMembers, listenerEvidence, processIdentity } from './mainline-publication-safety.mjs';
import { controllerPort, lifeBlock, lockLifecycle, normalRuntime, normalizeHealth, portRows,
  protocol, resolveBackendDatabase, serviceSpecs, verifyControllerProtocol } from './fams-lifecycle-coordination.mjs';
export { normalizeHealth };

const target = '/mnt/c/workspace/financial-asset-manager';
const windows = '/mnt/c/Users/Administrator/AppData/Local/FAMS';
const recovery = windows + '/native-publication-recovery';
const controls = windows + '/normal-lifecycle-controls-20261202/codex-fix/vite-owned-recovery';
const ownedRun = 'mainline-live-20261202';
const ownedPlan = '95f506b5de6871a0ed3c4aa0a2315c4bd9f269421a54d2a881d30a7671369daa';
const helperPath = 'scripts/fams-lifecycle-coordination.mjs';
const source = path.dirname(fileURLToPath(import.meta.url));
const helperSource = path.join(source, path.basename(helperPath));
const profilePath = source + '/mainline-native-publication.mjs';
const profileSha = '926bb2e563277327d38d8a8093141449ddd9a554d4726d1080880b245a66d2ef';
const reviewPath = target + '/docs/audits/platform-productization-2026-11-21/SC_NATIVE_PUBLICATION_PROFILE_INDEPENDENT_REVIEW_20261202.md';
const reviewSha = 'bb5ad5faba6027c9017aab84299e573eddbd0f44fd4b27e518acd5399a62045d';
const candidates = { backend: 'fams-sb-transition-844', frontend: 'fams-mainline-integration-077' };
const candidateSha = { backend: '25b0dcc2273ab2d573c0eaf30e52b4c176fd9d33034efbc0133f15046e6614b5',
  frontend: '2bf3d52fcd9f94bdc55574323a0301bed121f1c72f0a9251786bfc2846e8a052' };
const node = '/usr/bin/node';
const sides = ['backend', 'frontend'];
const indexPath = 'frontend/dist/index.html';
const frontendAuthorization = target + '/docs/audits/qqq-research/669_FAMS_FRONTEND_CONTINUING_AUTHORIZATION.md';
const frontendAuthorizationSha = '7e582b45a1c6f2d13c2ed54b9a7e0701d3ef3a3f195f22bc0d2d05c94d0e0847';
const controllerPath = 'scripts/fams-service-controller.mjs';
const legacyControllerSha = 'de81ff66552271dd24c5e6ab56e66048b6a6fbfb72ae8f94bbfc2f16d0425300';
const sha = /^[0-9a-f]{64}$/;
const id = /^[A-Za-z0-9_-]{1,128}$/;
const runName = /^[a-z0-9][a-z0-9-]{0,58}$/;
const reserved = /^(con|prn|aux|nul|com[0-9]|lpt[0-9])$/i;
const count = value => Number.isSafeInteger(value) && value >= 0;
const iso = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const encode = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const stat = filename => fs.lstatSync(filename, { throwIfNoEntry: false });
const problem = (code, message) => Object.assign(new Error(message), { code });
const requireThat = (condition, code, message) => { if (!condition) throw problem(code, message); };
const issue = error => ({ code: error?.code ?? 'FAILED', message: String(error?.message ?? error),
  ...(Array.isArray(error?.secondary) ? { secondary: error.secondary } : {}) });
const exec = promisify(execFile);
const until = (file, expected) => requireThat(digest(read(file, 32 * 1024 * 1024)) === expected,
  'TOOL_DRIFT', 'Pinned bytes changed: ' + file);

function physical(filename, directory = false) {
  const entry = stat(filename);
  requireThat(entry && (directory ? entry.isDirectory() : entry.isFile()) && fs.realpathSync(filename) === filename,
    'PATH_UNVERIFIED', 'Physical path required: ' + filename);
  return entry;
}

function read(filename, limit = 128 * 1024) {
  physical(filename);
  const initial = fs.lstatSync(filename, { bigint: true });
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    requireThat(before.isFile() && before.dev === initial.dev && before.ino === initial.ino &&
      before.size <= BigInt(limit), 'FILE_LIMIT', 'Bounded stable file required: ' + filename);
    const bytes = Buffer.alloc(Number(before.size) + 1);
    let offset = 0;
    while (offset < bytes.length) {
      const count = fs.readSync(fd, bytes, offset, bytes.length - offset, null);
      if (count === 0) break;
      offset += count;
    }
    const after = fs.fstatSync(fd, { bigint: true });
    requireThat(offset === Number(before.size) && before.mtimeNs === after.mtimeNs &&
      before.ctimeNs === after.ctimeNs, 'FILE_CHANGED', 'File changed: ' + filename);
    return bytes.subarray(0, offset);
  } finally { fs.closeSync(fd); }
}

function syncDirectory(filename) {
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function durable(filename, data) {
  const fd = fs.openSync(filename, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, encode(data));
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
  syncDirectory(path.dirname(filename));
}

const authorizationIdentity = item => typeof item?.reference === 'string' && item.reference.trim().length > 0 &&
  item.reference.length <= 512 && typeof item.approvedBy === 'string' && item.approvedBy.trim().length > 0 &&
  item.approvedBy.length <= 128 && Number.isFinite(Date.parse(item.approvedAt));

export function validateRequest(request) {
  const bound = request?.releaseBindingSha !== undefined;
  const candidateIdentity = sides.every(side => {
    const item = request?.candidates?.[side];
    return bound ? typeof item?.jobId === 'string' && sha.test(item.manifestSha ?? '') :
      item?.jobId === candidates[side] && item.manifestSha === candidateSha[side];
  });
  const valid = request?.schemaVersion === 'fams.native.maintenance.request.v1' &&
    request.releaseBindingFile === undefined && request.authorization?.releaseBindingFile === undefined &&
    request.target === target && sha.test(request.planSha ?? '') && runName.test(request.run ?? '') &&
    !reserved.test(request.run) && candidateIdentity &&
    (bound ? (typeof request.releaseBindingSha === 'string' && sha.test(request.releaseBindingSha) &&
      request.authorization?.releaseBindingSha === request.releaseBindingSha &&
      request.authorization?.planSha === request.planSha && request.authorization?.operation === request.operation &&
      request.lifecycleScopeSha === undefined && request.legacyControllerHandoff === undefined &&
      request.offlineBootstrap === undefined) : request.authorization?.releaseBindingSha === undefined) &&
    ['install', 'rollback'].includes(request.operation) &&
    authorizationIdentity(request.authorization) &&
    typeof request.databaseFile === 'string' && request.databaseFile.startsWith('/') &&
    path.normalize(request.databaseFile) === request.databaseFile && !/[\u0000-\u001f?'#]/.test(request.databaseFile) &&
    request.scope?.code === request.operation && request.scope.healthRead === true &&
    (request.operation === 'rollback' || request.scope?.consistentBackup === true) &&
    request.scope?.failureRecovery?.code === true && request.scope?.failureRecovery?.services === true &&
    request.scope?.services?.backend === true && request.scope?.services?.frontend === true &&
    typeof request.scope?.servedReads === 'boolean' &&
    (request.lifecycleScopeSha === undefined || (sha.test(request.lifecycleScopeSha) && request.scope.services.controller === true));

  requireThat(valid, 'PREPARED_NOT_AUTHORIZED', 'Exact user approval, operation, target, candidates, database, plan and action scope required');
  if (request.offlineBootstrap !== undefined) {
    const item = request.offlineBootstrap;
    requireThat(item?.action === 'start_original_backend_for_health' &&
      (item.operation === request.operation || (item.operation === undefined && request.operation === 'rollback')) &&
      item.planSha === request.planSha && item.wrapperSha === livePins[wrapper] &&
      item.launchProfileSha === request.launchProfileSha && sha.test(item.launchProfileSha ?? '') &&
      sha.test(item.originalEntrySha ?? '') && (item.backendEnvSha === null || sha.test(item.backendEnvSha ?? '')) &&
      item.acceptsFamsStartupWrites === true, 'PREPARED_NOT_AUTHORIZED',
    'Exact offline bootstrap approval and original launch identity required');
  }
  if (request.controllerPort !== undefined) controllerPort(request.controllerPort);
  if (request.legacyControllerHandoff !== undefined) {
    const handoff = request.legacyControllerHandoff;
    requireThat(request.lifecycleScopeSha && request.scope.services.controller === true &&
      handoff?.action === 'handoff_pinned_legacy_controller' && handoff.operation === request.operation &&
      handoff.planSha === request.planSha && handoff.sourceSha256 === legacyControllerSha &&
      handoff.restoreOriginalController === true && handoff.acceptsInterruptedLegacyCommands === true,
    'PREPARED_NOT_AUTHORIZED', 'Exact approved old controller handoff, possible interrupted commands, and restoration scope required');
  }
  return request;
}

function validateFrontendRequest(request, expectedTarget = target) {
  const item = request?.authorization;
  const candidate = request?.candidates?.frontend;
  requireThat(request?.schemaVersion === 'fams.native.maintenance.frontend-request.v1' &&
    Object.keys(request).filter(key => key !== 'releaseBindingFile').sort().join(',') ===
      'authorization,candidates,operation,planSha,releaseBindingSha,run,schemaVersion,scope,target' &&
    (Object.hasOwn(request, 'releaseBindingFile') ?
      typeof request.releaseBindingFile === 'string' && item?.releaseBindingFile === request.releaseBindingFile :
      item?.releaseBindingFile === undefined) &&
    request.target === expectedTarget && typeof request.run === 'string' && runName.test(request.run) &&
    !reserved.test(request.run) && typeof request.planSha === 'string' && sha.test(request.planSha) &&
    typeof request.releaseBindingSha === 'string' && sha.test(request.releaseBindingSha) &&
    ['install', 'rollback'].includes(request.operation) &&
    Object.keys(request.candidates ?? {}).join(',') === 'frontend' &&
    /^fams-mainline-integration-[0-9]+$/.test(candidate?.jobId ?? '') && sha.test(candidate.manifestSha ?? '') &&
    authorizationIdentity(item) && item.continuingAuthorizationSha === frontendAuthorizationSha &&
    item.operation === request.operation && item.planSha === request.planSha && item.releaseBindingSha === request.releaseBindingSha &&
    request.scope?.code === request.operation && request.scope.processActions === 'none' &&
    request.scope.codeRecovery === true && request.scope.servedReads === 'frontend_static_only' &&
    Object.keys(request.scope).sort().join(',') === 'code,codeRecovery,processActions,servedReads',
  'PREPARED_NOT_AUTHORIZED', 'Exact 669 frontend-only operation, release, plan and no-process scope required');
  return request;
}

function assertCandidates(request, expected) {
  requireThat(sides.every(side => request.candidates?.[side]?.jobId === expected[side].jobId &&
    request.candidates[side].manifestSha === (expected[side].manifestSha ?? expected[side].sha)),
  'PREPARED_NOT_AUTHORIZED', 'Requested candidates differ from the exact release binding');
}

function assertReleasePlan(request, plan) {
  requireThat(request.releaseBindingSha === plan.releaseBinding?.sha256, 'PREPARED_NOT_AUTHORIZED',
    'Maintenance request and code plan must bind the same release SHA');
  if (plan.releaseBinding) assertCandidates(request, JSON.parse(plan.releaseBinding.document).candidates);
}

const cleanEnv = () => ({
  HOME: '/home/administrator', PATH: '/usr/bin:/bin', LANG: 'C.UTF-8',
  FAMS_C4_FORWARD_DAILY_CYCLE_ENABLED: 'false',
  DLV3_GATE9B_SHADOW_SCHEDULER_ENABLED: 'false',
  FAMS_MCP_HTTP_ENABLED: 'false',
});
const backendDirectory = target + '/backend';
const sessionEndpoint = '/api/v1/research-history/session';
const apiOrigin = 'http://localhost:4000';
const webOrigin = 'http://127.0.0.1:3000';

async function response(url, { limit = 512 * 1024, ms = 3000, ...options } = {}) {
  const timer = AbortSignal.timeout(ms);
  const signal = options.signal ? AbortSignal.any([timer, options.signal]) : timer;
  const reply = await fetch(url, { ...options, redirect: 'error', signal });
  const chunks = [];
  let size = 0;
  if (reply.body) {
    const reader = reply.body.getReader();
    try {
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.length;
        requireThat(size <= limit, 'RESPONSE_LIMIT', 'FAMS response exceeded bound');
        chunks.push(Buffer.from(value));
      }
    } finally {
      await reader.cancel().catch(() => {});
      reader.releaseLock();
    }
  }
  return { status: reply.status, ok: reply.ok, headers: reply.headers, bytes: Buffer.concat(chunks, size) };
}

function acl(folder, create, allowedParent = recovery, inheritedCode = false) {
  // Restrict this script to the fixed recovery tree. Use SIDs so localized
  // Windows account/group names never change the ACL interpretation.
  assert(folder === allowedParent || path.dirname(folder) === allowedParent);
  assert(/^[-A-Za-z0-9_/.]+$/.test(folder));
  if (inheritedCode) assert(!create && allowedParent === recovery &&
    (inheritedCode === true ? folder === path.join(recovery, ownedRun) :
      runName.test(inheritedCode) && !reserved.test(inheritedCode) && folder === path.join(recovery, inheritedCode)));
  const winPath = 'C:' + folder.slice('/mnt/c'.length).replaceAll('/', '\\');
  const script = `
    $ErrorActionPreference='Stop'
    $p='${winPath}'
    $self=[Security.Principal.WindowsIdentity]::GetCurrent().User
    $system=[Security.Principal.SecurityIdentifier]::new('S-1-5-18')
    ${create ? `
      if (Test-Path -LiteralPath $p) { throw 'EXISTS' }
      $d=[Security.AccessControl.DirectorySecurity]::new()
      $d.SetOwner($self)
      $d.SetAccessRuleProtection($true,$false)
      foreach ($who in @($self,$system)) {
        $rule=[Security.AccessControl.FileSystemAccessRule]::new($who,'FullControl','ContainerInherit,ObjectInherit','None','Allow')
        $d.AddAccessRule($rule)
      }
      [IO.Directory]::CreateDirectory($p,$d) | Out-Null
    ` : ''}
    $item=Get-Item -LiteralPath $p -Force
    if (!$item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'PATH' }
    $a=Get-Acl -LiteralPath $p
    $rules=@($a.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
    $inherited=!$a.AreAccessRulesProtected
    if ($inherited) {
      if (${inheritedCode ? '$false' : '$true'}) { throw 'ACL_INHERITANCE' }
      $parent=Get-Item -LiteralPath (Split-Path -Parent $p) -Force
      if (!$parent.PSIsContainer -or ($parent.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw 'PARENT_PATH' }
      $pa=Get-Acl -LiteralPath $parent.FullName
      $pr=@($pa.GetAccessRules($true,$true,[Security.Principal.SecurityIdentifier]))
      if (!$pa.AreAccessRulesProtected -or $pa.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $self.Value -or $pr.Count -ne 2) { throw 'PARENT_ACL' }
      foreach ($who in @($self,$system)) {
        $pm=@($pr | Where-Object { $_.IdentityReference.Value -eq $who.Value -and !$_.IsInherited -and $_.FileSystemRights -eq 'FullControl' -and $_.InheritanceFlags -eq 'ContainerInherit,ObjectInherit' -and $_.PropagationFlags -eq 'None' -and $_.AccessControlType -eq 'Allow' })
        if ($pm.Count -ne 1) { throw 'PARENT_ACL_RULE' }
      }
    }
    if ($a.GetOwner([Security.Principal.SecurityIdentifier]).Value -ne $self.Value -or $rules.Count -ne 2) { throw 'ACL' }
    foreach ($who in @($self,$system)) {
      $matches=@($rules | Where-Object { $_.IdentityReference.Value -eq $who.Value -and $_.IsInherited -eq $inherited -and $_.FileSystemRights -eq 'FullControl' -and $_.InheritanceFlags -eq 'ContainerInherit,ObjectInherit' -and $_.PropagationFlags -eq 'None' -and $_.AccessControlType -eq 'Allow' })
      if ($matches.Count -ne 1) { throw 'ACL_RULE' }
    }
  `;
  return exec('/mnt/c/Windows/System32/WindowsPowerShell/v1.0/powershell.exe',
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
    { timeout: 8000, maxBuffer: 8192 }).catch(() => {
    throw problem('PRIVATE_RECOVERY_PENDING', 'Windows private recovery ACL could not be established: ' + folder);
  });
}

function acquireLease(parent, identity, nonce) {
  const folder = path.join(parent, '.maintenance-lease');
  try { fs.mkdirSync(folder, { mode: 0o700 }); }
  catch (error) {
    if (error.code === 'EEXIST') throw problem('WAIT_QUIESCENCE', 'Existing maintenance lease preserved');
    throw error;
  }
  const entry = physical(folder, true);
  const owner = path.join(folder, 'owner.json');
  const record = { ...identity, nonce };
  try { durable(owner, record); }
  catch (error) {
    try {
      const current = physical(folder, true);
      assert(current.dev === entry.dev && current.ino === entry.ino);
      const contents = fs.readdirSync(folder);
      if (contents.length) {
        assert.deepEqual(contents, ['owner.json']);
        physical(owner);
        fs.unlinkSync(owner);
      }
      fs.rmdirSync(folder);
      syncDirectory(parent);
    } catch (cleanup) {
      error.secondary = [issue(cleanup)];
    }
    throw error;
  }
  const verify = () => {
    const current = physical(folder, true);
    requireThat(current.dev === entry.dev && current.ino === entry.ino &&
      read(owner).equals(encode(record)), 'WAIT_QUIESCENCE', 'Maintenance lease identity changed');
  };
  return {
    verify,
    release() {
      verify();
      assert.deepEqual(fs.readdirSync(folder), ['owner.json']);
      fs.unlinkSync(owner);
      fs.rmdirSync(folder);
      syncDirectory(parent);
    },
  };
}

function closeServiceLog(fd, side, secondary, close = fs.closeSync) {
  try { close(fd); }
  catch (error) { secondary.push({ action: 'service_log_close:' + side, ...issue(error) }); }
}

function controllerServices(life, root, observation, fence, { authorized, oldSha, legacyPorts = [4001, 4011] }) {
  const { port } = life;
  const sourceFile = path.join(root, controllerPath);
  const pidFile = path.join(life.runtime, 'fams-controller.pid');
  const pinOld = () => until(sourceFile, oldSha);
  let controller = null;
  let kind = 'absent';
  let records;
  function checkPorts() {
    for (const other of legacyPorts) requireThat(other === port || !portRows(other).length,
      'WAIT_QUIESCENCE', 'Unknown historical controller listener');
  }
  const checkController = () => {
    checkPorts();
    assert.deepEqual(life.observe('controller'), controller, 'CONTROLLER_IDENTITY_DRIFT');
    if (kind === 'legacy') pinOld();
    if (records) assert.deepEqual(life.records('controller'), records, 'CONTROLLER_PID_RECORD_DRIFT');
  };

  async function legacyStatus(expected) {
    pinOld();
    let value;
    try {
      const observed = await response('http://127.0.0.1:' + port + '/status', { limit: 16_384, ms: 5500 });
      if (observed.status === 200) value = JSON.parse(observed.bytes);
    } catch { /* No verified old status observation. */ }
    requireThat(value?.schemaVersion === 'fams.service-controller.status.v1' &&
      value.controller?.status === 'ready' && value.controller.port === port &&
      value.controller.pid === expected.info.pid &&
      JSON.stringify(value.allowedTargets) === JSON.stringify(['frontend', 'backend', 'all']) &&
      JSON.stringify(value.allowedActions) === JSON.stringify(['stop', 'restart']) &&
      sides.every(side => typeof value[side]?.running === 'boolean' &&
        typeof value[side]?.owned === 'boolean' && typeof value[side]?.healthy === 'boolean'),
    'WAIT_QUIESCENCE', 'Pinned legacy controller status or identity not verified');
    // Status does not expose the legacy in-flight command map.
    return { schemaVersion: value.schemaVersion, pid: value.controller.pid, port, legacyCommandsObservable: false };
  }
  async function verifyController() {
    if (kind === 'legacy') {
      checkController();
      const status = await legacyStatus(controller);
      checkController();
      return status;
    }
    assert.deepEqual(await life.controller(), controller, 'CONTROLLER_PROTOCOL_DRIFT');
  }
  return {
    checkController, verifyController, controllerKind: () => kind,
    async bindController() {
      checkPorts();
      const observed = life.observe('controller');
      if (observed && authorized && digest(read(sourceFile)) === oldSha) {
        controller = observed;
        records = life.records('controller');
        kind = 'legacy';
        await verifyController();
      } else {
        controller = await life.controller();
        kind = controller ? 'cooperative' : 'absent';
      }
      return controller;
    },
    pidRecords: () => Object.fromEntries(['controller', ...sides].map(side => [side, life.records(side)])),
    async stopLegacyController(expected, beforeSignal) {
      requireThat(authorized && kind === 'legacy', 'PREPARED_NOT_AUTHORIZED', 'Legacy controller stop outside scoped custody');
      assert.deepEqual(controller, expected);
      try { await verifyController(); }
      catch (error) { error.signalStarted = false; throw error; }
      // life.stop holds the controller PID preimage and checks its own stopping
      // record immediately before TERM. The callback observes the other services.
      await life.stop('controller', expected, fence, 20_000, async () => {
        pinOld();
        checkPorts();
        await beforeSignal();
        pinOld();
        checkPorts();
        const seen = life.records('controller');
        assert.deepEqual([seen.pid, seen.identity], [records.pid, records.identity], 'LEGACY_CONTROLLER_PID_RECORD_DRIFT');
      });
      const after = life.records('controller');
      assert.deepEqual([after.pid, after.identity], [records.pid, records.identity], 'LEGACY_CONTROLLER_PID_RECORD_DRIFT');
      requireThat(after.stopping, 'SERVICE_STOP_PENDING', 'Legacy controller stop record was not verified');
      controller = null;
      kind = 'absent';
      records = after;
      checkController();
      return records;
    },
    async restoreLegacyController(registered, effect) {
      requireThat(authorized && kind === 'absent', 'ROLLBACK_PENDING', 'Legacy controller restore outside scoped custody');
      const legacyFence = () => { fence(); checkPorts(); pinOld(); };
      checkController();
      legacyFence();
      // The frozen legacy script writes its own PID from the listen callback.
      // Keep its original argv and bytes while leaving that one write to the
      // shared lifecycle CAS. The preload restores the original function and
      // removes itself from the environment before the old menu can spawn.
      const preload = `import fs from 'node:fs';
        import { createHash } from 'node:crypto';
        import { syncBuiltinESMExports } from 'node:module';
        delete process.env.NODE_OPTIONS;
        const source = ${JSON.stringify(sourceFile)};
        if (createHash('sha256').update(fs.readFileSync(source)).digest('hex') !== ${JSON.stringify(oldSha)})
          throw Error('LEGACY_CONTROLLER_SOURCE_DRIFT');
        const write = fs.writeFileSync;
        fs.writeFileSync = function(file, data, options) {
          if (file === ${JSON.stringify(pidFile)} && data === process.pid + '\\n' && options?.mode === 0o600) {
            fs.writeFileSync = write;
            syncBuiltinESMExports();
            return;
          }
          return write.apply(this, arguments);
        };
        syncBuiltinESMExports();`;
      controller = await life.launch('controller', {
        fence: legacyFence, registered, effect, timeout: 15_000,
        env: { ...cleanEnv(), FAMS_CONTROLLER_PORT: String(port),
          NODE_OPTIONS: '--import=data:text/javascript;base64,' + Buffer.from(preload).toString('base64') },
        log: path.join(observation, 'legacy-controller-' + randomUUID() + '.log'),
        checkReady: legacyStatus,
      });
      kind = 'legacy';
      records = life.records('controller');
      await verifyController();
      return controller;
    },
    async startController(registered, effect) {
      checkController();
      requireThat(!controller, 'WAIT_QUIESCENCE', 'A controller is already present');
      controller = await life.launch('controller', { fence, registered, effect, timeout: 15_000,
        log: path.join(observation, 'controller-' + randomUUID() + '.log') });
      kind = 'cooperative';
      records = life.records('controller');
      return controller;
    },
    async stopController() {
      requireThat(kind === 'cooperative', 'WAIT_QUIESCENCE', 'Candidate controller cooperation is unverified');
      await verifyController();
      await life.stop('controller', controller, fence);
      controller = null;
      kind = 'absent';
      records = life.records('controller');
      checkController();
    },
  };
}

function productionServices(request, observation, plan, fence) {
  const port = controllerPort(request.controllerPort);
  const life = normalRuntime(target, { port, env: cleanEnv() });
  const controller = controllerServices(life, target, observation, fence, {
    authorized: Boolean(request.legacyControllerHandoff), oldSha: legacyControllerSha,
  });
  const observe = side => {
    controller.checkController();
    return life.observe(side);
  };
  const absent = (side, previous) => {
    requireThat(observe(side) === null, 'WAIT_QUIESCENCE', 'Service or listener still present: ' + side);
    if (previous) requireThat(!groupMembers(previous.info.pgid).length, 'WAIT_QUIESCENCE', 'Service group still present: ' + side);
  };
  async function frontendReady(indexSha) {
    const ready = await response(webOrigin + '/', { cache: 'no-store' });
    requireThat(ready.ok && digest(ready.bytes) === indexSha, 'WAIT_QUIESCENCE',
      'Frontend readiness index differs from the expected code identity');
  }
  const launch = (side, registered, phase, effect) => {
    const index = plan.rows.find(row => row.path === indexPath);
    return life.launch(side, {
      registered, effect, fence, timeout: 180_000,
      log: path.join(observation, side + '-' + randomUUID() + '.log'),
      checkReady: ready => side === 'backend' ? life.checkReady(side, ready, request.databaseFile) :
        frontendReady((phase === 'restore-original' ? index.previous : index.next).sha256),
    });
  };
  return {
    ...controller,
    boot: life.boot, checkBoot: life.checkBoot, observe, observeBusiness: life.observe, absent, launch, frontendReady,
    health: () => life.checkReady('backend', null, request.databaseFile),
    stop: async (side, expected) => {
      await life.stop(side, expected, fence, 20_000, async () => {
        if (side !== 'backend') return;
        const current = await life.checkReady(side, expected, request.databaseFile);
        requireThat(!current.busy, 'WAIT_QUIESCENCE', 'FAMS Operations or schedulers are active before SIGTERM');
      });
      absent(side, expected);
    },
  };
}

async function hashBackup(filename) {
  const entry = physical(filename);
  requireThat(entry.size > 0, 'BACKUP_FAILED', 'Empty backup');
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const before = fs.fstatSync(fd, { bigint: true });
    const digest = createHash('sha256');
    let bytes = 0n;
    for await (const chunk of fs.createReadStream(filename, { fd, autoClose: false })) {
      digest.update(chunk);
      bytes += BigInt(chunk.length);
    }
    const after = fs.fstatSync(fd, { bigint: true });
    requireThat(before.isFile() && bytes === before.size && before.mtimeNs === after.mtimeNs &&
      before.ctimeNs === after.ctimeNs, 'BACKUP_FAILED', 'Backup changed during readback');
    return { bytes, sha256: digest.digest('hex') };
  } finally { fs.closeSync(fd); }
}

export async function verifyBackup(directory, result, databaseFile) {
  const manifest = result?.manifest;
  requireThat(result?.status === 'completed' && manifest?.schemaVersion === 'fams.sqlite-verified-backup.v1' &&
    manifest.databasePath === databaseFile && manifest.reason === 'manual_cli' && iso(manifest.createdAt) &&
    manifest.integrityCheck === 'ok' && manifest.foreignKeyViolationCount === 0 &&
    manifest.method === 'sqlite_online_backup_cli' && count(manifest.sourceSizeBytes) && manifest.sourceSizeBytes > 0 &&
    count(manifest.backupSizeBytes) && manifest.backupSizeBytes > 0 && sha.test(manifest.sha256) &&
    Array.isArray(result.removed) && result.removed.length === 0 &&
    typeof manifest.backupPath === 'string' && path.dirname(manifest.backupPath) === directory &&
    /^[\w.-]+\.db$/.test(path.basename(manifest.backupPath)) &&
    result.manifestPath === manifest.backupPath + '.manifest.json', 'BACKUP_FAILED', 'FAMS backup manifest or target mismatch');
  physical(directory, true);
  assert.deepEqual(fs.readdirSync(directory).sort(), [manifest.backupPath, result.manifestPath].map(p => path.basename(p)).sort());
  assert.deepEqual(JSON.parse(read(result.manifestPath)), manifest, 'BACKUP_MANIFEST_READBACK');
  const actual = await hashBackup(manifest.backupPath);
  requireThat(actual.bytes === BigInt(manifest.backupSizeBytes) && actual.sha256 === manifest.sha256,
    'BACKUP_FAILED', 'FAMS backup size or hash readback failed');
  return { destination: directory, manifestPath: result.manifestPath, sha256: actual.sha256 };
}

async function makeBackup(directory, request) {
  await acl(directory, true);
  const bootstrap = `
    import 'dotenv/config';
    import { resolveDatabaseUrl } from './src/db/databaseUrl.ts';
    const db = resolveDatabaseUrl();
    if (db.kind !== 'sqlite' || db.sqlitePath !== process.env.FAMS_NATIVE_APPROVED_DB) process.exit(23);
    await import('./scripts/run-sqlite-backup.ts');
  `;
  let result;
  try {
    const { stdout } = await exec(node, ['--import', 'tsx', '--input-type=module', '-e', bootstrap], {
      cwd: backendDirectory, env: { ...cleanEnv(), FAMS_SQLITE_BACKUP_DIR: directory,
        FAMS_NATIVE_APPROVED_DB: request.databaseFile, TSX_DISABLE_CACHE: '1' }, maxBuffer: 128 * 1024,
    });
    result = JSON.parse(stdout);
  } catch {
    throw problem('BACKUP_FAILED', 'Named FAMS backup failed, canonical configuration disagreed, or manifest was unreadable');
  }
  return verifyBackup(directory, result, request.databaseFile);
}

function expectedCode(plan, before, retained = []) {
  return plan.rows.every(row => {
    const filename = path.join(plan.target, row.path);
    const entry = stat(filename);
    const pin = before && !retained.includes(row.path) ? row.previous : row.next;
    if (!pin) return !entry;
    return entry?.size === pin.bytes && (!before || !row.previous || (entry.mode & 0o777) === row.mode) &&
      digest(read(filename, 32 * 1024 * 1024)) === pin.sha256;
  });
}

// The profile owns every code write. This layer owns the process and backup
// effects even when the profile fails before it can open its own journal.
async function maintain(request, plan, platform, result) {
  const { profile, services } = platform;
  const current = { backend: null, frontend: null };
  const state = result.services;
  let original;
  let lease;
  let stoppedFence = false;
  let startBackendAttempted = false;
  let backendStartedAt;
  let profileEntered = false;
  let profileReturned = false;
  let controller = null;
  let stopControllerForRollback = false;
  let legacyStop = 'not_attempted';
  const changesController = plan.rows?.some(row => row.side === 'lifecycle' &&
    row.path !== 'scripts/start-fams.sh' && row.previous?.sha256 !== row.next.sha256) ?? false;
  state.controller = { original: null, status: 'NO_MAINTENANCE_EFFECTS' };
  const ensureProfile = () => platform.verifyTools();
  const checkLease = () => { lease.verify(); services.checkBoot(); };
  const same = side => assert.deepEqual(services.observe(side), current[side], 'SERVICE_CAS_CONFLICT:' + side);
  const snapshot = () => Object.fromEntries(sides.map(side => [side, Boolean(current[side])]));
  const journal = (action, fields = {}) => platform.journal(action, fields);
  const attach = (action, error) => result.secondary.push({ action, ...issue(error) });
  const journalFailure = (action, value) => {
    try { journal(action, value); } catch (error) { attach(action + ':journal', error); }
  };

  async function health({ restart = false, readyOnly = false, handoff = false } = {}) {
    const verify = handoff ? () => assert.deepEqual(services.observeBusiness('backend'), current.backend,
      'BACKEND_DRIFT_DURING_CONTROLLER_HANDOFF') : () => same('backend');
    verify();
    requireThat(current.backend, 'WAIT_QUIESCENCE',
      'Backend /health offline. Independent authorization is required to bootstrap the unchanged backend.');
    const value = await services.health();
    verify();
    if (!restart && backendStartedAt) {
      requireThat(Math.abs(Date.parse(backendStartedAt) - Date.parse(value.startedAt)) <= 2000,
        'WAIT_QUIESCENCE', 'Health process start observation drifted');
    }
    if (!readyOnly && value.busy) throw Object.assign(
      problem('WAIT_QUIESCENCE', 'FAMS Operations or schedulers are active'), { activeTasks: true });
    backendStartedAt = value.startedAt;
    return value;
  }

  async function quiesce(phase) {
    checkLease();
    for (const side of sides) same(side);
    await services.verifyController?.();
    if (current.backend) return health();
    requireThat(phase === 'rollback' && stoppedFence && !startBackendAttempted, 'WAIT_QUIESCENCE',
      'Backend offline or a candidate launch exited before quiescence could be established');
    return null;
  }

  async function handoffLegacy() {
    const originalController = controller;
    await quiesce('legacy-handoff');
    state.beforeHandoff = { controller: originalController, kind: 'legacy', business: { ...current },
      boot: services.boot, pidRecords: services.pidRecords(), legacyCommandsObservable: false };
    journal('legacy_controller_handoff_intent', state.beforeHandoff);
    legacyStop = 'unconfirmed';
    state.controller.status = 'LEGACY_STOP_PENDING';
    try {
      const records = await services.stopLegacyController(originalController, async () => {
        checkLease();
        ensureProfile();
        await health({ handoff: true });
        const observed = services.pidRecords();
        for (const side of sides) {
          assert.deepEqual(observed[side], state.beforeHandoff.pidRecords[side], 'PID_RECORD_DRIFT_DURING_CONTROLLER_HANDOFF:' + side);
          assert.deepEqual(services.observeBusiness(side), current[side], 'SERVICE_DRIFT_DURING_CONTROLLER_HANDOFF:' + side);
        }
        checkLease();
        ensureProfile();
      });
      controller = null;
      state.afterHandoff = { controller: null, pidRecords: services.pidRecords(), business: {}, verified: false };
      assert.deepEqual(state.afterHandoff.pidRecords.controller, records, 'LEGACY_CONTROLLER_PID_RECORD_DRIFT');
      for (const side of sides) {
        const actual = services.observe(side);
        state.afterHandoff.business[side] = actual;
        assert.deepEqual(actual, current[side], 'LATE_SERVICE_EFFECT_AFTER_CONTROLLER_HANDOFF:' + side);
        assert.deepEqual(state.afterHandoff.pidRecords[side], state.beforeHandoff.pidRecords[side],
          'LATE_PID_RECORD_EFFECT_AFTER_CONTROLLER_HANDOFF:' + side);
      }
      state.afterHandoff.verified = true;
      legacyStop = 'verified';
      state.controller.status = 'LEGACY_STOPPED';
      journal('legacy_controller_handoff_verified', state.afterHandoff);
    } catch (error) {
      if (error.signalStarted === false) {
        legacyStop = 'not_attempted';
        state.controller.status = 'LEGACY_TERM_NOT_SENT';
      }
      journalFailure('legacy_controller_handoff_failed', { identity: originalController, error: issue(error) });
      throw error;
    }
  }

  async function stop(side, phase) {
    const expected = current[side];
    journal('term_intent', { side, phase, identity: expected });
    const operation = { side, phase, action: 'SIGTERM', pid: expected.info.pid, outcome: 'pending' };
    state.effects.push(operation);
    checkLease();
    if (current.backend) await health();
    else requireThat(stoppedFence && !startBackendAttempted, 'WAIT_QUIESCENCE', 'No backend task observation before SIGTERM');
    checkLease();
    same(side);
    // A closure failure after the signal must never erase a verified exit.
    operation.outcome = 'signal_attempted';
    try {
      await services.stop(side, expected);
      current[side] = null;
      operation.outcome = 'stopped';
      if (side === 'backend') {
        stoppedFence = true;
        startBackendAttempted = false;
        backendStartedAt = null;
      }
    } catch (error) {
      operation.outcome = error.signalStarted === false ? 'signal_not_sent' : 'stop_unconfirmed';
      throw error;
    }
    journal('service_stopped', { ...operation, identity: expected });
  }

  async function launch(side, phase) {
    checkLease();
    ensureProfile();
    services.absent(side);
    journal('launch_intent', { side, phase });
    const operation = { side, phase, action: 'launch', outcome: 'attempted' };
    state.effects.push(operation);
    if (side === 'backend') startBackendAttempted = true;
    try {
      current[side] = await services.launch(side, identity => {
        operation.pid = identity.pid;
        operation.identity = identity;
        operation.outcome = 'spawn_observed';
        journal('launch_registered', { side, phase, identity });
      }, phase, value => Object.assign(operation, value));
      operation.outcome = 'ready_listener';
      operation.identity = current[side];
      if (side === 'backend') await health({ restart: true, readyOnly: true });
      same(side);
      operation.outcome = 'ready';
      journal('service_ready', operation);
    } catch (error) {
      if (side === 'backend' && stoppedFence && ['stopped', 'exited'].includes(operation.cleanup)) {
        startBackendAttempted = false;
      }
      for (const detail of error.secondary ?? []) result.secondary.push(detail);
      journalFailure('launch_failure', { operation, error: issue(error) });
      throw error;
    }
  }

  const stopped = () => {
    checkLease();
    requireThat(stoppedFence && sides.every(side => !current[side]), 'WAIT_QUIESCENCE', 'Observed stop fence required');
    for (const side of sides) services.absent(side, original[side]);
  };

  const receipt = context => {
    requireThat(context.planSha === request.planSha && context.target === plan.target &&
      context.synthetic === platform.synthetic && context.releaseBindingSha === request.releaseBindingSha &&
      context.recoveryRoot === platform.recoveryRoot &&
      context.backupDirectory === platform.backupDirectory, 'PREPARED_NOT_AUTHORIZED', 'Profile context differs from bound request');
    return { target: context.target, planSha: context.planSha, synthetic: context.synthetic, receiptId: platform.nonce,
      ...(context.releaseBindingSha && { releaseBindingSha: context.releaseBindingSha }) };
  };
  const hooks = {
    bindApproval(context, operation) {
      checkLease();
      ensureProfile();
      requireThat(operation === request.operation, 'PREPARED_NOT_AUTHORIZED', 'Profile requested an unapproved operation');
      return { ...receipt(context), operation, codeRollback: true };
    },
    async checkQuiescence(context, phase) {
      const bound = receipt(context);
      const healthState = await quiesce(phase);
      if (phase === 'after-backup') requireThat(result.backup?.verified === true, 'BACKUP_FAILED',
        'Verified backup readback required after backup');
      return { ...bound, activeTasks: 0, quiescent: true, stopRequired: sides.some(side => current[side]) || (phase === 'rollback' && stopControllerForRollback),
        missingScheduledBackup: healthState?.missingBackup ?? null };
    },
    async createConsistentBackup(context) {
      const bound = receipt(context);
      checkLease();
      ensureProfile();
      result.backup = { destination: context.backupDirectory, verified: false };
      journal('backup_intent', result.backup);
      const backup = await platform.backup(context.backupDirectory);
      result.backup = { ...backup, verified: true };
      journal('backup_verified', result.backup);
      return { ...bound, consistent: true, recoverable: true, useCase: 'SqliteBackupService',
        exclusiveDestination: true, destination: backup.destination };
    },
    verifyMaintenanceWriter(context) {
      const bound = receipt(context);
      checkLease();
      for (const side of sides) same(side);
      return { ...bound, exclusive: true, identityVerified: true, privateRecoveryVerified: true };
    },
    async stopGracefully(context, phase, signal) {
      const bound = receipt(context);
      assert.equal(signal, 'SIGTERM');
      for (const side of ['frontend', 'backend']) if (current[side]) await stop(side, phase);
      if (phase === 'rollback' && stopControllerForRollback) {
        checkLease();
        state.controller.status = 'STOP_PENDING';
        journal('controller_term_intent', { identity: controller });
        await services.stopController();
        controller = null;
        stopControllerForRollback = false;
        state.controller.status = 'STOPPED';
        journal('controller_stopped');
      }
      stopped();
      return { ...bound, stopped: true, forceUsed: false, identityVerified: true };
    },
    assertCommitFence(context) {
      const bound = receipt(context);
      stopped();
      ensureProfile();
      return { ...bound, exclusive: true, identityVerified: true, activeTasks: 0, quiescent: true, stopped: true };
    },
    async startControlled(context) {
      const bound = receipt(context);
      result.code = 'INSTALLED_PROFILE_READBACK';
      if (changesController) {
        checkLease();
        requireThat(!controller && typeof services.startController === 'function',
          'WAIT_QUIESCENCE', 'Candidate controller requires a verified vacant listener');
        state.controller.status = 'START_PENDING';
        journal('controller_launch_intent');
        try {
          controller = await services.startController(identity => {
            state.controller.pid = identity.pid;
            journal('controller_launch_registered', { identity });
          }, value => Object.assign(state.controller, value));
        } catch (error) {
          for (const detail of error.secondary ?? []) result.secondary.push(detail);
          throw error;
        }
        stopControllerForRollback = true;
        assert(controller);
        state.controller.status = 'READY';
        journal('controller_ready', { identity: controller });
      }
      for (const side of sides) await launch(side, 'candidate');
      await services.frontendReady(platform.index.next.sha256);
      same('frontend');
      state.status = 'CANDIDATE_READY';
      return { ...bound, started: true, identityVerified: true };
    },
    async verifyServed(context) {
      const bound = receipt(context);
      const assertOwners = () => {
        checkLease();
        for (const side of sides) same(side);
      };
      assertOwners();
      const served = await platform.served(assertOwners);
      result.served = served;
      if (served.realAccount) result.realAccountGaps = served.realAccount.gaps;
      if (served.status === 'pending') return { ...bound, status: 'pending' };
      return { ...bound, ...served };
    },
  };

  async function recover(saved) {
    state.status = 'RESTORE_PENDING';
    for (const side of sides) {
      checkLease();
      const shouldRun = Boolean(saved[side]);
      const actual = services.observe(side);
      if (actual) {
        const bootstrap = side === 'backend' && state.effects.find(row => row.phase === 'offline-original-bootstrap' &&
          row.outcome === 'ready' && row.handoff !== 'pending');
        if (!shouldRun && bootstrap && current[side] && bootstrap.pid === actual.info.pid) {
          same(side);
          await stop(side, 'restore-original-absence');
          continue;
        }
        requireThat(shouldRun && current[side], 'ROLLBACK_PENDING', 'Unowned or unwanted service remains: ' + side);
        same(side);
        if (side === 'backend') await health({ readyOnly: true });
      } else if (shouldRun) {
        const term = state.effects.some(row => row.side === side && row.action === 'SIGTERM' && row.outcome === 'stopped');
        requireThat(term && current[side] === null, 'ROLLBACK_PENDING', 'This run did not verify stopping the original ' + side);
        await launch(side, 'restore-original');
      } else {
        services.absent(side);
      }
    }
    if (saved.frontend) {
      await services.frontendReady(platform.index.previous.sha256);
      same('frontend');
    }
    if (saved.controller === 'legacy') {
      const prior = platform.previousOriginal;
      requireThat(request.legacyControllerHandoff && !controller &&
        (legacyStop === 'verified' || (request.operation === 'rollback' && prior?.beforeHandoff?.kind === 'legacy' &&
          prior?.afterHandoff?.verified === true)), 'ROLLBACK_PENDING', 'Original controller stop custody is unverified');
      checkLease();
      ensureProfile();
      if (current.backend) await health();
      else requireThat(stoppedFence, 'WAIT_QUIESCENCE', 'Backend absence before old controller restoration is unverified');
      const effect = value => Object.assign(state.controller, value);
      state.controller.status = 'LEGACY_RESTORE_PENDING';
      journal('legacy_controller_restore_intent');
      try {
        controller = await services.restoreLegacyController(identity => {
          state.controller.restorePid = identity.pid;
          journal('legacy_controller_restore_registered', { identity });
        }, effect);
      } catch (error) {
        for (const detail of error.secondary ?? []) result.secondary.push(detail);
        throw error;
      }
      state.controller.status = 'LEGACY_RESTORED';
      journal('legacy_controller_restored', { identity: controller });
      for (const side of sides) same(side);
    } else if (changesController && !controller) state.controller.status = 'ORIGINAL_ABSENCE_VERIFIED';
    state.status = 'ORIGINAL_STATE_VERIFIED';
  }

  const serviceAffected = () => legacyStop !== 'not_attempted' || state.effects.some(effect =>
    effect.action === 'launch' || ['stopped', 'stop_unconfirmed'].includes(effect.outcome));

  try {
    ensureProfile();
    lease = platform.acquireLease();
    checkLease();
    if (request.legacyControllerHandoff) requireThat(changesController &&
      plan.rows.some(row => row.path === controllerPath && row.previous?.sha256 === legacyControllerSha),
    'PREPARED_NOT_AUTHORIZED', 'The combined plan must bind the exact old controller source preimage');
    controller = await services.bindController?.() ?? null;
    const controllerKind = services.controllerKind?.() ?? (controller ? 'cooperative' : 'absent');
    state.controller.original = controller?.info.pid ?? null;
    if (changesController && request.operation === 'install') {
      requireThat(!controller || (controllerKind === 'legacy' && request.legacyControllerHandoff),
        'WAIT_QUIESCENCE', 'Controller code change requires vacancy or explicit pinned legacy handoff');
    }
    if (request.operation === 'rollback' && platform.previousOriginal.failureRecoveryTarget?.controller === 'legacy') {
      requireThat(request.legacyControllerHandoff && controllerKind !== 'legacy' &&
        platform.previousOriginal.beforeHandoff?.kind === 'legacy' && platform.previousOriginal.afterHandoff?.verified === true,
      'PREPARED_NOT_AUTHORIZED', 'Explicit rollback must include the verified legacy controller restoration');
    }
    stopControllerForRollback = changesController && request.operation === 'rollback' && Boolean(controller);
    for (const side of sides) current[side] = services.observe(side);
    original = { ...current };
    state.original = snapshot();
    state.beforeBootstrap = { identities: original, running: snapshot() };
    state.afterBootstrap = null;
    state.failureRecoveryTarget = request.operation === 'rollback'
      ? platform.previousOriginal.failureRecoveryTarget ?? platform.previousOriginal.running :
        { ...snapshot(), ...(request.legacyControllerHandoff && { controller: controllerKind }) };
    state.beforeHandoff = null;
    state.afterHandoff = null;
    state.boot = services.boot;
    if (!current.backend && request.offlineBootstrap) {
      await platform.preflight();
      await platform.verifyBootstrap();
      result.bootstrap = { status: 'START_PENDING', operation: request.operation, originalCode: true, famsStartupWritesPossible: true };
      journal('bootstrap_intent', result.bootstrap);
      await launch('backend', 'offline-original-bootstrap');
      result.bootstrap.status = 'HEALTH_READY';
      state.afterBootstrap = { identities: { ...current }, running: snapshot() };
      journal('bootstrap_health_ready', result.bootstrap);
    }
    if (controllerKind === 'legacy' && request.operation === 'install') {
      if (!result.bootstrap) await platform.preflight();
      await handoffLegacy();
    }
    await quiesce('preflight');
    const originalRecord = { planSha: request.planSha, schemaVersion: 'fams.maintenance.original-services.v3',
      beforeBootstrap: state.beforeBootstrap, afterBootstrap: state.afterBootstrap ?? null,
      beforeHandoff: state.beforeHandoff, afterHandoff: state.afterHandoff,
      failureRecoveryTarget: state.failureRecoveryTarget, boot: services.boot,
      identities: original, running: state.beforeBootstrap.running };
    journal('original_services', originalRecord);
    if (!result.bootstrap && !state.beforeHandoff) await platform.preflight(originalRecord);
    profileEntered = true;
    result.profile = await profile[request.operation]({ planSha: request.planSha, run: request.run, hooks });
    profileReturned = true;
    const profileResult = result.profile;
    const codePending = profileResult.status === 'ROLLBACK_PENDING' || Boolean(profileResult.rollback?.pending?.length);
    if (['CODE_INSTALLED_SELF_CHECK_VERIFIED', 'CODE_INSTALLED_SELF_CHECK_PENDING'].includes(profileResult.status)) {
      result.code = 'INSTALLED';
      result.status = profileResult.status;
      return;
    }
    const rollback = profileResult.rollback ?? (request.operation === 'rollback' ? profileResult : null);
    if (codePending) {
      result.code = 'ROLLBACK_PENDING';
      result.status = 'ROLLBACK_PENDING';
      if (request.operation === 'install' && state.status === 'CANDIDATE_READY' &&
          rollback?.pending?.some(row => row.code === 'WAIT_QUIESCENCE')) {
        try {
          checkLease();
          await services.verifyController?.();
          for (const side of sides) same(side);
          if (platform.codeMatches(false) && (await health({ readyOnly: true })).busy) {
            result.code = 'INSTALLED_ROLLBACK_DEFERRED';
            state.status = 'CANDIDATE_READY_ROLLBACK_DEFERRED';
            journal('rollback_deferred_active_operations', { code: result.code, identities: current });
          }
        } catch (error) {
          result.code = 'ROLLBACK_PENDING';
          state.status = 'RESTORE_PENDING';
          attach('rollback_deferral_verification', error);
        }
      }
    } else if (platform.codeMatches(true, rollback?.retainedAssets ?? [])) {
      result.code = rollback ? 'CODE_ROLLBACK_COMPLETE' : 'ORIGINAL_CODE_VERIFIED';
      result.status = profileResult.status;
      if (request.operation === 'install' && result.status === 'WAIT_QUIESCENCE' &&
          result.bootstrap?.status === 'HEALTH_READY' &&
          state.effects.every(row => row.phase === 'offline-original-bootstrap' || row.outcome === 'signal_not_sent')) {
        if ((await health({ readyOnly: true })).busy) {
          state.status = 'BOOTSTRAP_RUNNING_WAIT';
          result.bootstrap.status = 'WAIT_ACTIVE_TASKS';
          journal('bootstrap_wait_active_tasks', { pid: current.backend.info.pid });
          return;
        }
      }
      const wanted = state.failureRecoveryTarget;
      if (serviceAffected() || request.operation === 'rollback') await recover(wanted);
    } else {
      result.status = 'ROLLBACK_PENDING';
      result.code = 'UNVERIFIED_CODE_PREIMAGE';
    }
  } catch (error) {
    result.primary = issue(error);
    result.status = result.primary.code;
    if (!profileEntered && result.bootstrap?.status === 'HEALTH_READY' && error.activeTasks) {
      state.status = 'BOOTSTRAP_RUNNING_WAIT';
      result.bootstrap.status = 'WAIT_ACTIVE_TASKS';
    }
    if (!profileReturned && (profileEntered || legacyStop === 'verified') && serviceAffected() && request.operation === 'install') {
      try {
        requireThat(platform.codeMatches(true, []), 'ROLLBACK_PENDING', 'Early failure left unverified code');
        result.code = 'ORIGINAL_CODE_VERIFIED';
        await recover(state.failureRecoveryTarget);
      } catch (recoveryError) { attach('early_failure_recovery', recoveryError); }
    }
    if ((profileEntered || legacyStop !== 'not_attempted') && serviceAffected() && state.status !== 'ORIGINAL_STATE_VERIFIED') {
      result.status = 'ROLLBACK_PENDING';
      if (result.code === 'CODE_ROLLBACK_COMPLETE' || result.code === 'ORIGINAL_CODE_VERIFIED') {
        state.status = 'RESTORE_PENDING';
      } else {
        result.code = 'ROLLBACK_PENDING';
      }
    }
  } finally {
    const deferred = state.status === 'CANDIDATE_READY_ROLLBACK_DEFERRED';
    if (serviceAffected() && !['ORIGINAL_STATE_VERIFIED', 'CANDIDATE_READY', 'BOOTSTRAP_RUNNING_WAIT'].includes(state.status) && !deferred) {
      state.status = 'RESTORE_PENDING';
    }
    if (result.status === 'ROLLBACK_PENDING' && serviceAffected() && !deferred) state.status = 'RESTORE_PENDING';
    if (lease) {
      try { ensureProfile(); }
      catch (error) { attach('postflight_tool_pins', error); }
      const preserve = (result.status === 'ROLLBACK_PENDING' && !deferred) || state.status === 'RESTORE_PENDING';
      state.lease = preserve ? 'PRESERVED_PENDING_RECOVERY' : 'RELEASE_REQUESTED';
      try { journal('maintenance_result', result); }
      catch (error) { attach('observation_log_write', error); }
      if (!preserve) {
        try { lease.release(); state.lease = 'RELEASED'; }
        catch (error) { attach('maintenance_lease_release', error); }
      }
    }
  }
}

function newResult(request, paths, synthetic) {
  return {
    schemaVersion: 'fams.native.maintenance.result.v1', planSha: request?.planSha ?? null, synthetic,
    ...(request?.releaseBindingSha && { releaseBindingSha: request.releaseBindingSha }),
    status: 'NOT_STARTED', code: 'NOT_STARTED', recovery: paths, backup: null, profile: null,
    services: { status: 'NO_MAINTENANCE_EFFECTS', original: null, effects: [] },
    served: { status: 'pending', gaps: ['ACTUAL_SERVED_NOT_EXECUTED'] }, realAccount: 'pending',
    realAccountGaps: ['EXACT_APPROVED_ACTUAL_ACCOUNT_READER_AND_GRANT_REQUIRED'],
    humanAcceptance: 'pending', primary: null, secondary: [],
  };
}

async function executeBound(request, plan, platform, result) {
  try {
    assertReleasePlan(request, plan);
    await maintain(request, plan, platform, result);
  }
  catch (error) { result.primary ??= issue(error); }
  if (result.primary && result.status === 'NOT_STARTED') result.status = result.primary.code;
  const updateFinalStatus = () => {
    if (result.secondary.length && result.status !== 'ROLLBACK_PENDING') {
      result.operationStatus ??= result.status;
      result.status = 'FINALIZATION_PENDING';
    }
    result.exitCode = ['CODE_INSTALLED_SELF_CHECK_VERIFIED', 'CODE_ROLLBACK_COMPLETE'].includes(result.status) ? 0 : 1;
  };
  updateFinalStatus();
  try { platform.persist(result); }
  catch (error) {
    result.secondary.push({ action: 'result_write', ...issue(error) });
    updateFinalStatus();
  }
  return result;
}

const historyPath = '/api/v1/research-history';
const capabilityPath = '/api/v1/platform-performance/capabilities';
const savedPath = '/api/v1/portfolio-backtest/runs/';
const strategyKeys = ['permanent_portfolio', 'industry_etf_rotation_cn', 'qqq_us_index_research',
  'equity_leader_policy_cycle_cn', 'dividend_low_vol_cn'];
const curves = new Set(strategyKeys.slice(0, 2));
const researchPage = '/strategy-research/history';
const historyURL = item => historyPath + '/' + item.strategy + '?' + new URLSearchParams({
  version: item.version, ...(item.scenario === null ? {} : { scenario: item.scenario }),
});
const historyPage = item => researchPage + '?' + new URLSearchParams({
  strategy: item.strategy, version: item.version, ...(item.scenario === null ? {} : { scenario: item.scenario }),
});
const savedURL = item => savedPath + item.operationId + '?' + new URLSearchParams({ userId: item.userId });
const savedPage = item => '/backtest?' + new URLSearchParams({
  mode: 'portfolio', runId: item.operationId, userId: item.userId, accountId: 'default', currency: 'CNY',
});

function validSavedRunScope(item) {
  return id.test(item?.operationId ?? '') && item.operationId !== 'latest-compatible' &&
    id.test(item.runId ?? '') && id.test(item.userId ?? '') && item.accountId === 'default' && item.currency === 'CNY' &&
    (!Object.hasOwn(item, 'legacySource') || (item.legacySource?.kind === 'legacy_user_scoped_saved_run' &&
      item.legacySource.sourceAccountId === null && item.legacySource.sourceCurrency === null &&
      sha.test(item.legacySource.responseSha256 ?? '')));
}

export function verifySavedRunReadback(status, bytes, item) {
  requireThat(validSavedRunScope(item), 'SERVED_SCOPE_PENDING', 'Exact saved run scope or legacy source declaration required');
  requireThat(status === 200 && Buffer.isBuffer(bytes) && bytes.length <= 16 * 1024 * 1024,
    'SERVED_CHECK_FAILED', 'Saved run response unavailable or outside the body limit');
  const legacy = item.legacySource;
  const responseSha256 = legacy ? digest(bytes) : null;
  requireThat(!legacy || responseSha256 === legacy.responseSha256, 'SERVED_CHECK_FAILED', 'Legacy saved-run response SHA drift');
  let payload;
  try { payload = JSON.parse(bytes); }
  catch { throw problem('SERVED_CHECK_FAILED', 'Saved run response is not valid JSON'); }
  requireThat(payload?.resultAvailable === true && ['completed', 'succeeded'].includes(payload.status),
    'SERVED_SCOPE_PENDING', 'Approved stored operation has no complete result');
  const business = payload.result?.request;
  requireThat(payload.schemaVersion === 'portfolio.strategy_backtest.saved_run.v1' && payload.operationId === item.operationId &&
    payload.result?.runId === item.runId && business?.userId === item.userId,
  'SERVED_CHECK_FAILED', 'Actual saved-run operation, run or user identity differs');
  requireThat(legacy ? !Object.hasOwn(business, 'accountId') && !Object.hasOwn(business, 'currency') :
    business.accountId === item.accountId && (!Object.hasOwn(business, 'currency') || business.currency === item.currency),
  'SERVED_CHECK_FAILED', 'Actual saved-run source account or currency differs from the declaration');
  return {
    operationId: item.operationId, runId: item.runId, userId: item.userId,
    basis: legacy ? legacy.kind : 'account_bound_saved_run', sourceIdentityMissing: Boolean(legacy),
    ...(legacy && { responseSha256, sourceAccountId: null, sourceCurrency: null }),
  };
}

function evidenceScope(request) {
  const evidence = request.evidence;
  const gaps = [];
  if (!Array.isArray(evidence?.history) || evidence.history.length !== strategyKeys.length ||
    !strategyKeys.every(strategy => evidence.history.filter(row => row?.strategy === strategy).length === 1) ||
    !evidence.history.every(row => id.test(row.version ?? '') && Object.hasOwn(row, 'runId') &&
      (row.runId === null || id.test(row.runId)) && Object.hasOwn(row, 'scenario') &&
      (curves.has(row.strategy)
        ? id.test(row.scenario ?? '') && count(row.pointCount) && row.pointCount > 0 && sha.test(row.curveSha ?? '')
        : row.scenario === null || id.test(row.scenario)))) gaps.push('ADMITTED_FIVE_STRATEGY_VERSION_SCENARIO_RUN_AND_PP_ETF_POINT_PINS_REQUIRED');
  if (!Array.isArray(evidence?.savedRuns) || evidence.savedRuns.length < 1 || evidence.savedRuns.length > 2 ||
    !evidence.savedRuns.every(validSavedRunScope) ||
    evidence.savedRuns[0].operationId === evidence.savedRuns[1]?.operationId) {
    gaps.push('EXACT_AUTHORIZED_REAL_SAVED_OPERATION_AND_BUSINESS_SCOPE_REQUIRED');
  }
  if (gaps.length) return { gaps };
  return { gaps, history: evidence.history, savedRuns: evidence.savedRuns };
}

function responseIdentity(reply, label, expected = 200) {
  requireThat(reply.status === expected, 'SERVED_CHECK_FAILED', 'Unexpected response status: ' + label);
}

async function servedFrontend(plan, assertOwners, noCache = false) {
  const rows = plan.rows.filter(row => row.path.startsWith('frontend/dist/') && row.path !== indexPath);
  const assets = new Map(rows.map(row => ['/' + row.path.slice('frontend/dist/'.length), row.next]));
  const indexSha = plan.rows.find(row => row.path === indexPath).next.sha256;
  assertOwners();
  const options = noCache ? { cache: 'no-store' } : {};
  const index = await response(webOrigin + '/', options);
  responseIdentity(index, 'index');
  assert.equal(digest(index.bytes), indexSha, 'Served index pin');
  const links = [...index.bytes.toString('utf8').matchAll(/(?:src|href)=["'](\/assets\/[^"']+)["']/g)]
    .map(match => match[1]);
  requireThat(links.length > 0 && links.every(link => assets.has(link)), 'SERVED_CHECK_FAILED', 'Unknown index assets');
  for (const link of new Set(links)) {
    const pin = assets.get(link);
    const resource = await response(webOrigin + link, { ...options, limit: pin.bytes + 1, ms: 5000 });
    responseIdentity(resource, 'asset');
    assert(resource.bytes.length === pin.bytes && digest(resource.bytes) === pin.sha256, 'Served index asset pin');
  }
  assertOwners();
  return { assets, indexSha, staticAssets: new Set(links).size };
}

async function staticServed(plan, assertOwners) {
  const frontend = await servedFrontend(plan, assertOwners);
  const headers = { Origin: webOrigin };
  const cors = await response(apiOrigin + '/health', { headers });
  responseIdentity(cors, 'health/CORS');
  assert.equal(cors.headers.get('access-control-allow-origin'), webOrigin);
  const preflight = await response(apiOrigin + '/health', { method: 'OPTIONS', headers: {
    ...headers, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'content-type',
  } });
  assert(preflight.ok && preflight.headers.get('access-control-allow-origin') === webOrigin &&
    preflight.headers.get('access-control-allow-methods')?.split(',').map(value => value.trim()).includes('GET'),
  'Actual backend CORS preflight');
  assertOwners();
  return { ...frontend, api: true };
}

export function servedRequestDecision({ method, url, history, savedRuns, asset }) {
  const endpoint = url.pathname + url.search;
  const own = url.origin === webOrigin;
  const exactSaved = [webOrigin, apiOrigin, 'http://127.0.0.1:4000'].includes(url.origin) &&
    savedRuns.some(item => savedURL(item) === endpoint);
  const readable = own && (endpoint === historyPath || endpoint === capabilityPath ||
    history.some(item => historyURL(item) === endpoint));
  const document = own && (endpoint === '/' || history.some(item => historyPage(item) === endpoint) ||
    savedRuns.some(item => savedPage(item) === endpoint));
  const technical = own && endpoint === '/vite.svg';
  if (method === 'GET' && (readable || document || asset || technical || exactSaved)) return 'allowed';
  if (method === 'OPTIONS' && exactSaved) return 'allowed';
  if (![webOrigin, apiOrigin, 'http://127.0.0.1:4000'].includes(url.origin)) return 'external_origin';
  if (method !== 'GET') return 'undeclared_method';
  if (url.pathname.startsWith(savedPath) || url.pathname.startsWith(historyPath)) return 'undeclared_scoped_read';
  if (url.pathname.startsWith('/api/')) return 'undeclared_api_get';
  return 'undeclared_get';
}

async function browserServed(scope, staticCheck, assertOwners, lifecycleModule, observation) {
  const { toolchainPin, verifyBrowserToolchain, servedLifecycle, within,
    servedChromiumArgs, ownedBrowserServer, servedProgress } = lifecycleModule;
  const journeyMs = 210_000;
  const journeyDeadline = performance.now() + journeyMs;
  const lifecycle = servedLifecycle({ journeyMs, closeMs: 7000 });
  const { signal, run } = lifecycle;
  const report = { widths: [], temporal: [], sessionIsolation: false, deniedByCategory: {},
    savedRunReadback: [],
    realAccount: { status: 'pending', gaps: ['EXACT_APPROVED_ACTUAL_ACCOUNT_READER_AND_GRANT_REQUIRED'] } };
  let denied = 0;
  const dependencies = toolchainPin.root + '/dependencies';
  const sessionIds = new Set();
  const cookieName = 'fams_readonly';
  const progress = servedProgress(observation, lifecycle);
  const pass = (page, endpoint) => page.waitForResponse(reply => {
    const location = new URL(reply.url());
    return (location.pathname + location.search) === endpoint && reply.request().method() === 'GET';
  }, { timeout: 16_000 });
  let hold = null;

  async function guard(route) {
    signal.throwIfAborted();
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const endpoint = url.pathname + url.search;
    const own = url.origin === webOrigin;
    const asset = own && !url.search && staticCheck.assets.has(url.pathname);
    const session = own && method === 'POST' && endpoint === sessionEndpoint && !request.postData();
    const decision = servedRequestDecision({ method, url, history: scope.history, savedRuns: scope.savedRuns, asset });
    if (!session && decision !== 'allowed') {
      denied++;
      report.deniedByCategory[decision] = (report.deniedByCategory[decision] ?? 0) + 1;
      await run('route_deny', () => route.abort());
      lifecycle.fail('undeclared_request', problem('SERVED_UNDECLARED_REQUEST', 'A request was outside the admitted served scope'));
      return;
    }
    if (hold && hold.endpoint === endpoint && method === 'GET') {
      const gate = hold;
      const original = gate.actual ? await run('held_read_fetch', () => route.fetch({ maxRedirects: 0, timeout: 15000 })) : null;
      if (original) {
        await run('held_read_identity', async () => {
          const item = scope.savedRuns.find(item => savedURL(item) === endpoint);
          requireThat(item, 'SERVED_CHECK_FAILED', 'Late response lacks its declared saved operation');
          await verifySavedResponse(original, item, false);
        });
      }
      gate.started();
      await run('held_read_release', () => gate.release);
      if (original) {
        let disposition = 'retired_request_rejected_by_browser';
        try {
          if (!gate.abort) {
            await within(() => route.fulfill({ response: original }), 5000, 'held read fulfill', signal);
            disposition = 'actual_response_released';
          } else await within(() => route.abort(), 2500, 'held read abort', signal);
        } catch (error) {
          // Navigation can close the original intercepted request.
          if (signal.aborted || error.name === 'TimeoutError') {
            lifecycle.fail('held_read_fulfill', error);
            throw error;
          }
        } finally {
          if (!signal.aborted) await run('held_read_dispose', () => original.dispose());
          gate.handled(disposition);
        }
        return;
      }
      // The browser can already have retired the cancelled request.
      await within(() => route.abort(), 2500, 'held cancellation', signal).catch(error => {
        if (signal.aborted || error.name === 'TimeoutError') throw error;
      });
      return;
    }
    if (asset) {
      // Read the actual preview asset, with no response replacement or mocking.
      const pin = staticCheck.assets.get(url.pathname);
      const observed = await run('asset_read', () => response(url.href, { limit: pin.bytes + 1, ms: 6000, signal }));
      if (!observed.ok || observed.bytes.length !== pin.bytes || digest(observed.bytes) !== pin.sha256) {
        await run('asset_drift_abort', () => route.abort());
        lifecycle.fail('asset_identity', problem('SERVED_ASSET_DRIFT', 'Preview asset differed from the admitted identity'));
        return;
      }
    }
    await run('route_continue', () => route.continue());
  }

  function suspend(endpoint, actual = false) {
    let started, finish, handled;
    const gate = { endpoint, actual, arrived: new Promise(resolve => { started = resolve; }),
      release: new Promise(resolve => { finish = resolve; }),
      settled: new Promise(resolve => { handled = resolve; }), abort: false, handled: value => handled(value),
      started: () => started(), end(cancel = true) { gate.abort = cancel; finish(); hold = null; } };
    hold = gate;
    return gate;
  }

  async function newContext(browser, width) {
    const context = await lifecycle.acquire('context:' + width, () => browser.newContext({
      viewport: { width, height: 1000 }, serviceWorkers: 'block', acceptDownloads: false,
    }));
    await run('route_install', () => context.route('**/*', route =>
      run('route_guard', () => guard(route)).catch(() => {})));
    await run('websocket_guard_install', () => context.routeWebSocket('**/*', socket => {
      report.deniedByCategory.websocket = (report.deniedByCategory.websocket ?? 0) + 1;
      return run('websocket_deny', () => socket.close()).then(() => {
        lifecycle.fail('undeclared_websocket', problem('SERVED_UNDECLARED_REQUEST', 'WebSocket was outside the admitted served scope'));
      }, () => {});
    }));
    return context;
  }

  async function research(page, item) {
    assertOwners();
    const [reply] = await run('research_navigation', () => Promise.all([pass(page, historyURL(item)),
      page.goto(webOrigin + historyPage(item), { waitUntil: 'domcontentloaded', timeout: 12000 })]));
    if ([401, 403, 404].includes(reply.status())) {
      throw problem('SERVED_SCOPE_PENDING', 'Admitted research version or read-only session unavailable');
    }
    assert.equal(reply.status(), 200, 'Actual research read');
    const payload = await run('research_response_json', () => reply.json());
    const version = payload.versions?.find(row => row.versionId === item.version);
    assert(payload.strategyKey === item.strategy && payload.selectedVersionId === item.version &&
      payload.selectedScenarioId === item.scenario && payload.executionEligible === false &&
      version?.strategyKey === item.strategy && version.runId === item.runId && version.executionEligible === false,
    'Served research identity');
    const displayed = page.getByTestId('research-history-version');
    await run('research_displayed_version', () => displayed.getByText(item.version, { exact: true }).waitFor({ timeout: 10_000 }));
    if (curves.has(item.strategy)) {
      const scenario = payload.scenarios?.find(row => row.scenarioId === item.scenario);
      assert(payload.seriesAvailability === 'available' && scenario?.storedCurve.length === item.pointCount &&
        digest(encode(scenario.storedCurve)) === item.curveSha, 'Executed curve differs from admitted point pin');
      const chart = page.locator('[data-testid="research-history-chart"]:is([data-render-state="ready"],[data-render-state="finished"])');
      await run('research_chart_ready', () => chart.waitFor({ timeout: 10_000 }));
      const rendered = await run('research_chart_evaluate', () => chart.evaluate(host => {
        const option = host.__famsG1EChartsInstance.getOption();
        return { dates: option.xAxis[0].data, values: option.series[0].data, drawdowns: option.series[1].data };
      }));
      assert.deepEqual(rendered, {
        dates: scenario.storedCurve.map(point => point.date), values: scenario.storedCurve.map(point => point.value),
        drawdowns: scenario.storedCurve.map(point => point.drawdown),
      }, 'Rendered PP/ETF points differ from admitted response');
    } else {
      assert(payload.seriesAvailability === 'not_available' && Array.isArray(payload.limitations) && payload.limitations.length > 0,
        'Report-only limitations or absence of a curve unconfirmed');
      await run('research_report_limitations', () => displayed.getByText('限制', { exact: true }).waitFor());
      assert.equal(await run('research_report_chart_count', () => page.getByTestId('research-history-chart').count()), 0);
    }
  }

  async function saved(page, item) {
    assertOwners();
    const [reply] = await run('saved_run_navigation', () => Promise.all([pass(page, savedURL(item)),
      page.goto(webOrigin + savedPage(item), { waitUntil: 'domcontentloaded', timeout: 12000 })]));
    if ([401, 403, 404].includes(reply.status())) {
      throw problem('SERVED_SCOPE_PENDING', 'Approved exact saved operation unavailable to its bound user');
    }
    await verifySavedResponse(reply, item);
    await run('saved_run_displayed', () =>
      page.locator('[data-testid="saved-portfolio-run-status"][data-state="restored"]').waitFor({ timeout: 15_000 }));
  }

  async function verifySavedResponse(reply, item, record = true) {
    const status = reply.status();
    requireThat(status === 200, 'SERVED_CHECK_FAILED', 'Actual saved run GET was not HTTP 200');
    const bytes = await run('saved_run_response_body', () => within(() => reply.body(), 15_000, 'saved run response bytes', signal));
    const readback = verifySavedRunReadback(status, bytes, item);
    if (record && !report.savedRunReadback.some(row => row.operationId === item.operationId)) report.savedRunReadback.push(readback);
  }

  async function timed(step, page, endpoint, address, observe, actual = false) {
    const gate = suspend(endpoint, actual);
    try {
      const started = performance.now();
      await run(step + ':request', () => Promise.all([within(() => gate.arrived, 9000, 'authorized read held', signal),
        page.goto(webOrigin + address, { waitUntil: 'domcontentloaded', timeout: 12000 })]));
      await run(step + ':ui', () => observe(started));
    } finally { gate.end(!actual); }
    if (actual) return run(step + ':disposition', () => within(() => gate.settled, 6000, 'late saved run transport disposition', signal));
  }

  let primary;
  try {
    await progress('toolchain');
    await run('verify_toolchain', () => verifyBrowserToolchain(toolchainPin, signal));
    const { chromium } = await run('load_playwright', () => import(dependencies + '/playwright-core/index.mjs'));
    await run('unauthenticated_read', async () => {
      const unauthenticated = await response(webOrigin + historyPath, { signal });
      assert.equal(unauthenticated.status, 401, 'Read-only session is required');
    });
    for (const width of [390, 768, 1440]) {
      let owner, browser, context;
      try {
        await progress('browser_launch_' + width);
        owner = await lifecycle.acquire('browser_process:' + width, async () => ownedBrowserServer(await chromium.launchServer({
          executablePath: dependencies + '/browser/headless_shell', headless: true, host: '127.0.0.1',
          timeout: Math.max(1, Math.min(15_000, Math.floor(journeyDeadline - performance.now()))),
          downloadsPath: observation, args: [...servedChromiumArgs],
        })));
        browser = await lifecycle.acquire('browser_connection:' + width,
          () => chromium.connect(owner.endpoint, { timeout: 8000 }));
        await progress('viewport_' + width);
        context = await newContext(browser, width);
        // Pages are contained by their owned context, including late page creation.
        const page = await run('page:' + width, () => context.newPage());
        page.setDefaultTimeout(9000);
        await run('catalog_and_session', async () => {
          const [catalogReply] = await Promise.all([pass(page, historyPath), run('research_history', () => research(page, scope.history[0]))]);
          const catalog = await run('catalog_response_json', () => catalogReply.json());
          assert(catalog.consumptionMode === 'read_only' && strategyKeys.every(strategy =>
            catalog.strategies?.some(row => row.strategyKey === strategy && row.executionEligible === false)), 'Actual catalog restrictions');
          assert(!(await run('cookies_outside_api_path', () => context.cookies(webOrigin + '/'))).some(cookie => cookie.name === cookieName),
            'Read-only session cookie must stay within its API Path');
          const token = (await run('session_cookies', () => context.cookies(webOrigin + sessionEndpoint))).find(cookie => cookie.name === cookieName);
          assert(token?.httpOnly && token.path === '/api/v1/' && token.value && !sessionIds.has(token.value),
            'Isolated actual read-only session with exact API Path');
          sessionIds.add(token.value);
        });
        if (width === 390) {
          const reply = await run('capability_request', () =>
            context.request.get(webOrigin + capabilityPath, { maxRedirects: 0, timeout: 5000 }));
          try {
            assert.equal(reply.status(), 200, 'Actual account capability API');
            const capability = await run('capability_response_json', () => reply.json());
            assert(typeof capability.supported === 'boolean' && Array.isArray(capability.missing),
              'Actual account capability response');
            report.realAccount.gaps = capability.supported ? ['EXACT_ACCOUNT_SUBJECT_AND_POSITIVE_EVIDENCE_REQUIRED'] :
              capability.missing.filter(gap => ['approved_actual_facts_reader', 'actual_account_grant'].includes(gap));
            assert(report.realAccount.gaps.length > 0, 'Actual account scope gap unknown');
          } catch (error) {
            lifecycle.fail('capability_identity', error);
            throw error;
          } finally {
            if (!signal.aborted) await run('capability_dispose', () => reply.dispose());
          }
        }
        for (const item of scope.history.slice(1)) await run('research_history', () => research(page, item));
        await run('saved_run', () => saved(page, scope.savedRuns[0]));
        await run('verify_viewport', async () => assert.equal(await page.evaluate(() => window.innerWidth), width));
        report.widths.push(width);
        if (width !== 1440) continue;
        const history = scope.history[0];
        const [old, next] = scope.savedRuns;
        const detail = page.getByTestId('research-history-detail');
        await progress('temporal');
        await timed('research_cancel', page, historyURL(history), historyPage(history), async () => {
          await run('research_cancel_click', () => detail.getByRole('button', { name: '取消查看' }).click());
          await run('research_cancel_readback', () => detail.getByText('历史详情读取已取消', { exact: true }).waitFor());
        });
        report.temporal.push('research_cancel');
        await timed('research_timeout', page, historyURL(history), historyPage(history), async started => {
          await detail.getByText('读取超过 10 秒，请重试。', { exact: true }).waitFor({ timeout: 12_000 });
          assert(performance.now() - started <= 13_000, 'Research deadline overrun');
        });
        report.temporal.push('research_10s_timeout');
        await timed('saved_run_cancel', page, savedURL(old), savedPage(old), async () => {
          await run('saved_run_cancel_click', () => page.getByRole('button', { name: '取消读取' }).click());
          await run('saved_run_cancel_readback', () => page.locator('[data-state="wait_cancelled"]').waitFor());
        });
        report.temporal.push('old_run_cancel');
        await timed('saved_run_timeout', page, savedURL(old), savedPage(old), async started => {
          await page.locator('[data-state="timeout"]').waitFor({ timeout: 17_000 });
          assert(performance.now() - started <= 19_000, 'Saved run deadline overrun');
        });
        report.temporal.push('old_run_15s_timeout');
        if (next) {
          report.lateTransportDisposition = await timed('late_saved_run', page, savedURL(old), savedPage(old), async () => {
            const [nextReply] = await run('select_second_saved_run', () => Promise.all([pass(page, savedURL(next)), page.evaluate(address => {
              window.history.pushState(window.history.state, '', address);
              window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
            }, savedPage(next))]));
            await verifySavedResponse(nextReply, next);
            const check = page.locator('[data-testid="saved-portfolio-run-status"][data-state="restored"]');
            await check.getByText('运行 ' + next.operationId + ' · 用户 ' + next.userId, { exact: true }).waitFor();
          }, true);
          const selected = page.locator('[data-testid="saved-portfolio-run-status"][data-state="restored"]');
          await run('selected_saved_run_after_late_response', () =>
            selected.getByText('运行 ' + next.operationId + ' · 用户 ' + next.userId, { exact: true }).waitFor());
          report.temporal.push('retired_request_cannot_replace_selected_record');
        }
      } finally {
        const released = [];
        for (const handle of [context, browser, owner]) {
          if (handle) released.push(await lifecycle.release(handle));
        }
        requireThat(released.every(row => row.status === 'passed'), 'SERVED_CHECK_FAILED',
          'Viewport resources must close before starting another browser');
      }
    }
    await run('final_browser_checks', () => {
      assertOwners();
      assert.equal(sessionIds.size, 3, 'All three read-only sessions must be isolated');
      report.sessionIsolation = true;
    });
    await progress('journey_observed');
  } catch (error) {
    lifecycle.fail('browser_journey', error);
    primary = lifecycle.primary ?? error;
  }
  finally {
    if (hold) hold.end();
    await lifecycle.finish();
  }
  report.cleanup = lifecycle.cleanup.map(({ step, acquisition, status, acquireKind, closeKind, waitError, ownedExitConfirmed }) => ({
    step, acquisition, status, ...(acquireKind && { acquireKind }), ...(closeKind && { closeKind }),
    ...(waitError && { waitError }), ...(ownedExitConfirmed && { ownedExitConfirmed }),
  }));
  const cleanupFailed = report.cleanup.some(row => !['passed', 'no_handle_returned'].includes(row.status));
  if (lifecycle.diagnostic) report.diagnostic = lifecycle.diagnostic;
  if (cleanupFailed || primary && !['SERVED_SCOPE_PENDING', 'SERVED_UNDECLARED_REQUEST'].includes(primary.code)) {
    return { status: 'failed', gaps: ['SERVED_CHECK_FAILED', ...(cleanupFailed ? ['HEADLESS_CLEANUP_UNVERIFIED_OR_FAILED'] : [])],
      deniedNonScopeReads: denied, ...report };
  }
  if (Object.keys(report.deniedByCategory).length) {
    return { status: 'pending', gaps: ['UNDECLARED_SERVED_REQUEST'], deniedNonScopeReads: denied, ...report };
  }
  if (primary) {
    return { status: 'pending', gaps: [primary.message], ...report };
  }
  if (scope.savedRuns.length < 2) return { status: 'pending',
    gaps: ['SECOND_SCOPED_REAL_SAVED_OPERATION_REQUIRED_ONLY_FOR_STALE_RESPONSE_CHECK'], ...report };
  return { status: 'verified', interactions: true, deniedNonScopeReads: denied, ...report };
}

async function servedCheck(request, plan, assertOwners, lifecycleModule, observation) {
  if (!request.scope.servedReads) return { status: 'pending', gaps: ['ACTUAL_SERVED_READ_SCOPE_REQUIRED'] };
  const http = await staticServed(plan, assertOwners);
  const { assets, ...summary } = http;
  const scope = evidenceScope(request);
  if (scope.gaps.length) return { ...summary, status: 'pending', gaps: scope.gaps };
  const observed = await browserServed(scope, http, assertOwners, lifecycleModule, observation);
  if (observed.status !== 'verified') return { ...summary, ...observed };
  // The normal Vite presentation host's research cookie has no account grant.
  // Account facts and final human acceptance have independent evidence.
  return { ...summary, ...observed, identityVerified: true };
}

const adapterPins = {
  [profilePath]: profileSha,
  [helperSource]: '929d0b31d09267637af78bae613d777d496d87918c0b288192b153fb6c1380f9',
  [source + '/mainline-publication-safety.mjs']: '6b317c92f43aa57275438bd5555284305af0bda1463f89648d9cdca33b8c29ce',
  [source + '/mainline-served-lifecycle.mjs']: 'fa01bdd226fd8334f371ebeea2377ffda1a061f3b0f2645f7c445c18823da659',
  [reviewPath]: reviewSha,
};
const wrapper = target + '/scripts/fams-platform-backend.mjs';
const launchProfile = target + '/.runtime/fams-sb-platform-launch.json';
const livePins = {
  [wrapper]: '773dfaaa0797f3f238bd9a58ff9484bdc88ab729ec26ee1096a0f2cd1da03e9e',
  [target + '/backend/scripts/run-sqlite-backup.ts']: 'ab4edfc4f93bc004244551efb7cfdd26222093c9b34de704c72089fa8df437bc',
  [target + '/backend/src/db/databaseUrl.ts']: '18165196b33b9f0e6bdda6dfcd0b6b7ac7ceb97324e26ac78526b01b8c7fda9c',
  [target + '/backend/src/services/runtime/sqliteBackupService.ts']: '2f3ec7611277108f73fbf88a017034281da4872fdd01f6f58f5b02139c16d75f',
  [target + '/frontend/vite.config.ts']: '91ee8f3f2ecb544a351e6a77ba4ebf8eb9825eac69e13797368283e6d4c356e2',
};

function checkPins(pins) {
  for (const [file, expected] of Object.entries(pins)) until(file, expected);
}

async function nativeProfile(lifecycleScopeSha, releaseBindingSha) {
  checkPins(adapterPins);
  const { nativePublication } = await import(pathToFileURL(profilePath).href);
  return nativePublication(lifecycleScopeSha, releaseBindingSha);
}

export async function metadata() {
  const { plan, planSha } = (await nativeProfile()).prepare();
  return {
    status: 'PREPARED_NOT_AUTHORIZED', notAnExecutionApproval: true, target, planSha,
    profileSha, candidates, candidateSha, files: plan.rows.length,
    changed: plan.rows.filter(row => row.next.sha256 !== row.previous?.sha256).length,
    runtime: plan.targetRuntime, runtimeVerified: false, served: 'pending', realAccount: 'pending',
    humanAcceptance: 'pending',
  };
}


async function verifyLaunch(request) {
  requireThat(sha.test(request.launchProfileSha ?? '') && stat(launchProfile),
    'LAUNCH_PROFILE_PENDING', 'Exact existing protected backend launch profile and SHA required');
  until(launchProfile, request.launchProfileSha);
  try {
    const { stdout } = await exec(node, [wrapper, '--verify-profile', launchProfile], {
      cwd: backendDirectory, env: cleanEnv(), timeout: 12_000, maxBuffer: 8192,
    });
    const probe = JSON.parse(stdout);
    assert(probe.schemaVersion === 'fams.sb-launch-probe.v1' && probe.profileSha256 === request.launchProfileSha &&
      probe.readonlyMountVerified === true && probe.samePidVerified === true &&
      probe.sameNetworkNamespaceVerified === true && probe.applicationStarted === false && probe.databaseOpened === false);
  } catch {
    throw problem('LAUNCH_PROFILE_PENDING', 'Existing WSL backend wrapper did not attest its protected launch profile');
  }
}

async function executeFrontendBound(request, expectedTarget, platform) {
  const result = newResult(null, null, platform.synthetic);
  result.services = { status: 'NO_PROCESS_ACTIONS', effects: [] };
  result.databaseNotTouched = true;
  let writer;
  const attach = (action, error) => {
    result.secondary.push({ action, ...issue(error) });
    if (result.status !== 'ROLLBACK_PENDING') {
      result.operationStatus ??= result.status;
      result.status = 'FINALIZATION_PENDING';
    }
  };
  try {
    validateFrontendRequest(request, expectedTarget);
    result.planSha = request.planSha;
    result.releaseBindingSha = request.releaseBindingSha;
    const profile = await platform.profile(request);
    const checkCandidate = expected => {
      const selected = request.candidates.frontend;
      requireThat(selected.jobId === expected?.jobId &&
        selected.manifestSha === (expected.manifestSha ?? expected.sha), 'PREPARED_NOT_AUTHORIZED',
      'Requested frontend differs from the exact component binding');
    };
    const prepared = request.operation === 'install' && (() => {
      checkCandidate(profile.releaseCandidates().frontend);
      return profile.prepare();
    })();
    const plan = prepared ? prepared.plan : profile.recoveryPlan(request);
    if (prepared) requireThat(prepared.planSha === request.planSha, 'CAS_CONFLICT', 'Approved frontend plan drifted');
    requireThat(plan.target === expectedTarget && plan.synthetic === platform.synthetic &&
      plan.releaseBinding?.sha256 === request.releaseBindingSha && plan.processActions === 'none' &&
      (request.releaseBindingFile === undefined ||
        (typeof plan.releaseBinding.path === 'string' && path.basename(plan.releaseBinding.path) === request.releaseBindingFile)) &&
      plan.components?.length === 1 && plan.components[0] === 'frontend' &&
      plan.rows.every(row => row.side === 'frontend' && row.path.startsWith('frontend/dist/')),
    'PREPARED_NOT_AUTHORIZED', 'Exact frontend-only code plan required');
    checkCandidate(JSON.parse(plan.releaseBinding.document).candidates.frontend);
    writer = await platform.acquireWriter(plan, request);
    result.recovery = { code: platform.recoveryRoot(request), observation: writer.observation };
    const contextReceipt = context => {
      writer.verify();
      requireThat(context.planSha === request.planSha && context.releaseBindingSha === request.releaseBindingSha &&
        context.target === expectedTarget && context.synthetic === platform.synthetic &&
        context.recoveryRoot === result.recovery.code && context.component === 'frontend' && context.processActions === 'none',
      'PREPARED_NOT_AUTHORIZED', 'Frontend writer context differs from the exact execution request');
      return { planSha: context.planSha, releaseBindingSha: context.releaseBindingSha, target: context.target,
        synthetic: context.synthetic, component: context.component, processActions: context.processActions, receiptId: writer.nonce };
    };
    const hooks = {
      bindApproval(context, operation) {
        requireThat(operation === request.operation, 'PREPARED_NOT_AUTHORIZED', 'Unapproved frontend operation');
        return { ...contextReceipt(context), operation, codeRollback: true };
      },
      verifyMaintenanceWriter: context => ({ ...contextReceipt(context), exclusive: true,
        identityVerified: true, privateRecoveryVerified: true, controllerCooperative: true }),
      assertCommitFence: context => ({ ...contextReceipt(context), exclusive: true,
        identityVerified: true, frontendStable: true, controllerCooperative: true }),
      async verifyServed(context) {
        const bound = contextReceipt(context);
        const observation = await platform.served(plan, writer.verify);
        writer.verify();
        result.served = observation;
        return { ...observation, ...bound };
      },
    };
    result.profile = await profile[request.operation]({ ...request, hooks });
    result.status = result.profile.status;
    result.code = result.profile.rollback?.pending.length ? 'ROLLBACK_PENDING' :
      (result.profile.rollback ? 'CODE_ROLLBACK_COMPLETE' : result.status);
    result.codeBackup = result.profile.codeBackup ?? null;
    if (result.profile.secondary?.length || result.profile.rollback?.secondary?.length) {
      for (const error of [...(result.profile.secondary ?? []), ...(result.profile.rollback?.secondary ?? [])]) {
        attach('code_journal', problem(error.code ?? 'FAILED', error.error));
      }
    }
    if (result.profile.rollback || request.operation === 'rollback') {
      result.served = { status: 'pending', gaps: ['RESTORED_FRONTEND_SERVED_READBACK_REQUIRED'] };
    }
  } catch (error) {
    result.primary = issue(error);
    result.status = result.primary.code;
    for (const secondary of error.secondary ?? []) attach('writer_setup', secondary);
  } finally {
    const exit = () => ['CODE_INSTALLED_SELF_CHECK_VERIFIED', 'CODE_ROLLBACK_COMPLETE'].includes(result.status) ? 0 : 1;
    if (writer) {
      try { writer.release(); }
      catch (error) { attach('frontend_writer_release', error); }
      result.exitCode = exit();
      try { writer.persist(result); }
      catch (error) { attach('frontend_result_write', error); }
    }
    result.exitCode = exit();
  }
  return result;
}

function productionFrontendPlatform() {
  const runtime = target + '/.runtime';
  return {
    synthetic: false,
    recoveryRoot: request => path.join(recovery, request.run),
    async profile(request) {
      checkPins({ [profilePath]: profileSha, [helperSource]: adapterPins[helperSource],
        [source + '/mainline-publication-safety.mjs']: adapterPins[source + '/mainline-publication-safety.mjs'],
        [frontendAuthorization]: frontendAuthorizationSha });
      const { frontendPublication } = await import(pathToFileURL(profilePath).href);
      return frontendPublication(request.releaseBindingSha, request.releaseBindingFile);
    },
    async acquireWriter(plan, request) {
      const guard = lockLifecycle(runtime);
      let lease;
      try {
        const reason = lifeBlock(runtime);
        requireThat(!reason, 'WAIT_QUIESCENCE', reason);
        const life = normalRuntime(target, { port: 4011 });
        const controller = await life.controller();
        const records = life.records('frontend');
        const pid = /^[1-9][0-9]*\n$/.test(records.pid?.bytes ?? '') ? Number(records.pid.bytes) : null;
        requireThat(controller && !records.stopping && Number.isSafeInteger(pid) && pid <= 4194304,
          'WAIT_QUIESCENCE', 'Cooperative controller and existing frontend required');
        const frontend = processIdentity(pid);
        const spec = serviceSpecs(target, 4011).frontend;
        requireThat(frontend?.uid === process.getuid() && frontend.pgid === pid && frontend.cwd === spec.cwd &&
          frontend.exe === fs.realpathSync(spec.executable) &&
          [spec.executable, path.basename(spec.executable)].includes(frontend.command[0]) &&
          JSON.stringify(frontend.command.slice(1)) === JSON.stringify(spec.finalArgs) &&
          fs.readlinkSync('/proc/' + pid + '/ns/net') === life.boot.network,
        'WAIT_QUIESCENCE', 'Registered frontend process differs from the fixed preview');
        if (records.identity) {
          const { ppid, ...processProof } = frontend;
          assert.deepEqual(JSON.parse(records.identity.bytes), { schemaVersion: protocol, side: 'frontend',
            boot: life.boot, process: processProof, port: spec.port }, 'FRONTEND_PID_PROOF_DRIFT');
        }
        const listeners = listenerEvidence(pid, spec.port);
        requireThat(listeners.length === 1 && listeners[0].table === 'tcp' && listeners[0].address === '0100007F:0BB8',
          'WAIT_QUIESCENCE', 'Frontend is not the only loopback listener at the fixed address');
        const verify = () => {
          guard.verify();
          lease?.verify();
          until(profilePath, profileSha);
          life.checkBoot();
          requireThat(!stat(path.join(runtime, 'fams-code-recovery-pending.json')) && !portRows(4001).length,
            'WAIT_QUIESCENCE', 'Existing recovery marker or alternate controller listener');
          assert.deepEqual(life.observe('controller'), controller, 'CONTROLLER_IDENTITY_DRIFT');
          assertProcessIdentity(frontend);
          assert.deepEqual(life.records('frontend'), records, 'FRONTEND_PID_RECORD_DRIFT');
          assert.deepEqual(listenerEvidence(pid, spec.port), listeners, 'FRONTEND_LISTENER_DRIFT');
        };
        verify();
        if (!stat(recovery)) await acl(recovery, true);
        await acl(recovery, false);
        if (request.operation === 'rollback') await acl(path.join(recovery, request.run), false, recovery, request.run);
        const nonce = randomUUID();
        const observation = path.join(recovery, 'observation-frontend-' + request.operation + '-' + request.run +
          (request.operation === 'rollback' ? '-' + nonce : ''));
        await acl(observation, true);
        syncDirectory(recovery);
        durable(path.join(observation, 'request.json'), request);
        durable(path.join(observation, 'code-plan.json'), plan);
        lease = acquireLease(recovery, { pid: process.pid, process: processIdentity(process.pid),
          boot: life.boot, run: request.run, planSha: request.planSha }, nonce);
        verify();
        return { nonce, observation, verify, release() {
          try { lease.release(); } finally { guard.release(); }
        }, persist: value => durable(path.join(observation, 'result.json'), value) };
      } catch (error) {
        for (const cleanup of [() => lease?.release(), () => guard.release()]) {
          try { cleanup(); }
          catch (failure) { (error.secondary ??= []).push(issue(failure)); }
        }
        throw error;
      }
    },
    async served(plan, verify) {
      const { indexSha, staticAssets } = await servedFrontend(plan, verify, true);
      return { status: 'pending', identityVerified: true, assetsVerified: true, indexSha, staticAssets,
        gaps: ['APPROVED_EXISTING_API_HISTORY_RESULT_AND_CANCEL_READBACK_REQUIRED'] };
    },
  };
}

export async function executeMaintenance(input) {
  if (input?.schemaVersion === 'fams.native.maintenance.frontend-request.v1') {
    return executeFrontendBound(input, target, productionFrontendPlatform());
  }
  let result = newResult(null, null, false);
  let guard;
  try {
    const request = validateRequest(input);
    requireThat(sha.test(request.launchProfileSha ?? ''), 'LAUNCH_PROFILE_PENDING',
      'Exact existing protected backend launch profile SHA required');
    const paths = { code: path.join(recovery, request.run), backup: path.join(recovery, request.run + '-backup'),
      observation: path.join(recovery, 'observation-' + request.operation + '-' + request.run +
        (request.operation === 'rollback' ? '-' + randomUUID() : '')) };
    result = newResult(request, paths, false);
    const profile = await nativeProfile(request.lifecycleScopeSha, request.releaseBindingSha);
    if (request.releaseBindingSha && request.operation === 'install') assertCandidates(request, profile.releaseCandidates());
    checkPins(livePins);
    const prepared = request.operation === 'install' ? profile.prepare() : null;
    if (prepared) requireThat(prepared.planSha === request.planSha, 'CAS_CONFLICT', 'Approved code plan SHA drifted');
    const plan = prepared?.plan ?? profile.recoveryPlan(request);
    if (!prepared && !request.releaseBindingSha) checkPins({ ...plan.inputs, ...plan.tools });
    assertReleasePlan(request, plan);
    const safety = await import('./mainline-publication-safety.mjs');
    const servedLifecycle = await import('./mainline-served-lifecycle.mjs');
    const runtime = target + '/.runtime';
    guard = lockLifecycle(runtime);
    const beforeLease = lifeBlock(runtime);
    requireThat(!beforeLease, 'WAIT_QUIESCENCE', beforeLease);
    let ownedLease;
    const fence = () => {
      guard.verify();
      ownedLease?.verify();
      requireThat(!stat(runtime + '/fams-code-recovery-pending.json'), 'ROLLBACK_PENDING', 'Code recovery marker changed');
    };
    const services = productionServices(request, paths.observation, plan, fence);
    const nonce = randomUUID();
    physical(windows, true);
    if (!stat(recovery)) await acl(recovery, true);
    await acl(recovery, false);
    const previousObservation = path.join(recovery, 'observation-install-' + request.run);
    let previousOriginal;
    if (request.operation === 'rollback') {
      await acl(previousObservation, false);
      previousOriginal = JSON.parse(read(path.join(previousObservation, 'original_services.json')));
      requireThat(previousOriginal.planSha === request.planSha &&
        sides.every(side => typeof previousOriginal.running?.[side] === 'boolean') &&
        (!['fams.maintenance.original-services.v2', 'fams.maintenance.original-services.v3'].includes(previousOriginal.schemaVersion) ||
          sides.every(side => typeof previousOriginal.failureRecoveryTarget?.[side] === 'boolean')),
      'ROLLBACK_PENDING', 'Original service evidence unbound');
    }
    await acl(paths.observation, true);
    syncDirectory(recovery);
    const journal = (action, value) => {
      const fixed = ['original_services', 'maintenance_result'].includes(action);
      const name = fixed ? action : action + '-' + randomUUID();
      durable(path.join(paths.observation, name + '.json'), value);
    };
    durable(path.join(paths.observation, 'request.json'), request);
    durable(path.join(paths.observation, 'code-plan.json'), plan);
    const environmentFiles = [
      backendDirectory + '/.env', target + '/frontend/.env', target + '/frontend/.env.local',
      target + '/frontend/.env.production', target + '/frontend/.env.production.local',
    ];
    const observeEnvironment = () => environmentFiles.map(file => stat(file) ? digest(read(file)) : null);
    let environmentIdentity;
    const platform = {
      profile, services, journal, nonce, previousOriginal, synthetic: false, recoveryRoot: paths.code,
      index: plan.rows.find(row => row.path === indexPath),
      backupDirectory: paths.backup,
      acquireLease: () => {
        guard.verify();
        ownedLease = acquireLease(recovery, { pid: process.pid, boot: services.boot,
          process: safety.processIdentity(process.pid), run: request.run, planSha: request.planSha }, nonce);
        return { ...ownedLease, verify: fence };
      },
      verifyTools: () => {
        checkPins(adapterPins);
        checkPins(livePins);
        if (environmentIdentity) {
          until(launchProfile, request.launchProfileSha);
          requireThat(JSON.stringify(observeEnvironment()) === JSON.stringify(environmentIdentity),
            'LAUNCH_PROFILE_PENDING', 'Canonical environment changed after maintenance preflight');
        }
      },
      async preflight() {
        requireThat(!stat(target + '/.runtime/fams-code-recovery-pending.json'), 'ROLLBACK_PENDING',
          'Existing code recovery marker is owned by another operation');
        if (request.operation === 'install') {
          requireThat(!stat(paths.code) && !stat(paths.backup), 'CAS_CONFLICT', 'Recovery or backup run already exists');
        } else {
          requireThat(plan.rows.every(row => expectedCode({ ...plan, rows: [row] }, true) ||
            expectedCode({ ...plan, rows: [row] }, false)),
          'ROLLBACK_PENDING', 'Unknown code drifted before explicit rollback');
        }
        await verifyLaunch(request);
        environmentIdentity = observeEnvironment();
        if (request.legacyControllerHandoff) {
          const resolved = await resolveBackendDatabase(target, cleanEnv());
          requireThat(resolved.database === request.databaseFile, 'WAIT_QUIESCENCE',
            'Controller handoff configuration differs from the approved database identity');
          fence();
        }
      },
      async verifyBootstrap() {
        const item = request.offlineBootstrap;
        fence();
        const backendRows = plan.rows.filter(row => row.side === 'backend');
        requireThat(item && expectedCode({ ...plan, rows: backendRows }, true),
          'WAIT_QUIESCENCE', 'Bootstrap requires the verified original backend bytes');
        until(backendDirectory + '/dist/index.js', item.originalEntrySha);
        requireThat(environmentIdentity[0] === item.backendEnvSha, 'LAUNCH_PROFILE_PENDING',
          'Offline bootstrap backend environment differs from approved identity');
        const resolved = await resolveBackendDatabase(target, cleanEnv());
        requireThat(resolved.database === request.databaseFile, 'WAIT_QUIESCENCE',
          'Offline bootstrap configuration differs from the approved database identity');
        fence();
      },
      backup: directory => makeBackup(directory, request),
      codeMatches: (before, retained) => expectedCode(plan, before, retained),
      served: assertOwners => servedCheck(request, plan, assertOwners, servedLifecycle, paths.observation),
      persist: value => durable(path.join(paths.observation, 'result.json'), value),
    };
    return await executeBound(request, plan, platform, result);
  } catch (error) {
    result.primary = issue(error);
    result.status = result.primary.code;
    result.exitCode = 1;
    return result;
  } finally {
    guard?.release();
  }
}

const recoveryPins = Object.freeze({
  request: ['request.json', 'd8631c714a2e96e5cccf042f3a21d887cad560b53bf9f80fc0e3fd72de0146e7'],
  failure: ['result.json', '8fdace3e9b1b1ccd9f341d28ed11e6de5f08e84f1c07f66d47af181eaddaa2ca'],
  original: ['original_services.json', 'e1f48a5dac92f269ce1aea702575ee35fd695c9553bb591a8e25339777773ff9'],
  launch: ['launch_registered-ad9ed5d5-6c02-41ee-b255-a8317ad74901.json', '0e5fc18c83a3095fefa4c9497327e901b55dc1677cea561f93df72f31add7c2e'],
  launchFailure: ['launch_failure-8a4c217e-422a-4845-9471-f817e855a667.json', '5960a8f1f13b8fbcb9f68861d7ae090024a1ff02b86bef9a99cebf5389f2bdbc'],
  controllerLaunch: ['controller_launch_registered-7c4dd756-b532-400b-8660-22cb3730007d.json', 'b5d96e0bb85640d609e12388848850de7a3f4d491bf032307a70e7a395a2c00f'],
  controllerReady: ['controller_ready-8da90853-fcf7-4055-9884-e40fc3da49ec.json', '39328358909b26be4ecdbebe407c3d93aa35ef8b474783ed47247ba34ec16c8a'],
  backup: ['backup_verified-9c5823f5-fc4d-416f-b55c-dc8c485dcc34.json', '6d9b3ad7acf982a1ca4f9b181f294e6b3ca69c5391ff6b8aa15016e0d828cbfb'],
});
const deadOwnerSha = '3d29612dc90f7d2057c794738460b6ea3d5d9b9e375ad6ada67de9c12f0f6461';
const backupSha = '9ba59438120c209a4338092f6e49cf66a90cdfb94ccfbf2312c67909acdbbdf4';
const recoverySite = target + '/docs/audits/platform-productization-2026-11-21/SC_VITE_CHILD_OWNED_RECOVERY_SITE_20261202.json';
const recoverySiteSha = '8226434175a51841166b44f78af261c10f3815e6194474a5eb632a07e849bc6d';
const helperCommitReceipt = ['efd683447dc004dfbaebd1b23a7b125c9f60c92bb87f9b5d4b30589c968ca19d.effect.json',
  '6124d84a9da1862337e777dead7d5a8c2f4726cce35d0c369741c887633535ba'];
const recoveryDirPattern = /^observation-resume-mainline-live-20261202-[a-f0-9-]{36}$/;
const fileToken = entry => [entry.dev, entry.ino, entry.mode, entry.size, entry.mtimeNs, entry.ctimeNs].map(String);
const processToken = info => info && Object.fromEntries(['pid', 'uid', 'startTime', 'pgid', 'cwd', 'exe', 'command'].map(key => [key, info[key]]));

function pinnedJson(file, expected, limit = 256 * 1024) {
  const bytes = read(file, limit);
  requireThat(digest(bytes) === expected, 'RECOVERY_EVIDENCE_DRIFT', 'Recovery bytes changed: ' + path.basename(file));
  return JSON.parse(bytes);
}

function abandonedLease(folder, expectedSha, request, boot, fence) {
  const filename = path.join(folder, 'owner.json');
  const entry = physical(folder, true);
  const before = read(filename);
  requireThat(digest(before) === expectedSha, 'WAIT_QUIESCENCE', 'Maintenance owner bytes changed');
  const owner = JSON.parse(before);
  requireThat(owner.planSha === request.planSha && owner.run === request.run && Number.isSafeInteger(owner.pid) &&
    owner.pid > 0 && owner.process?.pid === owner.pid && owner.process?.uid === process.getuid() &&
    !stat('/proc/' + owner.pid) && Object.keys(owner.boot ?? {}).length === 2 &&
    owner.boot.bootId === boot.bootId && owner.boot.network === boot.network && id.test(owner.nonce ?? ''),
  'WAIT_QUIESCENCE', 'Maintenance owner is live, foreign, or from a different boot or run');
  let bytes = before;
  let current = fileToken(fs.lstatSync(filename, { bigint: true }));
  const verify = (staged = false) => {
    fence();
    const observed = physical(folder, true);
    const contents = fs.readdirSync(folder).filter(name => name !== 'owner.json');
    requireThat(observed.dev === entry.dev && observed.ino === entry.ino &&
      (contents.length === 0 || (staged && contents.length === 1 &&
        /^owner\.json\.fams-sc-[a-f0-9-]{36}\.tmp$/.test(contents[0]))) && read(filename).equals(bytes),
    'WAIT_QUIESCENCE', 'Maintenance lease directory or owner changed');
    assert.deepEqual(fileToken(fs.lstatSync(filename, { bigint: true })), current, 'MAINTENANCE_LEASE_INODE_DRIFT');
  };
  verify();
  return {
    verify,
    take(commit, journal) {
      verify();
      requireThat(!stat('/proc/' + owner.pid), 'WAIT_QUIESCENCE', 'Original maintenance PID reappeared');
      journal('lease_preimage', { sha256: expectedSha, base64: before.toString('base64') });
      const next = encode({ pid: process.pid, boot, process: processIdentity(process.pid),
        run: request.run, planSha: request.planSha, nonce: randomUUID(), resumedOwnerSha256: expectedSha });
      try {
        commit(filename, next, expectedSha, physical(filename).mode & 0o777, effect => {
          if (effect.ownership === 'committed') {
            bytes = next;
            current = fileToken(fs.lstatSync(filename, { bigint: true }));
          }
          journal('lease_commit_effect', effect);
        }, () => {
          verify(true);
          requireThat(!stat('/proc/' + owner.pid), 'WAIT_QUIESCENCE', 'Original maintenance PID reappeared before takeover');
        });
      } catch (error) {
        try { journal('lease_effect_observed', { candidateOwnerSha256: digest(next) }); }
        catch (secondary) { error.secondary = [...(error.secondary ?? []), issue(secondary)]; }
        throw error;
      }
      verify();
      return digest(next);
    },
    release() {
      verify();
      fs.unlinkSync(filename);
      fs.rmdirSync(folder);
      syncDirectory(path.dirname(folder));
    },
  };
}

async function completeOwnedRecovery(platform, result) {
  let servedStarted = false;
  try {
    const before = await platform.preflight();
    result.services.before = before;
    const leaseOwnerSha256 = platform.take();
    result.services.leaseOwnerSha256 = leaseOwnerSha256;
    result.services.lease = 'PRESERVED_PENDING_RECOVERY';
    if (!platform.checkerOnly) {
      await platform.repair(before);
      await platform.register(before);
    }
    const actual = await platform.ready();
    result.services.after = actual;
    result.code = 'INSTALLED_REPAIR_VERIFIED';
    result.services.status = 'MECHANICAL_RECOVERY_VERIFIED';
    platform.journal('mechanical', { planSha: result.planSha, leaseOwnerSha256, ...actual });
    servedStarted = true;
    const served = await platform.serve(actual);
    result.served = served;
    if (served.realAccount) result.realAccountGaps = served.realAccount.gaps;
    requireThat(served.status !== 'failed', 'SERVED_CHECK_FAILED',
      served.diagnostic ? 'Browser check failed at ' + served.diagnostic.step + ' (' + served.diagnostic.kind + ')' :
        'Browser check cleanup failed');
    requireThat(served.status === 'verified' && served.identityVerified === true && served.api === true &&
      served.interactions === true && served.indexSha === platform.indexSha,
    'SERVED_RECOVERY_PENDING', 'Original scoped served journey remains pending');
    assert.deepEqual(await platform.ready(), actual, 'SERVICE_DRIFT_AFTER_SERVED');
    result.status = 'CODE_INSTALLED_SELF_CHECK_VERIFIED';
    result.exitCode = 0;
    result.services.lease = 'RELEASE_READY';
    platform.journal('result', result);
    platform.release();
    result.services.lease = 'RELEASED';
    platform.journal('lease_released', { planSha: result.planSha, ownerSha256: leaseOwnerSha256 });
    return result;
  } catch (error) {
    result.primary = issue(error);
    if (servedStarted && result.served.status === 'pending' && !['WAIT_QUIESCENCE', 'SERVED_RECOVERY_PENDING'].includes(error.code)) {
      result.served = { status: 'failed', gaps: [result.primary.code] };
    }
    result.status = ['RELEASE_READY', 'RELEASED'].includes(result.services.lease) ? 'FINALIZATION_PENDING' :
      result.served.status === 'failed' ? 'CODE_INSTALLED_SELF_CHECK_FAILED' :
      result.services.status === 'MECHANICAL_RECOVERY_VERIFIED' ? 'CODE_INSTALLED_SELF_CHECK_PENDING' : 'ROLLBACK_PENDING';
    if (result.services.lease === 'RELEASE_READY') result.services.lease = 'RELEASE_UNCONFIRMED';
    result.exitCode = 1;
    try { platform.journal('failure', result); }
    catch (secondary) { result.secondary.push({ action: 'resume_journal', ...issue(secondary) }); }
    return result;
  }
}

export function validateOwnedResumeRequest(input) {
  requireThat(input?.schemaVersion === 'fams.native.maintenance.resume.v1' && input.run === ownedRun &&
    input.planSha === ownedPlan && input.originalRequestSha256 === recoveryPins.request[1] &&
    input.helperSha256 === adapterPins[helperSource] && sha.test(input.ownerSha256 ?? '') &&
    (input.mechanical === undefined ? input.ownerSha256 === deadOwnerSha :
      recoveryDirPattern.test(input.mechanical?.observation ?? '') && sha.test(input.mechanical?.sha256 ?? '')),
  'PREPARED_NOT_AUTHORIZED', 'Exact original run, request, owner and repair identity required');
  return input;
}

export async function resumeOwnedMaintenance(input, { readOnly = false } = {}) {
  const result = newResult({ planSha: ownedPlan }, null, false);
  result.exitCode = 1;
  let guard, lease;
  try {
    validateOwnedResumeRequest(input);
    checkPins(adapterPins);
    checkPins(livePins);
    const runtime = path.join(target, '.runtime');
    guard = lockLifecycle(runtime);
    const code = path.join(recovery, ownedRun);
    const backup = code + '-backup';
    const prior = path.join(recovery, 'observation-install-' + ownedRun);
    const observation = path.join(recovery, 'observation-resume-' + ownedRun + '-' + randomUUID());
    result.recovery = { code, backup, observation };
    await acl(recovery, false);
    for (const dir of [code, prior, backup]) await acl(dir, false, recovery, dir === code);
    const evidence = Object.fromEntries(Object.entries(recoveryPins).map(([key, [name, pin]]) =>
      [key, pinnedJson(path.join(prior, name), pin)]));
    const request = validateRequest(evidence.request);
    const plan = pinnedJson(path.join(code, 'plan.json'), ownedPlan);
    until(path.join(prior, 'code-plan.json'), ownedPlan);
    const site = pinnedJson(recoverySite, recoverySiteSha);
    requireThat(request.run === ownedRun && request.planSha === ownedPlan && request.scope.servedReads === true &&
      plan.target === target && plan.rows.length === 98 && site.planSha === ownedPlan &&
      evidence.failure.status === 'ROLLBACK_PENDING' && evidence.failure.services.lease === 'PRESERVED_PENDING_RECOVERY' &&
      evidence.original.planSha === ownedPlan && evidence.original.afterHandoff?.verified === true &&
      evidence.failure.recovery.code === code && evidence.failure.recovery.backup === backup && evidence.failure.recovery.observation === prior,
    'RECOVERY_EVIDENCE_DRIFT', 'Original installed run and failure evidence are not bound');
    checkPins({ ...plan.inputs, ...plan.tools });
    assert.deepEqual(evidence.backup, evidence.failure.backup);
    requireThat(evidence.backup.verified && evidence.backup.sha256 === backupSha && evidence.backup.destination === backup &&
      path.dirname(evidence.backup.manifestPath) === backup, 'BACKUP_FAILED', 'Original verified backup receipt unavailable');
    const manifest = JSON.parse(read(evidence.backup.manifestPath));
    requireThat(manifest.sha256 === backupSha && manifest.databasePath === request.databaseFile &&
      manifest.backupSizeBytes === 5001125888 && path.dirname(manifest.backupPath) === backup &&
      physical(manifest.backupPath).size === manifest.backupSizeBytes,
    'BACKUP_FAILED', 'Backup metadata or existing recovery file differs from original verified receipt');
    result.backup = { ...evidence.backup, reused: true, rehashed: false };
    const frontend = evidence.launch.identity;
    const failedFrontend = evidence.failure.services.effects.find(effect => effect.side === 'frontend' && effect.phase === 'candidate' &&
      effect.action === 'launch' && effect.cleanup === 'pending');
    const backend = evidence.failure.services.effects.find(effect => effect.side === 'backend' && effect.phase === 'candidate' &&
      effect.action === 'launch' && effect.handoff === 'verified')?.identity;
    const oldController = evidence.controllerReady.identity;
    assert.deepEqual(frontend, failedFrontend?.spawnIdentity, 'FRONTEND_SPAWN_RECEIPT_DRIFT');
    assert.deepEqual(frontend, evidence.launchFailure.operation.spawnIdentity, 'FRONTEND_FAILURE_JOURNAL_DRIFT');
    assert.deepEqual(oldController.info, evidence.controllerLaunch.identity, 'CONTROLLER_SPAWN_RECEIPT_DRIFT');
    requireThat(evidence.launch.side === 'frontend' && evidence.launch.phase === 'candidate' && backend?.info &&
      evidence.launchFailure.operation.reason === 'Unknown launch group member', 'RECOVERY_EVIDENCE_DRIFT', 'Unexpected original failure');
    const port = controllerPort(request.controllerPort);
    const life = normalRuntime(target, { port, env: cleanEnv() });
    assert.deepEqual(evidence.original.boot, life.boot, 'RECOVERY_BOOT_DRIFT');
    const lockFence = () => {
      guard.verify();
      life.checkBoot();
      requireThat(!stat(path.join(runtime, 'fams-code-recovery-pending.json')) && (port === 4001 || !portRows(4001).length),
        'WAIT_QUIESCENCE', 'Code recovery marker or alternate controller listener is present');
    };
    lease = abandonedLease(path.join(recovery, '.maintenance-lease'), input.ownerSha256, request, life.boot, lockFence);
    result.services.lease = 'PRESERVED_PENDING_RECOVERY';
    const oldSource = {
      controller: plan.rows.find(row => row.path === controllerPath).next.sha256,
      coordination: plan.rows.find(row => row.path === helperPath).next.sha256,
      safety: plan.rows.find(row => row.path === 'scripts/mainline-publication-safety.mjs').next.sha256,
    };
    const helper = path.join(target, helperPath);
    const installedHelper = pinnedJson(path.join(code, 'events', helperCommitReceipt[0]), helperCommitReceipt[1]);
    requireThat(installedHelper.planSha === ownedPlan && installedHelper.path === helperPath &&
      installedHelper.ownership === 'committed' && installedHelper.sha256 === oldSource.coordination,
    'RECOVERY_EVIDENCE_DRIFT', 'Original helper commit receipt is unbound');
    const repairBytes = read(helperSource);
    requireThat(digest(repairBytes) === input.helperSha256, 'TOOL_DRIFT', 'Repair helper bytes changed');
    const priorFrontend = evidence.original.afterHandoff.pidRecords.frontend;
    let priorMechanical;
    let repairedHelper;
    if (input.mechanical) {
      const previousPath = path.join(recovery, input.mechanical.observation);
      await acl(previousPath, false);
      priorMechanical = pinnedJson(path.join(previousPath, 'mechanical.json'), input.mechanical.sha256);
      requireThat(priorMechanical.planSha === ownedPlan && priorMechanical.leaseOwnerSha256 === input.ownerSha256 &&
        priorMechanical.repairSha256 === input.helperSha256, 'RECOVERY_EVIDENCE_DRIFT', 'Previous mechanical recovery is unbound');
      repairedHelper = priorMechanical.helperFile;
    }
    const checkCode = repaired => {
      assert.equal(site.rows.length, plan.rows.length);
      for (const [index, row] of plan.rows.entries()) {
        const seen = site.rows[index];
        const filename = path.join(target, row.path);
        const repair = repaired && row.path === helperPath;
        if (row.path === helperPath) {
          const entry = fs.lstatSync(filename, { bigint: true });
          if (repair) assert.deepEqual(fileToken(entry), repairedHelper, 'REPAIRED_HELPER_INODE_DRIFT');
          else requireThat(String(entry.ino) === installedHelper.identity.ino && String(entry.dev) === installedHelper.identity.dev,
            'CAS_CONFLICT', 'Installed helper inode differs from the original commit');
        }
        requireThat(seen.path === row.path && seen.sha256 === row.next.sha256 && seen.bytes === row.next.bytes &&
          seen.matchesNext === true && (physical(filename).mode & 0o777) === seen.mode,
        'CAS_CONFLICT', 'Installed code mode or site row differs: ' + row.path);
        const bytes = read(filename, 32 * 1024 * 1024);
        requireThat(bytes.length === (repair ? repairBytes.length : row.next.bytes) &&
          digest(bytes) === (repair ? input.helperSha256 : row.next.sha256),
        'CAS_CONFLICT', 'Installed code differs: ' + row.path);
      }
    };
    let configured;
    const checkHealth = async () => {
      lease.verify();
      assert.deepEqual(life.observe('backend'), backend, 'RECOVERY_BACKEND_CUSTODY_DRIFT');
      const health = await life.checkReady('backend', backend, request.databaseFile);
      requireThat(health.busy === false, 'WAIT_QUIESCENCE', 'FAMS Operations or schedulers are active');
      assert.deepEqual(life.observe('backend'), backend, 'RECOVERY_BACKEND_CUSTODY_DRIFT');
      assert.deepEqual(await resolveBackendDatabase(target, cleanEnv()), configured, 'RECOVERY_DATABASE_CONFIG_DRIFT');
    };
    const checkFrontend = async () => {
      const index = plan.rows.find(row => row.path === indexPath);
      const reply = await response(webOrigin + '/', { cache: 'no-store' });
      requireThat(reply.ok && digest(reply.bytes) === index.next.sha256, 'WAIT_QUIESCENCE', 'Installed frontend index not ready');
    };
    const checkSpawn = () => {
      lease.verify();
      const seen = life.observe('frontend', { allowUnregistered: true });
      assert.deepEqual(seen?.info, frontend, 'ORIGINAL_FRONTEND_SPAWN_DRIFT');
      assert.deepEqual(life.records('frontend'), priorFrontend, 'ORIGINAL_FRONTEND_PID_CAS_DRIFT');
      return seen;
    };
    if (!readOnly) await acl(observation, true);
    const journal = (name, value) => durable(path.join(observation, name + '.json'), value);
    const executor = source + '/execute-mainline-publication.mjs';
    until(executor, plan.tools[executor]);
    const { commitTracked } = await import(pathToFileURL(executor).href);
    const servedLifecycle = await import('./mainline-served-lifecycle.mjs');
    const ready = async () => {
      checkCode(true);
      await checkHealth();
      const actual = { repairSha256: input.helperSha256, boot: life.boot, backend: life.observe('backend'),
        helperFile: repairedHelper,
        controller: await life.controller(), frontend: life.observe('frontend'),
        records: Object.fromEntries(['backend', 'controller', 'frontend'].map(side => [side, life.records(side)])) };
      assert.deepEqual(actual.frontend?.info, frontend, 'RECOVERY_FRONTEND_CUSTODY_DRIFT');
      requireThat(actual.controller && actual.controller.info.pid !== oldController.info.pid,
        'WAIT_QUIESCENCE', 'Repair controller did not load the new helper');
      return actual;
    };
    const platform = {
      checkerOnly: Boolean(priorMechanical), journal, indexSha: plan.rows.find(row => row.path === indexPath).next.sha256,
      async preflight() {
        checkCode(Boolean(priorMechanical));
        await verifyLaunch(request);
        configured = await resolveBackendDatabase(target, cleanEnv());
        requireThat(configured.database === request.databaseFile, 'WAIT_QUIESCENCE', 'Resolved database differs from original approval');
        await checkHealth();
        await checkFrontend();
        if (priorMechanical) {
          const { planSha, leaseOwnerSha256, ...expected } = priorMechanical;
          const actual = await ready();
          assert.deepEqual(actual, expected, 'PREVIOUS_MECHANICAL_RECOVERY_DRIFT');
          return actual;
        }
        const exact = life.observe('controller');
        assert.deepEqual(exact, oldController, 'ORIGINAL_CONTROLLER_CUSTODY_DRIFT');
        await verifyControllerProtocol(port, life.boot, exact, oldSource);
        const controllerPid = life.records('controller');
        requireThat(controllerPid.identity && !controllerPid.stopping && life.records('backend').identity,
          'WAIT_QUIESCENCE', 'Previously completed service PID handoff evidence is missing');
        return { backend, controller: exact, controllerPid, frontend: checkSpawn(), frontendPidPreimage: priorFrontend };
      },
      take() { return lease.take(commitTracked, journal); },
      async repair(before) {
        assert.deepEqual(life.records('controller'), before.controllerPid, 'ORIGINAL_CONTROLLER_PID_CAS_DRIFT');
        journal('controller_stop_intent', { process: before.controller });
        await life.stop('controller', before.controller, lease.verify, 20_000, async () => {
          await checkHealth();
          checkSpawn();
          await verifyControllerProtocol(port, life.boot, before.controller, oldSource);
        });
        journal('controller_stopped', { process: before.controller });
        await checkHealth();
        const previous = read(helper);
        const mode = physical(helper).mode & 0o777;
        journal('helper_repair_intent', { path: helperPath, previous: digest(previous), next: input.helperSha256,
          preimageBase64: previous.toString('base64'), mode });
        commitTracked(helper, repairBytes, oldSource.coordination, mode, effect => {
          if (effect.ownership === 'committed') repairedHelper = fileToken(fs.lstatSync(helper, { bigint: true }));
          journal('helper_repair_effect', { ...effect, file: repairedHelper ?? null });
        }, () => {
          lease.verify();
          checkSpawn();
          checkCode(false);
        });
        checkCode(true);
        await checkHealth();
        await life.launch('controller', { fence: lease.verify, timeout: 15_000,
          log: path.join(observation, 'controller.log'),
          registered: identity => journal('controller_launch_registered', identity),
          effect: effect => durable(path.join(observation, 'controller-effect-' + randomUUID() + '.json'), effect) });
      },
      async register() {
        await checkHealth();
        await life.resumeFrontend({ spawn: frontend, boot: evidence.original.boot, previous: priorFrontend,
          fence: lease.verify, checkReady: checkFrontend,
          effect: effect => durable(path.join(observation, 'frontend-effect-' + randomUUID() + '.json'), effect) });
      },
      ready,
      async serve(actual) {
        return servedCheck(request, plan, () => {
          lease.verify();
          for (const side of ['frontend', 'backend', 'controller']) {
            assert.deepEqual(life.observe(side), actual[side], 'RECOVERY_SERVED_OWNER_DRIFT:' + side);
            assert.deepEqual(life.records(side), actual.records[side], 'RECOVERY_SERVED_PID_DRIFT:' + side);
          }
        }, servedLifecycle, observation);
      },
      release: lease.release,
    };
    if (readOnly) {
      result.services.before = await platform.preflight();
      result.status = 'READONLY_BINDINGS_VERIFIED_ENTRY_STILL_UNEXECUTED';
      result.code = 'NOT_STARTED';
      result.readOnlyPreflight = true;
      result.exitCode = 0;
      return result;
    }
    return await completeOwnedRecovery(platform, result);
  } catch (error) {
    result.primary = issue(error);
    result.status = error.code === 'PREPARED_NOT_AUTHORIZED' ? error.code : 'ROLLBACK_PENDING';
    return result;
  } finally { guard?.release(); }
}

export async function controlPrivateDirectory(folder) {
  requireThat(path.dirname(folder) === controls && /^control-[a-zA-Z0-9-]+$/.test(path.basename(folder)),
    'CONTROL_DIRECTORY_REQUIRED', 'Windows exclusive controls directory required');
  physical(controls, true);
  await acl(folder, true, controls);
  await acl(folder, false, controls);
}

export function controlCloseServiceLog(folder, fd, secondary, close) {
  controlDirectory(folder);
  closeServiceLog(fd, 'frontend', secondary, close);
}

export function controlLease(folder, identity, nonce) {
  controlDirectory(folder);
  return acquireLease(folder, identity, nonce);
}

export function controlAbandonedLease(folder, ownerSha256, request, boot, fence) {
  controlDirectory(folder);
  return abandonedLease(path.join(folder, '.maintenance-lease'), ownerSha256, request, boot, fence);
}

export function controlCompleteOwnedRecovery(folder, platform) {
  if (process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1' && path.dirname(folder) === '/work' &&
      /^control-[a-zA-Z0-9-]+$/.test(path.basename(folder))) physical(folder, true);
  else controlDirectory(folder);
  return completeOwnedRecovery(platform, newResult({ planSha: ownedPlan }, { observation: folder }, true));
}

export function controlLegacyController(folder, { port, oldSha, authorized, fence, legacyPorts = [] }) {
  controlDirectory(folder);
  requireThat([port, ...legacyPorts].every(value => Number.isSafeInteger(value) && value > 1024 &&
    value <= 65535 && ![3000, 4000, 4001, 4011, 5173].includes(value)),
  'CONTROL_SCOPE', 'Only disposable controller listener ports allowed');
  const root = path.join(folder, 'target');
  physical(root, true);
  const life = normalRuntime(root, { port, env: cleanEnv(), legacyPorts });
  return { ...controllerServices(life, root, folder, fence, { authorized, oldSha, legacyPorts }), life };
}

function controlDirectory(folder) {
  requireThat(path.dirname(folder) === controls && /^control-[a-zA-Z0-9-]+$/.test(path.basename(folder)),
    'CONTROL_DIRECTORY_REQUIRED', 'Windows exclusive controls directory required');
  physical(folder, true);
}

export function controlMaintenance(folder, request, plan, platform) {
  controlDirectory(folder);
  requireThat(platform.synthetic === true && plan.target === path.join(folder, 'target') &&
    platform.recoveryRoot === path.join(folder, request.run) && platform.backupDirectory === path.join(folder, request.run + '-backup'),
  'CONTROL_SCOPE', 'Test doubles must be confined to the disposable controls directory');
  const result = newResult(request, { code: platform.recoveryRoot, backup: platform.backupDirectory, observation: folder }, true);
  if (platform.secondary) result.secondary = platform.secondary;
  return executeBound(request, plan, platform, result);
}

export function controlFrontendMaintenance(folder, request, platform) {
  const control = '/mnt/c/Users/Administrator/AppData/Local/FAMS/normal-lifecycle-controls-20261202/codex-fix/live-handoff';
  requireThat(path.dirname(folder) === control && /^control-[A-Za-z0-9]+$/.test(path.basename(folder)) &&
    platform.synthetic === true, 'CONTROL_SCOPE', 'Exclusive frontend publication fixture required');
  physical(folder, true);
  return executeFrontendBound(request, path.join(folder, 'target'), {
    synthetic: true, profile: platform.profile, acquireWriter: platform.acquireWriter, served: platform.served,
    recoveryRoot: input => path.join(folder, 'recovery', input.run),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  let received;
  try {
    if (process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--metadata')) {
      received = await metadata();
    } else if (process.argv.length === 4 && process.argv[2] === '--execute') {
      const request = JSON.parse(read(path.resolve(process.argv[3])));
      received = await executeMaintenance(request);
    } else if (process.argv.length === 4 && process.argv[2] === '--resume') {
      received = await resumeOwnedMaintenance(JSON.parse(read(path.resolve(process.argv[3]))));
    } else if (process.argv.length === 4 && process.argv[2] === '--resume-preflight') {
      received = await resumeOwnedMaintenance(JSON.parse(read(path.resolve(process.argv[3]))), { readOnly: true });
    } else {
      throw problem('PREPARED_NOT_AUTHORIZED', 'Use --metadata, --execute, or --resume with an exact structured request file');
    }
  } catch (error) {
    received = newResult(null, null, false);
    received.status = error.code ?? 'FAILED';
    received.primary = issue(error);
    received.exitCode = 1;
  }
  process.exitCode = received.exitCode ?? 0;
  const output = process.exitCode === 0 ? process.stdout : process.stderr;
  output.on('error', error => {
    process.exitCode = 1;
    // The in-memory state is already final and the private result is the durable fallback.
    if (output === process.stdout) process.stderr.write(JSON.stringify({
      ...received, status: 'FINALIZATION_PENDING', operationStatus: received.status, exitCode: 1,
      secondary: [...(received.secondary ?? []), { action: 'process_output', ...issue(error) }],
    }) + '\n');
  });
  output.write(JSON.stringify(received, null, 2) + '\n');
}
