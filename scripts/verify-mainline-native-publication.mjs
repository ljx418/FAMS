import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { frontendPublication, nativePublication, syntheticPublication } from './mainline-native-publication.mjs';
import { controlFrontendMaintenance } from './mainline-native-maintenance.mjs';

const controls = '/mnt/c/Users/Administrator/AppData/Local/FAMS/normal-lifecycle-controls-20261202/codex-fix/live-handoff';
const scopeFile = 'SC_NATIVE_PUBLICATION_FILE_SCOPE_20261202.json';
const target = '/mnt/c/workspace/financial-asset-manager';
const scopePath = target + '/docs/audits/platform-productization-2026-11-21/' + scopeFile;
const candidateBase = '/mnt/c/Users/Administrator/AppData/Local/FAMS/native-candidates';
const manifest = 'native-candidate-manifest.json';
const releaseFile = 'SF_WORKFLOW_PUBLICATION_BINDING_20261203.json';
const frontendReleaseFile = 'SF_FRONTEND_RESULT_BINDING_20261203.json';
const twoPageReleaseFile = 'SF_TWO_PAGE_FRONTEND_BINDING_20261203.json';
const followupReleaseFile = 'SF_FOLLOWUP_FRONTEND_BINDING_20270104.json';
const oldFrontendProfile = 'e5a56676c0bc5ca80029c968661a5cfec3c226fd4e3c4c36f9b930456e7efc3c';
const oldFullProfile = '132385914ca14099180a90dfe887b9211b4c384b8ea3a85bb98b80e0ae17aa75';
const acceptanceFile = 'synthetic-release-acceptance.json';
const releaseScopeFile = 'synthetic-release-scope.json';
const calendar = 'backend/config/asset-strategies/cn-market-closures.json';
const boundBackend = 'backend/dist/routes/unit.js';
const backend = 'fams-sb-transition-844';
const frontend = 'fams-mainline-integration-077';
const index = 'frontend/dist/index.html';
const firstBackend = 'backend/dist/platform/unit-00.js';
const newBackend = 'backend/dist/platform/unit-01.js';
const firstAsset = 'frontend/dist/assets/unit-00-HASHabcd.js';
const unlistedAsset = 'frontend/dist/assets/old-SAVEDxyz.js';
const adapter = 'backend/scripts/research/qqq-research/app_integration/accepted-app-adapter.mjs';
const excluded = [adapter, 'backend/prisma/schema.prisma', 'backend/dist/mcp/portfolioStdio.js',
  'backend/dist/index.js', 'scripts/fams-service-controller.mjs', 'frontend/src/qqq-six-chart/main.tsx', unlistedAsset];
const json = value => Buffer.from(JSON.stringify(value));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');
const pin = bytes => ({ bytes: bytes.length, sha256: digest(bytes) });
const lifecycleFiles = ['scripts/mainline-publication-safety.mjs', 'scripts/fams-lifecycle-coordination.mjs',
  'scripts/fams-service-controller.mjs', 'scripts/start-fams.sh'];
const lifecycleToolFiles = ['scripts/mainline-native-publication.mjs', 'scripts/mainline-native-maintenance.mjs',
  'scripts/verify-mainline-native-publication.mjs', 'scripts/verify-mainline-native-maintenance.mjs',
  'scripts/verify-fams-lifecycle-coordination.mjs'];

function write(file, bytes, mode = 0o644) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, bytes, { mode });
}

function control(name, run) {
  test(name, async () => {
    assert.equal(fs.realpathSync(path.dirname(controls)), path.dirname(controls));
    try { fs.mkdirSync(controls, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    assert(fs.lstatSync(controls).isDirectory() && fs.realpathSync(controls) === controls);
    const root = fs.mkdtempSync(controls + '/control-');
    try {
      await run(fixture(root));
      fs.rmSync(root, { recursive: true });
      assert(!fs.existsSync(root));
    } catch (error) {
      console.error('Failure evidence preserved: ' + root);
      throw error;
    }
  });
}

function fixture(root) {
  const deployed = path.join(root, 'target');
  const candidates = path.join(root, 'candidates');
  const scope = {
    schemaVersion: 'fams.native.publication.file-scope.v1', notAnExecutionApproval: true,
    targetRoot: deployed + '/', counts: { backend: 30, frontend: 64 },
    backend: [], frontend: [],
  };
  const documents = {};
  const number = index => String(index).padStart(2, '0');
  const unchanged = new Set();
  const order = [];
  for (const [side, jobId, count, mode] of [
    ['backend', backend, 30, 'native-package'], ['frontend', frontend, 64, 'preheat-package'],
  ]) {
    const files = [];
    documents[side] = { schemaVersion: 'fams.native-candidate.v1', mode, jobId, files, financialInputMapping: false, realInputs: [] };
    for (let i = 0; i < count; i++) {
      const relative = side === 'backend' ? 'backend/dist/platform/unit-' + number(i) + '.js' :
        i === count - 1 ? index : 'frontend/dist/assets/unit-' + number(i) + '-HASHabcd.js';
      const source = path.join(candidates, jobId, relative);
      const filename = path.join(deployed, relative);
      const previous = relative === firstBackend || relative === index || i >= 2 ? Buffer.from('old ' + relative) : null;
      const next = i >= 2 && relative !== index ? previous : Buffer.from('new ' + relative);
      if (next === previous) unchanged.add(relative);
      if (previous) write(filename, previous);
      write(source, next);
      files.push({ path: relative, ...pin(next) });
      const row = { path: relative, source, next: pin(next) };
      if (side === 'backend') row.status = previous ? 'different' : 'missing';
      if (side === 'frontend' || previous) row.previous = previous ? pin(previous) : null;
      scope[side].push(row);
    }
  }
  for (const name of excluded) write(path.join(deployed, name), 'excluded ' + name);
  fs.mkdirSync(path.join(root, 'recovery'));
  const file = name => path.join(deployed, name);
  const source = name => path.join(candidates, name.startsWith('backend') ? backend : frontend, name);
  function profile(lifecycle) {
    const pins = { scope: digest(json(scope)) };
    write(path.join(root, scopeFile), json(scope));
    for (const [side, document] of Object.entries(documents)) {
      const bytes = json(document);
      write(path.join(candidates, document.jobId, manifest), bytes);
      pins[side] = digest(bytes);
    }
    if (lifecycle) {
      const bytes = json(lifecycle);
      write(path.join(root, 'SC_NORMAL_LIFECYCLE_FILE_SCOPE_LIVE_HANDOFF_20261202.json'), bytes);
      pins.lifecycle = digest(bytes);
    }
    return syntheticPublication(root, pins);
  }
  function lifecycle() {
    const sourceRoot = path.join(root, 'lifecycle-source');
    const rows = lifecycleFiles.map((name, i) => {
      const bytes = i === 0 ? fs.readFileSync(new URL('./mainline-publication-safety.mjs', import.meta.url)) :
        Buffer.from('lifecycle next ' + name);
      const origin = path.join(sourceRoot, name);
      write(origin, bytes);
      if (i === 3) write(file(name), 'lifecycle previous ' + name);
      const existing = fs.existsSync(file(name));
      const mode = existing ? fs.statSync(file(name)).mode & 0o777 : 0o644;
      return { path: name, previous: existing ? { ...pin(fs.readFileSync(file(name))), mode } : null,
        source: origin, next: pin(bytes), mode };
    });
    const tools = Object.fromEntries(lifecycleToolFiles.map(name => {
      const bytes = Buffer.from('fixture ' + name);
      write(path.join(sourceRoot, name), bytes);
      return [name, pin(bytes)];
    }));
    return { schemaVersion: 'fams.native.publication.lifecycle-scope.v1', notAnExecutionApproval: true,
      targetRoot: deployed + '/', productScope: { path: path.join(root, scopeFile), sha256: digest(json(scope)), rows: 94 },
      sourceRoot, tools, rows };
  }
  function hooks(overrides = {}) {
    const base = (context, phase, fields) => {
      assert(context.synthetic && context.target === deployed);
      order.push(phase);
      return { receiptId: 'anonymous-synthetic', planSha: context.planSha, target: context.target, synthetic: true, ...fields };
    };
    return {
      bindApproval: (context, operation) => base(context, 'approval:' + operation, { operation, codeRollback: true }),
      checkQuiescence: (context, phase) => base(context, 'quiescence:' + phase, {
        activeTasks: 0, quiescent: true, stopRequired: phase !== 'before-backup',
      }),
      createConsistentBackup: context => base(context, 'backup', {
        consistent: true, recoverable: true, useCase: 'SqliteBackupService', exclusiveDestination: true,
        destination: context.backupDirectory,
      }),
      verifyMaintenanceWriter: (context, phase) => base(context, 'writer:' + phase, {
        exclusive: true, identityVerified: true, privateRecoveryVerified: true,
      }),
      stopGracefully: (context, phase) => base(context, 'stop:' + phase, {
        stopped: true, identityVerified: true, forceUsed: false,
      }),
      assertCommitFence: (context, phase) => base(context, 'fence:' + phase, {
        exclusive: true, identityVerified: true, activeTasks: 0, quiescent: true, stopped: true,
      }),
      startControlled: context => base(context, 'start', { started: true, identityVerified: true }),
      verifyServed: context => base(context, 'served', {
        status: 'verified', identityVerified: true, indexSha: scope.frontend.at(-1).next.sha256,
        api: true, interactions: true,
      }),
      ...overrides,
    };
  }
  return { root, scope, documents, deployed, file, source, profile, hooks, order, unchanged, lifecycle };
}

function original(fix, relative) {
  return 'old ' + relative;
}
function contents(fix, relative) {
  return fs.readFileSync(fix.file(relative), 'utf8');
}
function absent(fix, relative) {
  assert(!fs.existsSync(fix.file(relative)), relative);
}

function checkRollback(fix) {
  assert.equal(contents(fix, firstBackend), original(fix, firstBackend));
  assert.equal(contents(fix, index), original(fix, index));
  absent(fix, newBackend);
  assert.equal(contents(fix, firstAsset), 'new ' + firstAsset);
  for (const name of excluded) assert.equal(contents(fix, name), 'excluded ' + name);
}

function releaseFixture(fix, frontendOnly = false, named = undefined) {
  const { root, deployed } = fix;
  const keptAsset = 'frontend/dist/assets/kept-HASHabcd.js';
  const basePath = path.join(root, 'candidates');
  const releasePath = path.join(root, frontendOnly ? named?.file ?? frontendReleaseFile : releaseFile);
  const acceptancePath = path.join(root, acceptanceFile);
  const scopePath = path.join(root, releaseScopeFile);
  const scope = { schemaVersion: 'fams.native.publication.file-scope.v1', notAnExecutionApproval: true,
    targetRoot: deployed + '/', counts: { backend: 2, frontend: 3 }, backend: [], frontend: [] };
  const documents = {};
  const binding = {
    schemaVersion: 'fams.native.publication.release-binding.v1', target: deployed, notAnExecutionApproval: true,
    candidates: {}, baseline: {}, allowlist: { backend: [calendar, boundBackend], frontend: [firstAsset, keptAsset, index] },
    scope: { file: releaseScopeFile, sha256: '' }, acceptance: { status: 'accepted', references: [] },
  };
  const pairs = [
    ['backend', 'fams-sb-transition-840', 'fams-sb-transition-850', 'native-package'],
    ['frontend', named?.before ?? frontend, named?.after ?? 'fams-mainline-integration-086', 'preheat-package'],
  ];
  if (frontendOnly) {
    delete scope.backend;
    delete scope.counts.backend;
    delete binding.allowlist.backend;
    scope.components = binding.components = ['frontend'];
    binding.processActions = 'none';
    const reviewed = Buffer.from('synthetic frontend code review');
    binding.source = { engineeringSourceSha256: digest('synthetic frontend code'),
      independentReview: { file: 'fixture-review.md', sha256: digest(reviewed) } };
    write(path.join(root, binding.source.independentReview.file), reviewed);
  }
  for (const [side, before, after, mode] of frontendOnly ? pairs.slice(1) : pairs) {
    const manifestFor = jobId => ({
      schemaVersion: 'fams.native-candidate.v1', mode, jobId, financialInputMapping: false, realInputs: [], files: [],
    });
    const baseline = manifestFor(before);
    const candidate = manifestFor(after);
    if (side === 'backend') candidate.mode = 'workflow-package';
    if (side === 'frontend') {
      candidate.files.push({ path: 'frontend/package.fixture.json', ...pin(Buffer.from('outside dist')) });
    }
    documents[side] = { baseline, candidate };
    for (const name of binding.allowlist[side]) {
      const missing = name === calendar || name === firstAsset;
      const previous = missing ? null : Buffer.from(original(fix, name));
      const next = name === keptAsset ? previous : Buffer.from('bound ' + name);
      const source = path.join(basePath, after, name);
      if (previous) {
        write(fix.file(name), previous);
        baseline.files.push({ path: name, ...pin(previous) });
      }
      write(source, next);
      candidate.files.push({ path: name, ...pin(next) });
      scope[side].push({ path: name, source, previous: previous && pin(previous), next: pin(next),
        ...(side === 'backend' && { status: missing ? 'missing' : 'different' }) });
    }
  }
  const acceptance = { schemaVersion: 'fams.native.publication.release-acceptance.v1', status: 'accepted',
    target: deployed, synthetic: true, candidates: binding.candidates, scope: binding.scope,
    ...(frontendOnly && { components: ['frontend'], source: structuredClone(binding.source) }),
    ...(named && { baseline: {} }) };
  function profile(edit = () => {}) {
    for (const [side, pair] of Object.entries(documents)) {
      for (const [key, group] of [['baseline', 'baseline'], ['candidate', 'candidates']]) {
        const { jobId, mode, files } = pair[key];
        const bytes = json(pair[key]);
        write(path.join(basePath, jobId, manifest), bytes);
        binding[group][side] = { jobId, mode, manifestSha: digest(bytes), count: files.length };
      }
    }
    if (named) acceptance.baseline = structuredClone(binding.baseline);
    binding.scope.sha256 = digest(json(scope));
    edit(binding);
    if (binding.acceptance.status === 'accepted') binding.acceptance.references = [{ file: acceptanceFile, sha256: digest(json(acceptance)) }];
    write(scopePath, json(scope));
    write(acceptancePath, json(acceptance));
    const bytes = json(binding);
    write(releasePath, bytes);
    return syntheticPublication(root, { [frontendOnly ? 'frontendRelease' : 'release']: digest(bytes),
      ...(named && { frontendReleaseFile: named.file }) });
  }
  const hooks = overrides => {
    const base = fix.hooks({
      verifyServed: context => ({ receiptId: 'fixture', target: deployed, planSha: context.planSha,
        synthetic: true, status: 'verified', identityVerified: true, indexSha: scope.frontend.at(-1).next.sha256,
        api: true, interactions: true }),
      ...overrides,
    });
    if (frontendOnly) {
      const forbidden = () => assert.fail('Frontend-only profile called a service, task or database hook');
      const writer = base.verifyMaintenanceWriter;
      const fence = base.assertCommitFence;
      const served = base.verifyServed;
      Object.assign(base, {
        checkQuiescence: forbidden, createConsistentBackup: forbidden, stopGracefully: forbidden, startControlled: forbidden,
        verifyMaintenanceWriter: (...args) => ({ ...writer(...args), controllerCooperative: true }),
        assertCommitFence: (...args) => ({ ...fence(...args), frontendStable: true, controllerCooperative: true }),
        verifyServed: (...args) => ({ ...served(...args), assetsVerified: true, history: true, results: true, cancel: true }),
        ...overrides,
      });
    }
    return Object.fromEntries(Object.entries(base).map(([name, hook]) => [name, (...args) => {
      const value = hook(...args);
      return { releaseBindingSha: args[0].releaseBindingSha, component: args[0].component,
        processActions: args[0].processActions, ...value };
    }]));
  };
  return { binding, documents, scope, acceptance, profile, hooks, keptAsset, releasePath, acceptancePath, scopePath };
}

const namedTwoPage = { file: twoPageReleaseFile, before: 'fams-mainline-integration-086',
  after: 'fams-mainline-integration-088' };
const namedFollowup = { file: followupReleaseFile, before: 'fams-mainline-integration-098',
  after: 'fams-mainline-integration-099' };

function checkRecoveryProfile(fix, profile, plan, run, prior) {
  const recoveryFile = path.join(fix.root, 'recovery', run, 'plan.json');
  const originalPlan = fs.readFileSync(recoveryFile);
  try {
    if (prior) {
      const historical = { ...plan, profileSha: prior };
      const bytes = json(historical);
      write(recoveryFile, bytes);
      assert.deepEqual(profile.recoveryPlan({ planSha: digest(bytes), run }), historical);
    }
    const unknown = json({ ...plan, profileSha: digest('unknown profile') });
    write(recoveryFile, unknown);
    assert.throws(() => profile.recoveryPlan({ planSha: digest(unknown), run }), { code: 'CAS_CONFLICT' });
  } finally {
    write(recoveryFile, originalPlan);
  }
}

async function checkFrontendRoundTrip(fix, named) {
  const release = releaseFixture(fix, true, named);
  const profile = release.profile();
  const { plan, planSha } = profile.prepare();
  assert.deepEqual(plan.components, ['frontend']);
  assert.equal(plan.processActions, 'none');
  assert.deepEqual(plan.rows.map(row => row.path), [release.keptAsset, firstAsset, index]);
  assert(!Object.keys(plan.inputs).some(file => file.includes('/fams-sb-transition-')));
  const calls = [];
  const run = 'frontend-component';
  const request = {
    schemaVersion: 'fams.native.maintenance.frontend-request.v1', target: fix.deployed, planSha, run,
    releaseBindingSha: plan.releaseBinding.sha256, candidates: { frontend: release.binding.candidates.frontend },
    authorization: { reference: 'synthetic 669 frontend operation', approvedBy: 'fixture', approvedAt: '2026-12-03T00:00:00Z',
      planSha, releaseBindingSha: plan.releaseBinding.sha256,
      continuingAuthorizationSha: '7e582b45a1c6f2d13c2ed54b9a7e0701d3ef3a3f195f22bc0d2d05c94d0e0847' },
  };
  if (named) request.releaseBindingFile = request.authorization.releaseBindingFile = named.file;
  assert.equal(path.basename(plan.releaseBinding.path), named?.file ?? frontendReleaseFile);
  assert.deepEqual(profile.releaseCandidates().frontend, {
    jobId: release.binding.candidates.frontend.jobId, mode: 'preheat-package',
    sha: release.binding.candidates.frontend.manifestSha, count: release.documents.frontend.candidate.files.length,
  });
  assert.equal(JSON.parse(plan.releaseBinding.document).baseline.frontend.jobId, named?.before ?? frontend);
  const forbidden = () => assert.fail('Front adapter used a forbidden hook');
  const persisted = path.join(fix.root, 'frontend-result.json');
  let sawAssetBeforeIndex = false;
  const platform = {
    synthetic: true,
    profile: input => syntheticPublication(fix.root, {
      frontendRelease: input.releaseBindingSha, frontendReleaseFile: input.releaseBindingFile,
    }),
    acquireWriter() {
      calls.push('acquire');
      return { nonce: 'frontend-fixture', observation: fix.root, verify() {
        const assetReady = fs.existsSync(fix.file(firstAsset));
        const oldIndex = contents(fix, index) === original(fix, index);
        assert(assetReady || oldIndex, 'index changed before the new asset existed');
        if (assetReady && oldIndex) sawAssetBeforeIndex = true;
      },
        release: () => calls.push('release'), persist: result => write(persisted, json(result)) };
    },
    served(plan) {
      calls.push('served');
      assert.equal(contents(fix, index), 'bound ' + index);
      assert.equal(contents(fix, firstAsset), 'bound ' + firstAsset);
      if (named) return { status: 'pending', identityVerified: true,
        indexSha: plan.rows.at(-1).next.sha256, assetsVerified: true };
      return { status: 'verified', identityVerified: true, indexSha: plan.rows.at(-1).next.sha256,
        assetsVerified: true, api: true, interactions: true, history: true, results: true, cancel: true };
    },
    backup: forbidden, health: forbidden, checkQuiescence: forbidden, createConsistentBackup: forbidden,
    startControlled: forbidden, stopGracefully: forbidden, taskStatus: forbidden,
  };
  const execute = (operation, file = request.releaseBindingFile) => controlFrontendMaintenance(fix.root, {
    ...request, operation, scope: { code: operation, codeRecovery: true, processActions: 'none', servedReads: 'frontend_static_only' },
    ...(file !== undefined && { releaseBindingFile: file }),
    authorization: { ...request.authorization, operation, ...(file !== undefined && { releaseBindingFile: file }) },
  }, platform);
  const unchangedInode = fs.statSync(fix.file(release.keptAsset)).ino;
  const installed = await execute('install');
  assert.equal(installed.status, named ? 'CODE_INSTALLED_SELF_CHECK_PENDING' : 'CODE_INSTALLED_SELF_CHECK_VERIFIED',
    JSON.stringify(installed));
  if (named) {
    assert.equal(installed.exitCode, 1);
    assert.equal(installed.served.status, 'pending');
    assert.equal(installed.served.interactions, undefined);
  }
  assert.deepEqual(JSON.parse(fs.readFileSync(persisted)), installed);
  assert.equal(installed.backup, null);
  assert.equal(installed.codeBackup.kind, 'frontend_code_only');
  assert.equal(installed.codeBackup.databaseNotTouched, true);
  assert.equal(installed.services.status, 'NO_PROCESS_ACTIONS');
  assert.equal(sawAssetBeforeIndex, true);
  assert.equal(fs.statSync(fix.file(release.keptAsset)).ino, unchangedInode);
  absent(fix, boundBackend);
  assert.equal(contents(fix, unlistedAsset), 'excluded ' + unlistedAsset);
  const events = path.join(fix.root, 'recovery', run, 'events');
  const journal = fs.readdirSync(events).map(name => JSON.parse(fs.readFileSync(path.join(events, name))));
  assert(journal.some(event => event.codeBackup?.kind === 'frontend_code_only' && !Object.hasOwn(event, 'backupReceiptId')));
  assert.deepEqual(journal.filter(event => event.action === 'code_committed').map(event => event.path).sort(), [firstAsset, index]);
  assert.equal((await fix.profile().rollback({ planSha, run, hooks: fix.hooks() })).status, 'ROLLBACK_PENDING');
  write(release.releasePath, '{}');
  write(release.acceptancePath, '{}');
  checkRecoveryProfile(fix, profile, plan, run, named ? undefined : oldFrontendProfile);
  const wrongFile = named?.file === twoPageReleaseFile ? followupReleaseFile : twoPageReleaseFile;
  assert.notEqual((await execute('rollback', wrongFile)).status, 'CODE_ROLLBACK_COMPLETE');
  assert.equal(contents(fix, index), 'bound ' + index);
  const rollback = await execute('rollback');
  assert.equal(rollback.status, 'CODE_ROLLBACK_COMPLETE', JSON.stringify(rollback));
  assert.deepEqual(rollback.profile.restored, [index]);
  assert.deepEqual(rollback.profile.retainedAssets, [firstAsset]);
  assert.equal(contents(fix, index), original(fix, index));
  assert.deepEqual(calls, ['acquire', 'served', 'release', 'acquire', 'release']);
}

control('frontend component prepares, installs in place and restores the frozen plan without services', checkFrontendRoundTrip);
for (const named of [namedTwoPage, namedFollowup]) {
  control('frontend component publishes and restores named binding ' + named.file, fix => checkFrontendRoundTrip(fix, named));
}

test('frontend component descriptor fixes the 077 to 086 dist projection and stays pending', () => {
  const base = new URL('../docs/audits/platform-productization-2026-11-21/', import.meta.url);
  const binding = JSON.parse(fs.readFileSync(new URL(frontendReleaseFile, base)));
  const verify = item => {
    const bytes = fs.readFileSync(path.join(candidateBase, item.jobId, manifest));
    assert.equal(digest(bytes), item.manifestSha);
    const data = JSON.parse(bytes);
    assert.equal(data.mode, item.mode);
    assert.equal(data.jobId, item.jobId);
    assert.equal(data.financialInputMapping, false);
    assert.deepEqual(data.realInputs, []);
    assert.equal(data.files.length, item.count);
    return new Map(data.files.filter(row => row.path.startsWith('frontend/dist/')).map(row => [row.path, row]));
  };
  assert.deepEqual(binding.components, ['frontend']);
  assert.equal(binding.target, target);
  assert.equal(binding.notAnExecutionApproval, true);
  assert.equal(binding.processActions, 'none');
  assert.equal(binding.scope, null);
  assert.deepEqual(binding.acceptance, { status: 'pending', references: [] });
  assert.deepEqual(Object.keys(binding.candidates), ['frontend']);
  assert.equal(binding.candidates.frontend.jobId, 'fams-mainline-integration-086');
  assert.equal(binding.baseline.frontend.jobId, 'fams-mainline-integration-077');
  const prior = verify(binding.baseline.frontend);
  const current = verify(binding.candidates.frontend);
  assert.equal(current.size, 64);
  assert.deepEqual([...current.keys()].sort(), binding.allowlist.frontend);
  assert.equal(current.get(index).sha256, 'c2cc1fda16b93c43297232b1bb8cefb1e08207eb2c4477039a9885007aaf4a78');
  assert.equal([...current.values()].filter(row => prior.get(row.path)?.sha256 === row.sha256).length, 40);
  const added = [...current.keys()].filter(name => !prior.has(name));
  assert.equal(added.length, 23);
  assert(added.every(name => name.startsWith('frontend/dist/assets/')));
  assert.equal(digest(fs.readFileSync(new URL(binding.source.independentReview.file, base))), binding.source.independentReview.sha256);
  assert.throws(() => frontendPublication('../binding'), /EXACT_FRONTEND_BINDING_SHA_REQUIRED/);
});

control('frontend component refuses pending, extra scope, unsafe inputs, wrong candidate and acceptance drift', async fix => {
  const release = releaseFixture(fix, true, namedTwoPage);
  const good = release.profile();
  const { plan, planSha } = good.prepare();
  const run = 'refused-frontend';
  const never = () => assert.fail('Frontend hook entered before a legal prepared plan');
  const hooks = { bindApproval: never, verifyMaintenanceWriter: never, assertCommitFence: never, verifyServed: never };
  for (const filename of [releaseFile, 'CON.json', 'arbitrary.json', '../' + twoPageReleaseFile,
    '/absolute/' + twoPageReleaseFile, '..\\' + twoPageReleaseFile, twoPageReleaseFile + '\n']) {
    assert.throws(() => frontendPublication(plan.releaseBinding.sha256, filename), { code: 'PREPARED_NOT_AUTHORIZED' });
    assert.throws(() => syntheticPublication(fix.root, {
      frontendRelease: plan.releaseBinding.sha256, frontendReleaseFile: filename,
    }), { code: 'PREPARED_NOT_AUTHORIZED' });
  }
  const pending = release.profile(binding => { binding.acceptance.status = 'pending'; binding.scope = null; });
  assert.equal((await pending.install({ planSha, run, hooks })).status, 'PREPARED_NOT_AUTHORIZED');
  assert.deepEqual(fix.order, []);
  assert.throws(() => good.prepare(), /RELEASE_BINDING_DRIFT/);
  release.binding.scope = Object.assign(release.acceptance.scope, { file: releaseScopeFile });
  release.binding.acceptance.status = 'accepted';
  assert.throws(() => release.profile(binding => { binding.scope = null; }).prepare(), /RELEASE_DOCUMENT_REFERENCE/);
  release.binding.scope = release.acceptance.scope;
  assert.throws(() => release.profile(binding => { binding.candidates.frontend.jobId = '../wrong'; }).prepare(),
    /RELEASE_CANDIDATE_IDENTITY/);
  assert.throws(() => release.profile(binding => { binding.candidates.frontend.count++; }).prepare(), /MANIFEST_COUNT/);
  assert.throws(() => release.profile(binding => { binding.candidates.frontend.manifestSha = digest('wrong manifest'); })
    .prepare(), /INPUT_DRIFT/);
  assert.throws(() => release.profile(binding => { binding.baseline.frontend.jobId = namedFollowup.before; })
    .prepare(), /ENOENT|INPUT_DRIFT/);
  assert.throws(() => release.profile(binding => { binding.baseline.frontend.manifestSha = digest('wrong baseline'); })
    .prepare(), /INPUT_DRIFT/);
  assert.throws(() => release.profile(() => { release.acceptance.baseline.frontend.count++; })
    .prepare(), /ACCEPTANCE_BASELINE/);
  const baseIndex = release.documents.frontend.baseline.files.find(row => row.path === index);
  const originalIndexSha = baseIndex.sha256;
  baseIndex.sha256 = digest('incorrect baseline index');
  assert.throws(() => release.profile().prepare(), /RELEASE_BASELINE_MISMATCH/);
  baseIndex.sha256 = originalIndexSha;
  assert.throws(() => release.profile(binding => { binding.processActions = 'restart'; }).prepare(), /FRONTEND_RESTART_NOT_AUTHORIZED/);
  release.binding.processActions = 'none';
  assert.throws(() => release.profile(binding => { binding.candidates.backend = plan.releaseBinding; }).prepare(),
    /INACTIVE_COMPONENT_DECLARED/);
  delete release.binding.candidates.backend;
  release.scope.backend = [];
  assert.throws(() => release.profile().prepare(), /INACTIVE_SCOPE_ROWS/);
  delete release.scope.backend;
  const expected = release.binding.allowlist.frontend[0];
  for (const outside of [calendar, boundBackend, 'frontend/src/wrong.ts', 'frontend/node_modules/wrong.js',
    'frontend/platform-readonly/runtime.mjs', 'frontend/dist/../../backend/wrong.js']) {
    release.binding.allowlist.frontend[0] = outside;
    assert.throws(() => release.profile().prepare(), /OUTSIDE_RELEASE_ALLOWLIST|UNSAFE_RELATIVE_PATH/);
  }
  release.binding.allowlist.frontend[0] = expected;
  const last = release.scope.frontend.pop();
  assert.throws(() => release.profile().prepare(), /SCOPE_COUNT/);
  release.scope.frontend.push(last);
  const profile = release.profile();
  const row = release.scope.frontend[0];
  const bytes = fs.readFileSync(row.source);
  write(row.source, Buffer.alloc(bytes.length));
  assert.throws(() => profile.prepare(), /CANDIDATE_DRIFT/);
  fs.unlinkSync(row.source);
  fs.symlinkSync(release.scope.frontend[1].source, row.source);
  assert.throws(() => profile.prepare(), /SYMLINK_REFUSED/);
  fs.unlinkSync(row.source);
  write(row.source, bytes);
  const reviewed = path.join(fix.root, release.binding.source.independentReview.file);
  const originalReview = fs.readFileSync(reviewed);
  write(reviewed, 'wrong review source');
  assert.throws(() => profile.prepare(), /INPUT_DRIFT/);
  write(reviewed, originalReview);
  const originalSource = structuredClone(release.binding.source);
  const otherReview = 'other-review.md';
  write(path.join(fix.root, otherReview), originalReview);
  assert.throws(() => release.profile(binding => { binding.source.independentReview.file = otherReview; })
    .prepare(), /ACCEPTANCE_SOURCE/);
  assert.throws(() => release.profile(binding => { binding.source.independentReview.file = '../fixture-review.md'; })
    .prepare(), /FRONTEND_ACCEPTANCE_SOURCE_REQUIRED/);
  release.binding.source = originalSource;
  const acceptedProfile = release.profile();
  const originalAcceptance = fs.readFileSync(release.acceptancePath);
  write(release.acceptancePath, '{}');
  assert.throws(() => acceptedProfile.prepare(), /INPUT_DRIFT/);
  write(release.acceptancePath, originalAcceptance);
  release.acceptance.components = ['backend', 'frontend'];
  assert.throws(() => release.profile().prepare(), /ACCEPTANCE_COMPONENTS/);
  release.acceptance.components = ['frontend'];
  const pinned = release.profile();
  write(fix.file(index), 'foreign index prior to execution');
  assert.equal((await pinned.install({ planSha, run, hooks })).status, 'CAS_CONFLICT');
  assert.equal(contents(fix, index), 'foreign index prior to execution');
  assert(!fs.existsSync(path.join(fix.root, 'recovery', run)));
});

control('frontend component forbids touching inactive trees and retains foreign drift after partial commit', async fix => {
  const release = releaseFixture(fix, true, namedTwoPage);
  const profile = release.profile();
  const accesses = [];
  const checkedMethods = ['openSync', 'lstatSync', 'realpathSync', 'readdirSync'];
  const entries = Object.fromEntries(checkedMethods.map(method => [method, fs[method]]));
  const forbidden = ['target/backend', 'target/scripts', 'target/frontend/src', 'target/frontend/node_modules',
    'target/frontend/platform-readonly', 'target/.runtime', 'candidates/fams-sb-transition-',
    'candidates/' + namedTwoPage.after + '/frontend/package.fixture.json'];
  for (const [method, original] of Object.entries(entries)) {
    fs[method] = (file, ...args) => {
      if (typeof file === 'string' && forbidden.some(name => file.startsWith(path.join(fix.root, name)))) {
        accesses.push(file);
        assert.fail('Frontend-only path touched an inactive fixture subtree');
      }
      return original(file, ...args);
    };
  }
  try {
    const { planSha } = profile.prepare();
    const hooks = release.hooks();
    const fence = hooks.assertCommitFence;
    hooks.assertCommitFence = (context, phase) => {
      if (phase === 'install' && fs.existsSync(fix.file(firstAsset))) write(fix.file(index), 'foreign partial index');
      return fence(context, phase);
    };
    const result = await profile.install({ planSha, run: 'partial-frontend', hooks });
    assert.equal(result.status, 'ROLLBACK_PENDING', JSON.stringify(result));
    assert.equal(result.rollback.pending[0].path, index);
    assert.equal(contents(fix, index), 'foreign partial index');
    assert.equal(contents(fix, firstAsset), 'bound ' + firstAsset);
    assert.deepEqual(accesses, []);
    const files = path.join(fix.root, 'recovery/partial-frontend/events');
    const journal = fs.readdirSync(files).map(name => JSON.parse(fs.readFileSync(path.join(files, name))));
    assert.deepEqual(journal.filter(event => event.action === 'code_committed').map(event => event.path), [firstAsset]);
    assert(journal.some(event => event.action === 'code_rollback_result' && event.pending.length === 1));
  } finally {
    for (const [method, original] of Object.entries(entries)) fs[method] = original;
  }
});

control('frontend component automatically restores index after served failure and reports a failed journal', async fix => {
  const release = releaseFixture(fix, true);
  const profile = release.profile();
  const { planSha } = profile.prepare();
  const originalWrite = fs.writeSync;
  let injected = 0;
  fs.writeSync = (fd, bytes, ...args) => {
    if (Number.isInteger(fd) && bytes.includes?.('"installation_failed"')) {
      injected++;
      throw Object.assign(new Error('fixture journal failure'), { code: 'EIO' });
    }
    return originalWrite(fd, bytes, ...args);
  };
  const hooks = release.hooks({ verifyServed() { throw new Error('fixture served mismatch'); } });
  const run = 'frontend-served-failure';
  try {
    const result = await profile.install({ planSha, run, hooks });
    assert.equal(result.status, 'FAILED', JSON.stringify(result));
    assert.match(result.primary.error, /fixture served mismatch/);
    assert.equal(injected, 1);
    assert.equal(result.secondary[0].code, 'EIO');
    assert.deepEqual(result.rollback.restored, [index]);
    assert.deepEqual(result.rollback.retainedAssets, [firstAsset]);
    assert.equal(contents(fix, index), original(fix, index));
    assert.equal(contents(fix, unlistedAsset), 'excluded ' + unlistedAsset);
  } finally { fs.writeSync = originalWrite; }
  const files = path.join(fix.root, 'recovery', run, 'events');
  const journal = fs.readdirSync(files).map(name => {
    const bytes = fs.readFileSync(path.join(files, name));
    return bytes.length ? JSON.parse(bytes) : null;
  });
  assert(journal.some(event => event?.action === 'code_rollback_result' && !event.pending.length));
});

control('release binding prepares, installs and rolls back with the existing transaction', async fix => {
  const release = releaseFixture(fix);
  const profile = release.profile();
  const { plan, planSha } = profile.prepare();
  assert.deepEqual(plan.rows.map(row => row.path), [calendar, boundBackend, release.keptAsset, firstAsset, index]);
  assert.equal(plan.releaseBinding.sha256, digest(fs.readFileSync(release.releasePath)));
  const inode = fs.statSync(fix.file(release.keptAsset)).ino;
  const run = 'bound-positive';
  const result = await profile.install({ planSha, run, hooks: release.hooks() });
  assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED', JSON.stringify(result));
  assert.equal(fs.statSync(fix.file(release.keptAsset)).ino, inode);
  assert.equal(contents(fix, calendar), 'bound ' + calendar);
  assert.equal(contents(fix, index), 'bound ' + index);
  const installed = path.join(fix.root, 'recovery', run);
  const events = fs.readdirSync(path.join(installed, 'events')).map(name =>
    JSON.parse(fs.readFileSync(path.join(installed, 'events', name))));
  assert(events.some(event => event.action === 'served_self_check_observed'));
  assert.equal(events.filter(event => event.action === 'code_committed').length, 4);
  assert.equal(contents(fix, unlistedAsset), 'excluded ' + unlistedAsset);
  assert.equal((await fix.profile().rollback({ planSha, run, hooks: fix.hooks() })).status, 'ROLLBACK_PENDING');
  // The release sources and acceptance can change after install. The exact frozen
  // plan and recovery payload remain the rollback authority.
  write(release.releasePath, '{}');
  write(release.acceptancePath, '{}');
  checkRecoveryProfile(fix, profile, plan, run, oldFullProfile);
  const rollback = await profile.rollback({ planSha, run, hooks: release.hooks() });
  assert.equal(rollback.status, 'CODE_ROLLBACK_COMPLETE', JSON.stringify(rollback));
  assert.deepEqual(rollback.retainedAssets, [firstAsset]);
  assert.deepEqual(rollback.restored, [index, boundBackend, calendar]);
  absent(fix, calendar);
  assert.equal(contents(fix, index), original(fix, index));
});

control('release binding retains an already installed frontend during a later backend update', async fix => {
  const release = releaseFixture(fix);
  release.documents.frontend.baseline = structuredClone(release.documents.frontend.candidate);
  for (const row of release.scope.frontend) {
    row.previous = { ...row.next };
    write(fix.file(row.path), fs.readFileSync(row.source));
  }
  assert.throws(() => release.profile(binding => {
    binding.candidates.backend.jobId = binding.baseline.backend.jobId;
  }).prepare(), /RELEASE_ALLOWLIST_COUNT/);
  assert.throws(() => release.profile(binding => {
    binding.candidates.frontend.manifestSha = '0'.repeat(64);
  }).prepare(), /RELEASE_BASELINE_IDENTITY|RELEASE_ALLOWLIST_COUNT/);
  assert.equal(fix.order.length, 0);
  const frontendInodes = new Map(release.scope.frontend.map(row => [row.path, fs.statSync(fix.file(row.path)).ino]));
  const profile = release.profile();
  const { plan, planSha } = profile.prepare();
  assert(plan.rows.filter(row => row.side === 'frontend').every(row => row.previous.sha256 === row.next.sha256));
  const run = 'backend-with-installed-frontend';
  const installed = await profile.install({ planSha, run, hooks: release.hooks() });
  assert.equal(installed.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED', JSON.stringify(installed));
  const events = fs.readdirSync(path.join(fix.root, 'recovery', run, 'events')).map(name =>
    JSON.parse(fs.readFileSync(path.join(fix.root, 'recovery', run, 'events', name))));
  assert.deepEqual(events.filter(event => event.action === 'code_committed').map(event => event.path).sort(),
    [calendar, boundBackend].sort());
  for (const [name, ino] of frontendInodes) assert.equal(fs.statSync(fix.file(name)).ino, ino);
  const restored = await profile.rollback({ planSha, run, hooks: release.hooks() });
  assert.equal(restored.status, 'CODE_ROLLBACK_COMPLETE', JSON.stringify(restored));
  for (const [name, ino] of frontendInodes) assert.equal(fs.statSync(fix.file(name)).ino, ino);
  absent(fix, calendar);
});

test('release binding descriptor exactly projects the four fixed software manifests', () => {
  const descriptorBytes = fs.readFileSync(new URL('../docs/audits/platform-productization-2026-11-21/' + releaseFile, import.meta.url));
  const binding = JSON.parse(descriptorBytes);
  const data = item => {
    const bytes = fs.readFileSync(path.join(candidateBase, item.jobId, manifest));
    assert.equal(item.manifestSha, digest(bytes));
    const parsed = JSON.parse(bytes);
    assert.equal(parsed.jobId, item.jobId);
    assert.equal(parsed.mode, item.mode);
    assert.equal(parsed.files.length, item.count);
    assert.equal(parsed.financialInputMapping, false);
    assert.deepEqual(parsed.realInputs, []);
    return new Map(parsed.files.map(row => [row.path, row.sha256]));
  };
  const backendBefore = data(binding.baseline.backend);
  const backendAfter = data(binding.candidates.backend);
  const frontendBefore = data(binding.baseline.frontend);
  const frontendAfter = data(binding.candidates.frontend);
  const frontendDist = [...frontendAfter].filter(([name]) => name.startsWith('frontend/dist/'));
  assert.equal(binding.target, target);
  assert.equal(binding.notAnExecutionApproval, true);
  assert.deepEqual(binding.acceptance, { status: 'pending', references: [] });
  assert.equal(binding.scope, null);
  assert.equal(binding.allowlist.backend.length, 12);
  assert.deepEqual(binding.allowlist.backend, [...backendAfter]
    .filter(([name, sha]) => backendBefore.get(name) !== sha).map(([name]) => name).sort());
  assert([...backendBefore.keys()].every(name => backendAfter.has(name)));
  assert.equal(binding.allowlist.frontend.length, 64);
  assert.deepEqual(binding.allowlist.frontend, frontendDist.map(([name]) => name).sort());
  const changed = frontendDist.filter(([name, sha]) => frontendBefore.get(name) !== sha).map(([name]) => name);
  assert.equal(changed.length, 24);
  assert(changed.includes(index) && changed.filter(name => name !== index).every(name => !frontendBefore.has(name)));
  assert.throws(() => nativePublication(undefined, '../binding'), /EXACT_PRODUCT_RELEASE_BINDING_SHA_REQUIRED/);
  assert.throws(() => nativePublication('0'.repeat(64), '0'.repeat(64)), /EXACT_PRODUCT_RELEASE_BINDING_SHA_REQUIRED/);
});

control('release binding rejects drift in each pinned input and a pending or mismatched acceptance', async fix => {
  const release = releaseFixture(fix);
  const profile = release.profile();
  const { plan, planSha } = profile.prepare();
  for (const filename of Object.keys(plan.inputs)) {
    const original = fs.readFileSync(filename);
    write(filename, '{}');
    assert.throws(() => profile.prepare(), /RELEASE_BINDING_DRIFT|INPUT_DRIFT/);
    write(filename, original);
  }
  const payload = release.scope.backend[0].source;
  const bytes = fs.readFileSync(payload);
  write(payload, 'different bytes');
  assert.throws(() => profile.prepare(), /CANDIDATE_DRIFT/);
  write(payload, bytes);
  release.acceptance.synthetic = false;
  assert.throws(() => release.profile().prepare(), /ACCEPTANCE_ENVIRONMENT/);
  release.acceptance.synthetic = true;
  const pending = release.profile(binding => { binding.acceptance = { status: 'pending', references: [] }; });
  assert.throws(() => pending.prepare(), { code: 'PREPARED_NOT_AUTHORIZED', message: 'RELEASE_ACCEPTANCE_PENDING' });
  const denied = await pending.install({ planSha, run: 'pending', hooks: release.hooks() });
  assert.equal(denied.status, 'PREPARED_NOT_AUTHORIZED');
  assert.deepEqual(fix.order, []);
  absent(fix, calendar);
});

control('release binding rejects inexact manifest and scope sets and any expansion past the calendar path', fix => {
  const release = releaseFixture(fix);
  for (const [group, side, invalid] of [
    ['candidates', 'backend', 'native-package'], ['candidates', 'backend', 'unknown-package'],
    ['baseline', 'backend', 'workflow-package'], ['candidates', 'frontend', 'workflow-package'],
    ['baseline', 'frontend', 'native-package'],
  ]) {
    assert.throws(() => release.profile(binding => { binding[group][side].mode = invalid; }).prepare(),
      /RELEASE_CANDIDATE_IDENTITY/);
  }
  assert.throws(() => release.profile(binding => { binding.candidates.backend.count++; }).prepare(), /MANIFEST_COUNT/);
  assert.throws(() => release.profile(binding => {
    binding.candidates.backend.jobId = '../fams-sb-transition-850';
  }).prepare(), /RELEASE_CANDIDATE_IDENTITY/);
  const originalBackend = release.binding.allowlist.backend;
  for (const invalid of ['backend/config/asset-strategies/fund-market-closures.json',
    'backend/config/asset-strategies/cn-market-closures-2027.json', 'backend/dist/routes/unit.test.js',
    'backend/src/routes/unit.ts', 'backend/node_modules/.prisma/client/index.js', 'backend/dist/index.js']) {
    assert.throws(() => release.profile(binding => { binding.allowlist.backend = [invalid, boundBackend]; }).prepare(),
      /OUTSIDE_RELEASE_ALLOWLIST/);
  }
  release.binding.allowlist.backend = originalBackend;
  const row = release.scope.frontend.shift();
  assert.throws(() => release.profile().prepare(), /SCOPE_COUNT/);
  release.scope.frontend.unshift(row);
  release.binding.allowlist.frontend[0] = unlistedAsset;
  assert.throws(() => release.profile().prepare(), /EXACT_RELEASE_SCOPE/);
  release.binding.allowlist.frontend[0] = row.path;
  const files = release.documents.frontend.candidate.files;
  files.push({ path: unlistedAsset, ...pin(Buffer.from('extra')) });
  assert.throws(() => release.profile().prepare(), /FRONTEND_DIST_SET/);
  files.pop();
  const position = files.findIndex(item => item.path === firstAsset);
  const [missing] = files.splice(position, 1);
  assert.throws(() => release.profile().prepare(), /FRONTEND_DIST_SET/);
  files.splice(position, 0, missing);
  release.scope.backend[0].path = 'backend/config/asset-strategies/fund-market-closures.json';
  assert.throws(() => release.profile().prepare(), /EXACT_RELEASE_SCOPE/);
});

control('release binding gates approval receipts, quiescence, target CAS and exact second confirmation', async fix => {
  const release = releaseFixture(fix);
  const profile = release.profile();
  const { planSha } = profile.prepare();
  const attempt = (run, hooks, approvedPlan = planSha) => profile.install({ planSha: approvedPlan, run, hooks });
  const approval = release.hooks().bindApproval;
  const forged = release.hooks({ bindApproval: (context, operation) => ({
    ...approval(context, operation), releaseBindingSha: '0'.repeat(64),
  }) });
  assert.equal((await attempt('wrong-receipt', forged)).status, 'PREPARED_NOT_AUTHORIZED');
  const quiet = release.hooks().checkQuiescence;
  const busy = release.hooks({ checkQuiescence: (context, phase) => ({ ...quiet(context, phase), activeTasks: 1 }) });
  assert.equal((await attempt('busy', busy)).status, 'WAIT_QUIESCENCE');
  assert(!fix.order.includes('backup'));
  const wrongPlan = await attempt('wrong-plan', release.hooks(), 'f'.repeat(64));
  assert.match(wrongPlan.primary.error, /EXACT_PLAN_SHA_REQUIRED/);
  write(fix.file(calendar), 'foreign calendar');
  assert.equal((await attempt('foreign-cas', release.hooks())).status, 'CAS_CONFLICT');
  assert.equal(contents(fix, calendar), 'foreign calendar');
  fs.unlinkSync(fix.file(calendar));
  assert.equal((await attempt('right-plan', release.hooks())).status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
  const prior = path.join(fix.root, 'recovery/right-plan/plan.json');
  const frozen = fs.readFileSync(prior);
  const denied = await profile.rollback({ planSha, run: 'right-plan', hooks: forged });
  assert.match(denied.primary.error, /APPLICABLE_APPROVAL_REQUIRED/);
  assert.deepEqual(fs.readFileSync(prior), frozen);
  assert.equal(contents(fix, index), 'bound ' + index);
});

control('release binding uses the pinned target preimage of a package addition', async fix => {
  const release = releaseFixture(fix);
  const existing = Buffer.from('existing calendar fixture');
  write(fix.file(calendar), existing);
  release.scope.backend[0].previous = pin(existing);
  release.scope.backend[0].status = 'different';
  const profile = release.profile();
  const { planSha } = profile.prepare();
  const run = 'existing-calendar';
  const hooks = release.hooks();
  assert.equal((await profile.install({ planSha, run, hooks })).status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
  assert.equal((await profile.rollback({ planSha, run, hooks })).status, 'CODE_ROLLBACK_COMPLETE');
  assert.deepEqual(fs.readFileSync(fix.file(calendar)), existing);
});

control('release binding preserves a foreign write and fails closed on damaged recovery evidence', async fix => {
  const release = releaseFixture(fix);
  const profile = release.profile();
  const { planSha } = profile.prepare();
  const fence = release.hooks().assertCommitFence;
  const hooks = release.hooks({ assertCommitFence: (context, phase) => {
    if (phase === 'install' && fs.existsSync(fix.file(calendar))) write(fix.file(boundBackend), 'foreign route');
    return fence(context, phase);
  } });
  const failed = await profile.install({ planSha, run: 'partial', hooks });
  assert.equal(failed.status, 'ROLLBACK_PENDING', JSON.stringify(failed));
  assert.deepEqual(failed.rollback.restored, [calendar]);
  assert.equal(failed.rollback.pending[0].path, boundBackend);
  assert.equal(contents(fix, boundBackend), 'foreign route');
  assert.equal(contents(fix, index), original(fix, index));
  absent(fix, calendar);
  const recovery = path.join(fix.root, 'recovery/partial');
  const events = fs.readdirSync(path.join(recovery, 'events')).map(name =>
    JSON.parse(fs.readFileSync(path.join(recovery, 'events', name))));
  assert(events.some(event => event.action === 'installation_failed'));
  assert(events.some(event => event.action === 'code_rollback_result' && event.pending.length === 1));
  write(path.join(recovery, 'code/next', calendar), 'corrupt recovery');
  const rollback = await profile.rollback({ planSha, run: 'partial', hooks: release.hooks() });
  assert.equal(rollback.status, 'ROLLBACK_PENDING');
  assert.match(rollback.pending[0].error, /RECOVERY_PAYLOAD_DRIFT/);
});

control('optional 4-row section shares the product transaction and deactivates dependants first', async fix => {
  const first = fix.profile().prepare();
  const scope = fix.lifecycle();
  const profile = fix.profile(scope);
  const { plan, planSha } = profile.prepare();
  assert.equal(plan.rows.length, 98);
  assert.deepEqual(plan.rows.slice(0, 4).map(row => row.path), lifecycleFiles);
  assert.deepEqual(plan.rows.slice(4), first.plan.rows);
  assert.notEqual(planSha, first.planSha);
  const hooks = fix.hooks();
  const originalStarted = hooks.startControlled;
  hooks.startControlled = context => {
    for (const row of scope.rows) assert.deepEqual(pin(fs.readFileSync(fix.file(row.path))), row.next);
    return originalStarted(context);
  };
  const result = await profile.install({ planSha, run: 'lifecycle', hooks });
  assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED', JSON.stringify(result));
  write(path.join(scope.sourceRoot, lifecycleToolFiles[0]), 'new live tool bytes');
  const bound = syntheticPublication(fix.root, { release: '0'.repeat(64) });
  const wrongProfile = await bound.rollback({ planSha, run: 'lifecycle', hooks });
  assert.match(wrongProfile.primary.error, /RECOVERY_RELEASE_BINDING_MISMATCH/);
  const rollback = await profile.rollback({ planSha, run: 'lifecycle', hooks });
  assert.equal(rollback.status, 'CODE_ROLLBACK_COMPLETE', JSON.stringify(rollback));
  assert.deepEqual(rollback.restored.slice(-4), [...lifecycleFiles].reverse());
  assert.equal(contents(fix, lifecycleFiles[2]), original(fix, lifecycleFiles[2]).replace('old ', 'excluded '));
  for (const name of lifecycleFiles.slice(0, 2)) absent(fix, name);
  checkRollback(fix);
});

control('optional scope rejects expansion, pinned-source drift and partial-commit failure', async fix => {
  const scope = fix.lifecycle();
  const ref = structuredClone(scope);
  scope.rows[1].path = 'scripts/alternate.mjs';
  assert.throws(() => fix.profile(scope).prepare(), /EXACT_ORDERED_LIFECYCLE_SCOPE_REQUIRED/);
  const profile = fix.profile(ref);
  const helper = ref.rows[1];
  const bytes = fs.readFileSync(helper.source);
  write(helper.source, 'foreign bytes');
  assert.throws(() => profile.prepare(), /CANDIDATE_DRIFT/);
  write(helper.source, bytes);
  const { planSha } = profile.prepare();
  const hooks = fix.hooks();
  const fence = hooks.assertCommitFence;
  let fault = false;
  hooks.assertCommitFence = (context, phase) => {
    if (phase === 'install' && fs.existsSync(fix.file(lifecycleFiles[1]))) {
      fault = true;
      throw new Error('injected failure after the two dependencies');
    }
    return fence(context, phase);
  };
  const outcome = await profile.install({ planSha, run: 'lifecycle-partial', hooks });
  assert(fault);
  assert.equal(outcome.status, 'FAILED', JSON.stringify(outcome));
  assert.deepEqual(outcome.rollback.restored, lifecycleFiles.slice(0, 2).reverse());
  for (const name of lifecycleFiles.slice(0, 2)) absent(fix, name);
  assert.equal(contents(fix, index), original(fix, index));
  assert.equal(contents(fix, lifecycleFiles[2]), 'excluded ' + lifecycleFiles[2]);
  assert.equal(contents(fix, lifecycleFiles[3]), 'lifecycle previous ' + lifecycleFiles[3]);
});

control('exact plan, explicit missing null, one commit/readback, previously existing preimage and rollback ordering', async fix => {
  const profile = fix.profile();
  const { plan, planSha } = profile.prepare();
  assert.equal(profile.prepare().planSha, planSha);
  assert.equal(plan.status, 'PREPARED_NOT_AUTHORIZED');
  assert.equal(plan.notAnExecutionApproval, true);
  assert.equal(plan.rows.length, 94);
  assert.equal(plan.rows.filter(row => row.side === 'backend').length, 30);
  assert.equal(plan.rows.at(-1).path, index);
  assert.equal(plan.rows.find(row => row.path === newBackend).previous, null);
  assert(plan.rows.every(row => !excluded.includes(row.path)));
  const result = await profile.install({ planSha, run: 'complete', hooks: fix.hooks() });
  assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED', JSON.stringify(result));
  assert(result.synthetic);
  assert.deepEqual(fix.order.slice(0, 6), [
    'approval:install', 'quiescence:before-backup', 'backup', 'quiescence:after-backup', 'writer:before-stop', 'stop:install',
  ]);
  assert.deepEqual(fix.order.slice(-2), ['start', 'served']);
  for (const row of plan.rows) assert.deepEqual(pin(fs.readFileSync(fix.file(row.path))), row.next);
  const receipts = path.join(fix.root, 'recovery/complete/events');
  const effects = fs.readdirSync(receipts).filter(name => name.endsWith('.effect.json'));
  assert.equal(effects.length, 94 - fix.unchanged.size);
  const roll = await profile.rollback({ planSha, run: 'complete', hooks: fix.hooks() });
  assert.equal(roll.status, 'CODE_ROLLBACK_COMPLETE', JSON.stringify(roll));
  assert.equal(roll.restored[0], index);
  assert(roll.restored.includes(newBackend));
  assert(roll.retainedAssets.includes(firstAsset));
  checkRollback(fix);
  const reroll = await profile.rollback({ planSha, run: 'complete', hooks: fix.hooks() });
  assert.equal(reroll.status, 'CODE_ROLLBACK_COMPLETE');
  assert.deepEqual(reroll.restored, []);
});

control('frozen scope rejects extra/missing/duplicate rows, case collisions, traversal, ADS and non-null missing', fix => {
  const files = fix.scope.backend;
  const row = files[1];
  files.push(row);
  assert.throws(() => fix.profile().prepare(), /DUPLICATE_PATH/);
  files[files.length - 1] = { ...row, path: 'backend/dist/platform/extra.js' };
  assert.throws(() => fix.profile().prepare(), /SCOPE_COUNT/);
  files.pop();
  const removed = files.pop();
  assert.throws(() => fix.profile().prepare(), /SCOPE_COUNT/);
  files.push(removed);
  for (const [name, re] of [
    [files[0].path.toUpperCase(), /CASE_COLLISION/],
    ['backend/dist/platform/../other.js', /UNSAFE_RELATIVE_PATH/],
    ['backend/dist/platform/other.js:ads', /UNSAFE_RELATIVE_PATH/],
  ]) {
    files[1] = { ...row, path: name };
    assert.throws(() => fix.profile().prepare(), re);
  }
  files[1] = { ...row, previous: row.next };
  assert.throws(() => fix.profile().prepare(), /MISSING_PREVIOUS_MUST_BE_NULL/);
});

control('manifest SHA, payload hash and byte counts reject drift and require precise association', fix => {
  const source = fix.source(newBackend);
  const next = fs.readFileSync(source);
  const profile = fix.profile();
  fs.writeFileSync(source, Buffer.alloc(next.length));
  assert.throws(() => profile.prepare(), /CANDIDATE_DRIFT/);
  fs.writeFileSync(source, Buffer.concat([next, Buffer.from('x')]));
  assert.throws(() => profile.prepare(), /CANDIDATE_DRIFT/);
  fs.writeFileSync(source, next);
  fix.scope.backend[1].next = { ...pin(next), bytes: next.length + 1 };
  assert.throws(() => fix.profile().prepare(), /MANIFEST_ROW_MISMATCH/);
  fix.scope.backend[1].next = pin(next);
  const bound = fix.profile();
  fs.appendFileSync(path.join(fix.root, 'candidates', backend, manifest), '\n');
  assert.throws(() => bound.prepare(), /INPUT_DRIFT/);
  const restored = fix.profile();
  fs.appendFileSync(path.join(fix.root, scopeFile), '\n');
  assert.throws(() => restored.prepare(), /INPUT_DRIFT/);
});

control('target CAS rejects a formerly missing row that appears and preserves same-size old drift', fix => {
  const profile = fix.profile();
  const old = contents(fix, firstBackend);
  fs.writeFileSync(fix.file(firstBackend), 'x'.repeat(old.length));
  assert.throws(() => profile.prepare(), { code: 'CAS_CONFLICT' });
  fs.writeFileSync(fix.file(firstBackend), old);
  fs.copyFileSync(fix.source(newBackend), fix.file(newBackend));
  assert.throws(() => profile.prepare(), { code: 'CAS_CONFLICT' });
});

control('disk case conflicts, dangling symlinks, parent symlinks, nonregular and oversized files are refused', fix => {
  const profile = fix.profile();
  const filename = fix.file(firstBackend);
  const differentCase = path.join(path.dirname(filename), 'UNIT-00.js');
  fs.renameSync(filename, differentCase);
  assert.throws(() => profile.prepare(), /CASE_COLLISION/);
  fs.renameSync(differentCase, filename);
  const missing = fix.file(newBackend);
  fs.symlinkSync(path.join(fix.root, 'does-not-exist'), missing);
  assert.throws(() => profile.prepare(), /SYMLINK_REFUSED/);
  fs.unlinkSync(missing);
  fs.mkdirSync(missing);
  assert.throws(() => profile.prepare(), /BOUNDED_REGULAR_FILE_REQUIRED/);
  fs.rmdirSync(missing);
  const parent = path.dirname(missing);
  fs.renameSync(parent, parent + '-real');
  fs.symlinkSync(parent + '-real', parent, 'dir');
  assert.throws(() => profile.prepare(), /SYMLINK_REFUSED/);
  fs.unlinkSync(parent);
  fs.renameSync(parent + '-real', parent);
  const fd = fs.openSync(missing, 'wx');
  try {
    fs.ftruncateSync(fd, 32 * 1024 * 1024 + 1);
    assert.throws(() => profile.prepare(), /BOUNDED_REGULAR_FILE_REQUIRED/);
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(missing);
  }
});

control('maintenance hooks, human approval, known quiescence and backup receipt gate writes', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  const install = hooks => profile.install({ planSha, run: 'held', hooks });
  assert.equal((await install({})).status, 'PREPARED_NOT_AUTHORIZED');
  assert.equal((await install(fix.hooks({ bindApproval: () => 'approved' }))).status, 'PREPARED_NOT_AUTHORIZED');
  const hooks = fix.hooks();
  for (const observation of [null, { activeTasks: 1, quiescent: false }, { activeTasks: undefined }]) {
    const checkQuiescence = (ctx, phase) => observation && ({ ...hooks.checkQuiescence(ctx, phase), ...observation });
    const result = await install({ ...hooks, checkQuiescence, createConsistentBackup: () => assert.fail('backup reached') });
    assert.equal(result.status, 'WAIT_QUIESCENCE', JSON.stringify(result));
  }
  for (const createConsistentBackup of [() => { throw new Error('backup failed'); },
    ctx => ({ ...hooks.createConsistentBackup(ctx), destination: 'foreign' })]) {
    assert.equal((await install({ ...hooks, createConsistentBackup })).status, 'FAILED');
  }
  assert.equal((await install({ ...hooks, verifyMaintenanceWriter: () => null })).status, 'WAIT_QUIESCENCE');
  absent(fix, newBackend);
  assert.equal(contents(fix, firstBackend), original(fix, firstBackend));
  assert(!fs.existsSync(path.join(fix.root, 'recovery/held')));
  assert(!fix.order.includes('stop:install'));
});

control('full plan and manifest drift before commit are rejected with zero code writes', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  const hooks = fix.hooks();
  const wrongSha = await profile.install({ planSha: 'f'.repeat(64), run: 'not-bound', hooks });
  assert.equal(wrongSha.status, 'FAILED');
  assert.deepEqual(fix.order, []);
  const result = await profile.install({ planSha, run: 'candidate-drift', hooks: {
    ...hooks,
    stopGracefully(context, phase) {
      fs.appendFileSync(path.join(fix.root, 'candidates', backend, manifest), '\n');
      return hooks.stopGracefully(context, phase);
    },
  } });
  assert.equal(result.status, 'FAILED', JSON.stringify(result));
  assert.match(result.primary.error, /INPUT_DRIFT/);
  absent(fix, newBackend);
  assert.equal(contents(fix, firstBackend), original(fix, firstBackend));
});

control('precommit CAS conflict and mid-batch write failure restore only owned commits', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  const hooks = fix.hooks();
  let fences = 0;
  const result = await profile.install({ planSha, run: 'before-cas', hooks: {
    ...hooks,
    assertCommitFence(context, phase) {
      if (phase === 'install' && ++fences === 2) fs.writeFileSync(fix.file(firstBackend), 'foreign-before-commit');
      return hooks.assertCommitFence(context, phase);
    },
  } });
  assert.equal(result.status, 'CAS_CONFLICT', JSON.stringify(result));
  assert.equal(contents(fix, firstBackend), 'foreign-before-commit');
  fs.writeFileSync(fix.file(firstBackend), original(fix, firstBackend));
  const realLink = fs.linkSync;
  let interrupted = false;
  fs.linkSync = (old, next) => {
    if (next === fix.file(newBackend)) {
      interrupted = true;
      throw Error('mid-batch link refused');
    }
    return realLink(old, next);
  };
  try {
    const partial = await profile.install({ planSha, run: 'mid-batch', hooks });
    assert.equal(partial.status, 'FAILED', JSON.stringify(partial));
    assert(interrupted);
    assert.match(partial.primary.error, /mid-batch link refused/);
    assert.deepEqual(partial.rollback.restored, [firstBackend]);
  } finally { fs.linkSync = realLink; }
  absent(fix, newBackend);
  assert.equal(contents(fix, firstBackend), original(fix, firstBackend));
});

control('successful rename and link followed by fsync failure retain ownership and can roll back', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  for (const [method, relative] of [['renameSync', firstBackend], ['linkSync', newBackend]]) {
    const originalMethod = fs[method];
    const originalSync = fs.fsyncSync;
    let committed = false;
    let failed = false;
    fs[method] = (old, destination) => {
      const value = originalMethod(old, destination);
      if (destination === fix.file(relative)) committed = true;
      return value;
    };
    fs.fsyncSync = fd => {
      if (committed && !failed) {
        failed = true;
        assert(fs.fstatSync(fd).isDirectory());
        throw Error('post-' + method + ' directory fsync failed');
      }
      return originalSync(fd);
    };
    try {
      const result = await profile.install({ planSha, run: method.toLowerCase(), hooks: fix.hooks() });
      assert.equal(result.status, 'FAILED', JSON.stringify(result));
      assert(committed && failed);
      assert.match(result.primary.error, /directory fsync failed/);
      assert(result.rollback.restored.includes(relative));
      absent(fix, newBackend);
      assert.equal(contents(fix, firstBackend), original(fix, firstBackend));
    } finally {
      fs[method] = originalMethod;
      fs.fsyncSync = originalSync;
    }
  }
});

control('postcommit audit failures preserve primary and secondary errors and never report success', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  const originalWrite = fs.writeSync;
  fs.writeSync = (fd, bytes, ...rest) => {
    if (Number.isInteger(fd) && ['"code_committed"', '"installation_failed"'].some(action => bytes.includes(action))) {
      throw Error('private audit write failed');
    }
    return originalWrite(fd, bytes, ...rest);
  };
  try {
    const result = await profile.install({ planSha, run: 'log-failure', hooks: fix.hooks() });
    assert.equal(result.status, 'FAILED', JSON.stringify(result));
    assert.match(result.primary.error, /private audit write failed/);
    assert.match(result.secondary[0].error, /private audit write failed/);
    assert.deepEqual(result.rollback.restored, [firstBackend]);
    assert.equal(contents(fix, firstBackend), original(fix, firstBackend));
  } finally { fs.writeSync = originalWrite; }
});

control('foreign same-byte inode, unconfirmed commit, and unknown temporaries remain in place', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  const hooks = fix.hooks();
  assert.equal((await profile.install({ planSha, run: 'foreign', hooks })).status, 'CODE_INSTALLED_SELF_CHECK_VERIFIED');
  const pathName = fix.file(newBackend);
  const foreign = pathName + '.foreign';
  fs.copyFileSync(pathName, foreign);
  fs.renameSync(foreign, pathName);
  const temp = pathName + '.sb-candidate-stage-v2';
  write(temp, 'unknown temp');
  const events = path.join(fix.root, 'recovery/foreign/events');
  fs.unlinkSync(path.join(events, digest(firstBackend) + '.effect.json'));
  const result = await profile.rollback({ planSha, run: 'foreign', hooks });
  assert.equal(result.status, 'ROLLBACK_PENDING', JSON.stringify(result));
  assert(result.pending.some(row => row.path === newBackend && row.error.includes('FOREIGN_INODE')));
  assert(result.pending.some(row => row.path === firstBackend && row.error.includes('COMMIT_OWNERSHIP')));
  assert.equal(contents(fix, firstBackend), 'new ' + firstBackend);
  assert.equal(contents(fix, newBackend), 'new ' + newBackend);
  assert.equal(contents(fix, index), original(fix, index));
  assert.equal(fs.readFileSync(temp, 'utf8'), 'unknown temp');
});

control('new tasks after startup defer rollback, later exact approved rollback uses the retained code package', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  const hooks = fix.hooks();
  const result = await profile.install({ planSha, run: 'new-task', hooks: {
    ...hooks,
    verifyServed: ctx => ({ ...hooks.verifyServed(ctx), status: 'failed' }),
    checkQuiescence: (ctx, phase) => ({
      ...hooks.checkQuiescence(ctx, phase), activeTasks: phase === 'rollback' ? 1 : 0,
    }),
  } });
  assert.equal(result.status, 'ROLLBACK_PENDING', JSON.stringify(result));
  assert.match(result.primary.error, /SERVED_SELF_CHECK_FAILED/);
  assert(!fix.order.includes('stop:rollback'));
  assert.equal(contents(fix, index), 'new ' + index);
  // Candidate availability is no longer required to read previously sealed recovery bytes.
  fs.unlinkSync(fix.source(index));
  assert.equal((await profile.rollback({ planSha, run: 'new-task', hooks })).status, 'CODE_ROLLBACK_COMPLETE');
  checkRollback(fix);
});

control('pending and unknown served evidence remain pending and a known run directory is never overwritten', async fix => {
  const profile = fix.profile();
  const { planSha } = profile.prepare();
  const hooks = fix.hooks({ verifyServed: () => null });
  const directory = path.join(fix.root, 'recovery/already-there');
  fs.mkdirSync(directory);
  write(path.join(directory, 'unknown'), 'preserve');
  assert.equal((await profile.install({ planSha, run: 'already-there', hooks })).status, 'FAILED');
  assert.equal(fs.readFileSync(path.join(directory, 'unknown'), 'utf8'), 'preserve');
  const result = await profile.install({ planSha, run: 'pending-served', hooks });
  assert.equal(result.status, 'CODE_INSTALLED_SELF_CHECK_PENDING');
  assert.equal(contents(fix, index), 'new ' + index);
});

test('guarded 94/98-row metadata and production CLI refusal', {
  skip: process.env.FAMS_NATIVE_PUBLICATION_GUARDED_METADATA !== '1',
}, () => {
  const observation = JSON.parse(fs.readFileSync(scopePath));
  const combinedPath = path.join(path.dirname(scopePath), 'SC_NORMAL_LIFECYCLE_FILE_SCOPE_LIVE_HANDOFF_20261202.json');
  const combinedBytes = fs.readFileSync(combinedPath);
  const combinedScope = JSON.parse(combinedBytes);
  const previousScope = JSON.parse(fs.readFileSync(path.join(path.dirname(scopePath),
    'SC_NORMAL_LIFECYCLE_FILE_SCOPE_CODEX_FIX_20261202.json')));
  assert.deepEqual(combinedScope.rows, previousScope.rows, 'Only non-installed tool pins may change');
  assert.deepEqual(combinedScope.productScope, previousScope.productScope);
  const scopeSha = digest(combinedBytes);
  const permitted = [
    scopePath, combinedPath,
    ...['SF_NATIVE_PACKAGE_CODEX_ACCEPTANCE_20261202.md', 'SF_NATIVE_PACKAGE_INDEPENDENT_REVIEW_20261202.md']
      .map(name => path.join(path.dirname(scopePath), name)),
    ...[backend, frontend].map(job => path.join(candidateBase, job, manifest)),
    ...[...observation.backend, ...observation.frontend].flatMap(row => [path.join(target, row.path), row.source]),
    ...['mainline-native-publication.mjs', 'mainline-publication-safety.mjs', 'prepare-mainline-publication.mjs',
      'execute-mainline-publication.mjs'].map(name => fileURLToPath(new URL('./' + name, import.meta.url))),
    ...lifecycleFiles.flatMap(name => [path.join(target, name), path.join(combinedScope.sourceRoot, name)]),
    ...lifecycleToolFiles.map(name => path.join(combinedScope.sourceRoot, name)),
    '/home/administrator/.local/share/fams-platform/sb-account-candidate-20261130-v1/frontend-publication-v2.mjs',
  ];
  const guard = `
    import fs from 'node:fs';
    import net from 'node:net';
    import child from 'node:child_process';
    import path from 'node:path';
    import { syncBuiltinESMExports } from 'node:module';
    import { fileURLToPath } from 'node:url';
    const files = new Set(${JSON.stringify(permitted)});
    const dirs = new Set();
    for (const file of files) {
      for (let dir = path.dirname(file); dir !== '/'; dir = path.dirname(dir)) dirs.add(dir);
    }
    function deny() { throw Error('READ_ONLY_GUARD'); }
    const filename = value => value instanceof URL ? fileURLToPath(value) : value;
    for (const key of ['lstatSync', 'realpathSync']) {
      const read = fs[key];
      fs[key] = (file, ...args) => {
        if (!files.has(filename(file)) && !dirs.has(filename(file))) deny();
        return read(file, ...args);
      };
    }
    const open = fs.openSync;
    fs.openSync = (file, mode, ...args) => {
      const readFlags = Number.isInteger(mode) && !(mode & (fs.constants.O_WRONLY | fs.constants.O_RDWR |
        fs.constants.O_CREAT | fs.constants.O_TRUNC | fs.constants.O_APPEND));
      if (!files.has(filename(file)) || !(readFlags || mode === 'r')) deny();
      return open(file, mode, ...args);
    };
    const readdir = fs.readdirSync;
    fs.readdirSync = file => { if (!dirs.has(file)) deny(); return readdir(file); };
    for (const key of ['mkdirSync', 'writeFileSync', 'appendFileSync', 'unlinkSync', 'renameSync', 'linkSync']) fs[key] = deny;
    for (const key of ['spawn', 'spawnSync', 'exec', 'execSync', 'execFile', 'execFileSync', 'fork']) child[key] = deny;
    globalThis.fetch = deny;
    net.Socket.prototype.connect = deny;
    net.Server.prototype.listen = deny;
    process.kill = deny;
    syncBuiltinESMExports();
  `;
  const script = fileURLToPath(new URL('./mainline-native-publication.mjs', import.meta.url));
  const url = 'data:text/javascript;base64,' + Buffer.from(guard).toString('base64');
  const options = { encoding: 'utf8', timeout: 60000, maxBuffer: 512 * 1024 };
  const program = `const { nativePublication } = await import(${JSON.stringify(script)});
    const standalone = nativePublication().prepare();
    const combined = nativePublication(${JSON.stringify(scopeSha)}).prepare();
    console.log(JSON.stringify({ standalone, combined }));`;
  const full = spawnSync(process.execPath, ['--import', url, '--input-type=module', '-e', program], options);
  const logs = fs.mkdtempSync(controls + '/metadata-');
  const capture = (name, result) => {
    for (const [suffix, value] of [['stdout', result.stdout], ['stderr', result.stderr],
      ['exit', String(result.status) + '\n']]) fs.writeFileSync(path.join(logs, name + '.' + suffix), value ?? '');
  };
  capture('combined', full);
  console.log('Guarded metadata evidence: ' + logs);
  assert.equal(full.status, 0, full.stderr.split('\n').filter(line => line.length < 600).slice(0, 12).join('\n'));
  const { standalone: { plan, planSha }, combined } = JSON.parse(full.stdout);
  assert.equal(plan.status, 'PREPARED_NOT_AUTHORIZED');
  assert.match(planSha, /^[a-f0-9]{64}$/);
  assert(plan.notAnExecutionApproval);
  assert.deepEqual(plan.rows.map(row => row.path).sort(),
    [...observation.backend, ...observation.frontend].map(row => row.path).sort());
  assert.equal(plan.rows.at(-1).path, index);
  assert.equal(plan.rows.filter(row => row.previous === null && row.side === 'backend').length, 12);
  assert.equal(plan.rows.filter(row => row.previous?.sha256 !== row.next.sha256).length, 68);
  assert.deepEqual(combined.plan.rows.slice(0, 4).map(row => row.path), lifecycleFiles);
  assert.deepEqual(combined.plan.rows.slice(4), plan.rows);
  assert.equal(combined.plan.lifecycleScopeSha, scopeSha);
  assert.equal(combined.plan.status, 'PREPARED_NOT_AUTHORIZED');
  assert.notEqual(combined.planSha, planSha);
  const rejected = spawnSync(process.execPath, ['--import', url, script, 'install', '--root', '/tmp'], options);
  capture('cli-refused', rejected);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /READ_ONLY_CLI/);
});
