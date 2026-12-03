import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  exportCandidate, finishCandidate, normalApiOrigin, normalAppOrigin, preheatCorsPolicy,
  preheatPublicResources, preheatRequestKind, requireProjection, sha256, writeCandidateManifest,
  selectWorkflowPackageBase, workflowPackageBase, workflowPackageBaseline, workflowPackageConfig, workflowPackageScripts,
} from './native-candidate-artifacts.mjs';
import { applyWorkflowFreshnessOverlay, parseWorkflowFreshnessManifest, WORKFLOW_FRESHNESS_MANIFEST_RELATIVE,
  WORKFLOW_FRESHNESS_SOURCE_ROOT } from './native-workflow-source-inputs.mjs';

const parent = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), 'fams-native-artifact-controls-'));
const manifestName = 'native-candidate-manifest.json';
const schema = 'synthetic schema\n';
const apiPath = '/api/v1/alerts/unread?userId=default&limit=30';
const controls = [];
function check(name, run) {
  run();
  controls.push(name);
}

function makeFixture(name, mode = 'native-package', extraRecords = {}, workflow = null) {
  const top = path.join(parent, name);
  const work = path.join(top, 'work');
  const backend = mode !== 'preheat-package';
  const root = path.join(work, backend ? 'candidate' : 'candidate-source');
  const destination = path.join(top, 'retained');
  const publicFixture = 'synthetic public resource';
  const publicResources = Object.fromEntries(Object.keys(preheatPublicResources).map(name => [name, sha256(publicFixture)]));
  const packageBaseline = backend ? { generatedSchemaSha256: sha256(schema) } : { app: { files: 1 }, publicResources };
  const identity = { mode, jobId: backend ? 'fams-sb-transition-000' : 'fams-mainline-integration-000',
    sourceDigest: 'a'.repeat(64), packageBaseline, financialInputMapping: false, realInputs: [],
    toolchainManifestSha256: '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417',
    ...structuredClone(workflow?.identity ?? {}) };
  const cleanup = { jobId: identity.jobId, mode, exitCode: 0, [backend ? 'cleanupPassed' : 'cleanupVerified']: true };
  const records = backend ? {
    'dist/index.js': 'synthetic runtime', 'dist/runtime.test.js': 'synthetic excluded test',
    'dist/runtime.d.ts.map': 'synthetic excluded sourcemap',
    'package.json': '{}', 'package-lock.json': '{}', 'prisma/schema.prisma': schema,
    'node_modules/@prisma/client/package.json': '{}', 'node_modules/@prisma/client/default.js': 'synthetic wrapper',
    'node_modules/@prisma/client/runtime/library.js': 'synthetic library',
    'node_modules/.prisma/client/package.json': '{}', 'node_modules/.prisma/client/default.js': 'synthetic client',
    'node_modules/.prisma/client/index.js': 'synthetic generated entry', 'node_modules/.prisma/client/schema.prisma': schema,
    'node_modules/.prisma/client/libquery_engine-synthetic.node': 'synthetic engine marker',
  } : {
    'frontend/dist/index.html': 'synthetic entry', 'frontend/dist/fams-user-guide.html': 'synthetic guide',
    'frontend/dist/assets/app.js': 'synthetic app bundle', 'frontend/dist/assets/app.js.map': 'excluded source map',
    'frontend/platform-readonly/runtime.mjs': 'synthetic readonly runtime',
    'frontend/package.json': '{}', 'frontend/package-lock.json': '{}', 'frontend/vite.config.ts': 'synthetic Vite config',
    'frontend/qqq-sealed-preview.mjs': 'synthetic sealed preview', 'frontend/mainline-readonly-plugin.mjs': 'synthetic plugin',
    'frontend/src/qqq-six-chart/main.tsx': 'synthetic fixed adapter input',
    ...Object.fromEntries(Object.keys(publicResources).map(name => ['frontend/dist/' + name, publicFixture])),
    'backend/scripts/research/qqq-research/feedback_revision/adapter.mjs': 'synthetic adapter A',
    'backend/scripts/research/qqq-research/deployment_v2/adapter.mjs': 'synthetic adapter B',
    'backend/scripts/research/qqq-research/app_integration/accepted-app-adapter.mjs': 'synthetic adapter C',
  };
  Object.assign(records, extraRecords);
  const put = (name, content) => {
    const file = path.join(root, name);
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
    fs.writeFileSync(file, content, { flag: 'wx', mode: 0o600 });
  };
  for (const [name, content] of Object.entries(records)) put(name, content);
  fs.mkdirSync(path.join(work, 'results'), { mode: 0o700 });
  const build = backend ? {} : {
    indexSha256: sha256(records['frontend/dist/index.html']),
    guideSha256: sha256(records['frontend/dist/fams-user-guide.html']),
    runtime: { sha256: sha256(records['frontend/platform-readonly/runtime.mjs']) },
    artifacts: [{ path: 'assets/app.js', bytes: records['frontend/dist/assets/app.js'].length,
      sha256: sha256(records['frontend/dist/assets/app.js']) }],
  };
  writeCandidateManifest(work, identity, workflow?.build ?? build);
  const manifestFile = path.join(work, 'results', manifestName);
  const manifest = JSON.parse(fs.readFileSync(manifestFile, 'utf8'));
  const updateManifest = change => {
    change(manifest);
    fs.writeFileSync(manifestFile, JSON.stringify(manifest));
  };
  const copy = options => exportCandidate(work, destination, identity, options);
  const finish = (changes = {}) => finishCandidate(destination, identity, manifest, changes.cleanup ?? cleanup,
    changes.scopeExit ?? 0, changes.cleanupExit ?? 0, changes.options);
  const marker = path.join(destination, 'ARTIFACTS_RETAINED');
  const noMarker = () => assert.equal(fs.existsSync(marker), false);
  return { top, root, destination, identity, cleanup, manifest, put, updateManifest, copy, finish, marker, noMarker };
}

function workflowFixtureInputs() {
  const lockPath = path.resolve('backend/package-lock.json');
  const files = selectWorkflowPackageBase(workflowPackageBase, lockPath);
  const sourceRoot = WORKFLOW_FRESHNESS_SOURCE_ROOT;
  const manifest = parseWorkflowFreshnessManifest(fs.readFileSync(path.join(sourceRoot, WORKFLOW_FRESHNESS_MANIFEST_RELATIVE)));
  const overlay = applyWorkflowFreshnessOverlay({ files, repo: workflowPackageBase, sourceRoot, manifest });
  const snapshot = ['native-workflow-source-inputs.mjs', 'run-native-backend-build.mjs', 'native-candidate-artifacts.mjs'];
  for (const name of snapshot) {
    const relative = 'scripts/' + name;
    const bytes = fs.readFileSync(relative);
    files.set(relative, { path: relative, bytes: bytes.length, sha256: sha256(bytes) });
  }
  const sourceFiles = [...files.values()].sort((a, b) => a.path.localeCompare(b.path));
  const runtimeScripts = Object.fromEntries(['research-sandbox.sh', 'run-sb-transition-isolated.sh', 'prepare-sb-transition-job.mjs',
    'validate-sb-source-snapshot.mjs', 'native-workflow-source-inputs.mjs', 'native-candidate-artifacts.mjs']
    .map(name => [name, sha256(fs.readFileSync('scripts/' + name))]));
  const packageBaseline = workflowPackageBaseline(sourceFiles, overlay);
  const sourceDigest = sha256(sourceFiles.map(row => `${row.sha256}  ${row.path}\n`).join(''));
  const identity = { packageBaseline, sourceDigest, sourceFiles, runtimeScripts, workflowFreshnessOverlay: overlay };
  const formattedSchema = fs.readFileSync(path.join(path.dirname(workflowPackageBase),
    '../jobs/fams-sb-transition-851/results/generated-client-schema.prisma'));
  const records = {
    'package.json': fs.readFileSync(path.join(workflowPackageBase, 'backend/package.json')),
    'package-lock.json': fs.readFileSync(lockPath),
    'prisma/schema.prisma': formattedSchema,
    'node_modules/.prisma/client/schema.prisma': formattedSchema,
    [workflowPackageConfig.path.slice('backend/'.length)]: fs.readFileSync(files.get(workflowPackageConfig.path).inputSource),
  };
  const build = {
    entrypoint: 'backend/dist/index.js', sourceSchemaSha256: packageBaseline.sourceSchemaSha256,
    generatedSchemaSha256: sha256(formattedSchema), formattedSchemaSha256: sha256(formattedSchema), modelCount: 99,
    compilerChecks: ['format-task-schema', 'generate-native-client', 'strict-native-types', 'compile-native-backend']
      .map(name => ({ name, exitCode: 0, signal: null, error: null })),
    externalRequirements: { runtimePackages: { targetVerified: false } },
  };
  return { identity, records, build };
}

try {
  for (const mode of ['native-package', 'preheat-package']) {
    check(`positive manifest/copy/readback/cleanup and final marker: ${mode}`, () => {
      const f = makeFixture(mode, mode);
      f.copy();
      f.noMarker();
      for (const row of f.manifest.files) {
        const bytes = fs.readFileSync(path.join(f.destination, row.path));
        assert.equal(bytes.length, row.bytes);
        assert.equal(sha256(bytes), row.sha256);
      }
      assert(!f.manifest.files.some(row => /\.(test\.js|map)$/.test(row.path)));
      f.finish();
      assert(fs.lstatSync(f.marker).isDirectory());
    });
  }
  for (const suffix of ['js', 'wasm']) {
    check(`Prisma SQLite runtime ${suffix} is code, not a database`, () => {
      const relative = `node_modules/@prisma/client/runtime/query_engine_bg.sqlite.${suffix}`;
      const f = makeFixture(`sqlite-runtime-${suffix}`, 'native-package', { [relative]: 'synthetic runtime code' });
      assert(f.manifest.files.some(row => row.path === 'backend/' + relative));
      f.copy();
      assert.equal(fs.readFileSync(path.join(f.destination, 'backend', relative), 'utf8'), 'synthetic runtime code');
      f.finish();
      assert(fs.lstatSync(f.marker).isDirectory());
    });
  }
  const workflow = workflowFixtureInputs();
  const workflowFixture = name => makeFixture(name, 'workflow-package', workflow.records, workflow);
  check('workflow package binds 851, the final overlay, scripts and one exact config through retention', () => {
    const f = workflowFixture('workflow-positive');
    f.copy();
    f.noMarker();
    f.finish();
    assert(fs.lstatSync(f.marker).isDirectory());
    assert.equal(f.manifest.targetDependenciesVerified, false);
    assert.deepEqual(f.manifest.files.filter(row => row.path.startsWith('backend/config/')), [workflowPackageConfig]);
    assert.deepEqual(f.manifest.sourceScripts, workflowPackageScripts(f.identity));
    const baseline = f.manifest.packageBaseline;
    assert.equal(baseline.baselineSnapshot.application.files, 800);
    assert.equal(baseline.application.files, 804);
    assert.deepEqual(baseline.overlay.entries.filter(row => row.base === null).map(row => row.path), [
      'backend/src/routes/alipayComparisonPartial.test.ts',
      'backend/src/services/portfolio-backtest/alipayPortfolioComparisonHtml.test.ts',
      'backend/src/services/review/alipayResearchWorkflowHistoryOnly.test.ts',
    ]);
  });
  check('workflow baseline rejects an altered snapshot index and a linked index', () => {
    const index = path.join(parent, 'SHA256SUMS');
    const lockFile = path.resolve('backend/package-lock.json');
    fs.writeFileSync(index, 'incorrect index');
    assert.throws(() => selectWorkflowPackageBase(parent, lockFile), /851 source index/);
    fs.unlinkSync(index);
    fs.symlinkSync(path.join(workflowPackageBase, 'SHA256SUMS'), index);
    assert.throws(() => selectWorkflowPackageBase(parent, lockFile), /PACKAGE_FILE_REFUSED/);
  });
  for (const [name, modify, error] of [
    ['old freshness mode', f => f.identity.mode = 'workflow-freshness', /PACKAGE_PROFILE_REFUSED/],
    ['old package mode', f => f.identity.mode = 'native-package', /MANIFEST_IDENTITY_REFUSED/],
    ['old package cannot allow workflow config', f => {
      f.identity.mode = 'native-package';
      f.updateManifest(m => m.mode = 'native-package');
    }, /MANIFEST_ROW_REFUSED/],
    ['base drift', f => {
      f.identity.workflowFreshnessOverlay.entries[0].base.bytes++;
      f.updateManifest(m => m.packageBaseline = f.identity.packageBaseline);
    }, /BASELINE_INVALIDATED:851/],
    ['existing source marked as newly added', f => {
      f.identity.workflowFreshnessOverlay.entries.find(row => row.path.endsWith('/alipayPortfolioComparisonHtml.ts')).base = null;
      f.updateManifest(m => m.packageBaseline = f.identity.packageBaseline);
    }, /BASELINE_INVALIDATED:851 application:count=799/],
    ['off-manifest backend source', f => {
      f.identity.sourceFiles.push({ path: 'backend/src/extra.ts', bytes: 5, sha256: sha256('extra') });
      f.identity.sourceDigest = sha256(f.identity.sourceFiles.map(row => `${row.sha256}  ${row.path}\n`).join(''));
      f.updateManifest(m => m.sourceDigest = f.identity.sourceDigest);
    }, /BASELINE_INVALIDATED:final workflow application:count=805/],
    ['overlay drift', f => {
      f.identity.workflowFreshnessOverlay.manifestSha256 = '0'.repeat(64);
      f.updateManifest(m => m.packageBaseline = f.identity.packageBaseline);
    }, /BASELINE_INVALIDATED:workflow overlay/],
    ['config hash drift', f => f.updateManifest(m => m.files.find(row => row.path === workflowPackageConfig.path).sha256 = '0'.repeat(64)), /BYTES_MISMATCH/],
    ['config size drift', f => f.updateManifest(m => m.files.find(row => row.path === workflowPackageConfig.path).bytes++), /BYTES_MISMATCH/],
    ['config hardlink', f => fs.linkSync(path.join(f.root, workflowPackageConfig.path.slice('backend/'.length)), path.join(f.top, 'linked')), /PACKAGE_FILE_REFUSED/],
    ['extra config', f => f.put('config/asset-strategies/extra.json', '{}'), /DESTINATION_SET_MISMATCH/],
    ['failed compile', f => f.updateManifest(m => m.build.compilerChecks[3].exitCode = 1), /BUILD_IDENTITY_REFUSED/],
  ]) {
    check(`workflow rejects ${name}`, () => {
      const f = workflowFixture('workflow-' + controls.length);
      modify(f);
      assert.throws(() => f.copy(), error);
      f.noMarker();
    });
  }
  check('workflow does not mark retention without cleanup and a complete readback', () => {
    const f = workflowFixture('workflow-no-ready');
    f.copy();
    assert.throws(() => f.finish({ cleanupExit: 1 }), /LAUNCH_OR_CLEANUP_FAILED/);
    f.noMarker();
    fs.unlinkSync(path.join(f.destination, workflowPackageConfig.path));
    assert.throws(() => f.finish(), /ENOENT/);
    f.noMarker();
  });
  for (const [name, modify, error] of [
    ['missing payload', f => fs.unlinkSync(path.join(f.root, 'dist/index.js')), /REQUIRED_COMPONENT_MISSING/],
    ['missing manifest row', f => f.updateManifest(m => m.files = m.files.filter(row => row.path !== 'backend/dist/index.js')), /SOURCE_SET_MISMATCH/],
    ['hash mismatch', f => f.updateManifest(m => m.files.find(row => row.path === 'backend/dist/index.js').sha256 = '0'.repeat(64)), /BYTES_MISMATCH/],
    ['length mismatch', f => f.updateManifest(m => m.files.find(row => row.path === 'backend/dist/index.js').bytes++), /BYTES_MISMATCH/],
    ['extra runtime file', f => f.put('dist/unlisted.js', 'unexpected runtime output'), /SOURCE_SET_MISMATCH/],
    ['non-artifact log', f => f.put('dist/private.log', 'synthetic log'), /PATH_REFUSED/],
    ['non-artifact DB sidecar', f => f.put('dist/example.db-wal', 'synthetic sidecar'), /PATH_REFUSED/],
    ['SQLite database beside Prisma runtime is refused', f => f.put('node_modules/@prisma/client/runtime/query_engine_bg.sqlite', 'synthetic database'), /PATH_REFUSED/],
    ['SQLite-looking JS outside the exact Prisma runtime is refused', f => f.put('dist/query_engine_bg.sqlite.js', 'synthetic unapproved file'), /PATH_REFUSED/],
    ['non-artifact environment', f => f.put('dist/.env', 'synthetic environment'), /PATH_REFUSED/],
    ['source symlink', f => fs.symlinkSync('index.js', path.join(f.root, 'dist/link.js')), /FILE_REFUSED/],
    ['source directory symlink', f => fs.symlinkSync('dist', path.join(f.root, 'dist/directory-link')), /FILE_REFUSED/],
    ['source hardlink', f => fs.linkSync(path.join(f.root, 'dist/index.js'), path.join(f.root, 'dist/hard.js')), /FILE_REFUSED|SOURCE_SET_MISMATCH/],
    ['case collision in source', f => f.put('dist/Index.js', 'case collision'), /PATH_COLLISION/],
    ['wrong job manifest', f => f.updateManifest(m => m.jobId = 'fams-sb-transition-001'), /MANIFEST_IDENTITY_REFUSED/],
  ]) {
    check(name, () => {
      const f = makeFixture(String(controls.length));
      modify(f);
      assert.throws(() => f.copy(), error);
      f.noMarker();
    });
  }
  for (const name of ['../escape.js', '/absolute.js', 'backend/dist/name.js:stream', 'backend/dist/NUL.js', 'backend/dist/x.js.']) {
    check(`manifest path refusal: ${name}`, () => {
      const f = makeFixture(String(controls.length));
      f.updateManifest(m => m.files.push({ ...m.files[0], path: name }));
      assert.throws(() => f.copy(), /PATH_REFUSED/);
      f.noMarker();
    });
  }
  for (const name of ['backend/dist/index.js', 'backend/Dist/other.js']) {
    check(`manifest collision: ${name}`, () => {
      const f = makeFixture(String(controls.length));
      f.updateManifest(m => m.files.push({ ...m.files[0], path: name }));
      assert.throws(() => f.copy(), /PATH_COLLISION/);
      f.noMarker();
    });
  }
  check('existing destination preserved on retry', () => {
    const f = makeFixture('existing');
    f.copy();
    f.finish();
    const recorded = fs.readFileSync(path.join(f.destination, manifestName));
    assert.throws(() => f.copy(), /DESTINATION_EXISTS/);
    assert.throws(() => f.finish(), /DESTINATION_SET_MISMATCH/);
    assert.deepEqual(fs.readFileSync(path.join(f.destination, manifestName)), recorded);
    assert(fs.existsSync(f.marker));
  });
  check('unknown destination spelling preserved', () => {
    const f = makeFixture('existing-case');
    const unknown = path.join(f.top, 'RETAINED');
    fs.writeFileSync(unknown, 'unknown original', { flag: 'wx' });
    assert.throws(() => f.copy(), /DESTINATION_EXISTS/);
    assert.equal(fs.readFileSync(unknown, 'utf8'), 'unknown original');
    f.noMarker();
  });
  check('target parent symlink refused', () => {
    const f = makeFixture('target-link');
    const link = path.join(parent, 'linked-parent');
    fs.symlinkSync(f.top, link);
    assert.throws(() => exportCandidate(path.join(f.top, 'work'), path.join(link, 'retained'), f.identity),
      /DIRECTORY_REFUSED/);
    f.noMarker();
  });
  check('public resource digest drift rejects App package', () => {
    const f = makeFixture('public-drift', 'preheat-package');
    const name = Object.keys(preheatPublicResources)[0];
    f.updateManifest(m => m.files.find(row => row.path === 'frontend/dist/' + name).sha256 = '0'.repeat(64));
    assert.throws(() => f.copy(), /BUILD_FILE_IDENTITY_REFUSED/);
    f.noMarker();
  });
  check('unlisted App asset tree cannot consume held evidence', () => {
    const f = makeFixture('public-unlisted', 'preheat-package');
    f.put('frontend/dist/human-acceptance-guide/backtest-result.png', 'synthetic unlisted frozen screenshot fixture');
    assert.throws(() => f.copy(), /UNEXPECTED_OUTPUT/);
    f.noMarker();
  });
  check('copy interruption preserves a partial package with no successful export receipt', () => {
    const f = makeFixture('copy-failure');
    let copies = 0;
    assert.throws(() => f.copy({ beforeCopy: () => { if (++copies === 2) throw Error('injected copy failure'); } }), /injected copy failure/);
    assert(fs.existsSync(path.join(f.destination, f.manifest.files[0].path)));
    assert(!fs.existsSync(path.join(f.destination, 'export-receipt.json')));
    f.noMarker();
  });
  for (const [name, changes] of [
    ['runtime exit nonzero', { scopeExit: 1 }], ['runtime timeout propagation', { scopeExit: 124 }],
    ['cleanup invocation failed', { cleanupExit: 3 }], ['cleanup receipt false', { cleanup: { cleanupPassed: false } }],
  ]) {
    check(name, () => {
      const f = makeFixture(String(controls.length));
      f.copy();
      assert.throws(() => f.finish(changes), /LAUNCH_OR_CLEANUP_FAILED/);
      f.noMarker();
    });
  }
  check('marker write failure leaves no completion marker and preserves copied bytes', () => {
    const f = makeFixture('marker-failure');
    f.copy();
    const before = fs.readFileSync(path.join(f.destination, manifestName));
    assert.throws(() => f.finish({ options: { mark: () => { throw Error('injected marker failure'); } } }), /injected marker failure/);
    assert.deepEqual(fs.readFileSync(path.join(f.destination, manifestName)), before);
    f.noMarker();
  });
  for (const [name, change, reason] of [
    ['target payload drift', f => fs.writeFileSync(path.join(f.destination, 'backend/dist/index.js'), 'bad'), /BYTES_MISMATCH/],
    ['unknown target object', f => fs.writeFileSync(path.join(f.destination, 'surprise'), 'unknown'), /DESTINATION_SET_MISMATCH/],
  ]) {
    check(name, () => {
      const f = makeFixture(String(controls.length));
      f.copy();
      change(f);
      assert.throws(() => f.finish(), reason);
      f.noMarker();
    });
  }
  check('projection matches canonical path/bytes/hash regardless of order or extra metadata', () => {
    const rows = [{ path: 'b', bytes: 2, sha256: 'b' }, { path: 'a', bytes: 1, sha256: 'a', extra: 'ignored' }];
    const pinned = sha256(JSON.stringify([{ path: 'a', bytes: 1, sha256: 'a' }, rows[0]]));
    assert.deepEqual(requireProjection(rows, () => true, 2, pinned, 'fixture'), { files: 2, sha256: pinned });
    assert.throws(() => requireProjection(rows, () => false, 2, pinned, 'fixture'), /BASELINE_INVALIDATED/);
  });
  const classify = (method, origin, suffix, document = false, crossOrigin = true) => preheatRequestKind({
    method, url: new URL(origin + suffix), document, crossOrigin, hasAsset: name => name === '/assets/app.js',
    shellReads: new Map([[apiPath, []]]), operationReads: new Map([['/operations/id?userId=default', 'id']]), submitPath: '/operations',
  });
  for (const [label, method, origin, suffix, expected, document, crossOrigin] of [
    ['known asset', 'GET', normalAppOrigin, '/assets/app.js', 'asset'],
    ['known document', 'GET', normalAppOrigin, '/dashboard', 'asset', true],
    ['normal cross-origin shell', 'GET', normalApiOrigin, apiPath, 'cors-shell'],
    ['normal preflight route', 'OPTIONS', normalApiOrigin, apiPath, 'cors-preflight'],
    ['same-origin relative operation read', 'GET', normalAppOrigin, '/operations/id?userId=default', 'read'],
    ['same-origin relative operation submit', 'POST', normalAppOrigin, '/operations', 'submit'],
    ['old same-origin shell', 'GET', normalAppOrigin, apiPath, 'shell', false, false],
    ['wrong API origin', 'GET', 'http://127.0.0.1:4000', apiPath, null],
    ['old origin in normal mode', 'GET', normalAppOrigin, apiPath, null],
    ['asset on API origin', 'GET', normalApiOrigin, '/assets/app.js', null],
    ['foreign user query', 'GET', normalApiOrigin, apiPath.replace('default', 'foreign'), null],
    ['unknown path', 'GET', normalApiOrigin, '/api/unknown', null],
    ['unknown operation method', 'PATCH', normalAppOrigin, '/operations', null],
    ['unexpected API method', 'POST', normalApiOrigin, apiPath, null],
    ['API document rejected', 'GET', normalApiOrigin, apiPath, null, true],
  ]) check(`route: ${label}`, () => assert.equal(classify(method, origin, suffix, document, crossOrigin), expected));

  const allowed = { method: 'OPTIONS', suffix: apiPath, host: 'localhost:4000', origin: normalAppOrigin,
    requestedMethod: 'GET', requestedHeaders: 'content-type' };
  for (const [label, changes, expected] of [
    ['allowed read', { method: 'GET' }, 200], ['allowed OPTIONS', {}, 204],
    ['absent origin', { origin: undefined }, 403], ['wrong origin', { origin: 'http://localhost:4173' }, 403],
    ['wrong host', { host: '127.0.0.1:4000' }, 403], ['wrong path', { suffix: '/api/unknown' }, 404],
    ['wrong method', { method: 'POST' }, 405], ['wrong requested method', { requestedMethod: 'POST' }, 405],
    ['wrong requested header', { requestedHeaders: 'x-fams-denied' }, 403],
    ['extra requested header', { requestedHeaders: 'content-type,x-fams-denied' }, 403],
  ]) check(`CORS: ${label}`, () => assert.equal(preheatCorsPolicy({ ...allowed, ...changes }).status, expected));
  console.log(JSON.stringify({ passed: controls.length, controls }, null, 2));
} finally {
  fs.rmSync(parent, { recursive: true });
  assert.equal(fs.existsSync(parent), false);
}
