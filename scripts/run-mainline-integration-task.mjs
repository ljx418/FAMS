import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import net from 'node:net';
import { spawn } from 'node:child_process';
import { classifyTypecheck } from './mainline-type-baseline.mjs';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
assert.equal(process.cwd(), '/repo/backend');
const mode = process.argv[2], out = '/work/results';
const preheatPackage = mode === 'preheat-package';
const preheatUi = mode === 'preheat-ui' || preheatPackage;
const packageTools = preheatPackage ? await import('./native-candidate-artifacts.mjs') : null;
const uiMode = mode === 'ui' || mode === 'sc-ui' || preheatUi;
fs.mkdirSync(out, { recursive: true });
const identity = JSON.parse(fs.readFileSync('/work/source-identity.json', 'utf8'));
const offlinePackage = preheatPackage && identity.jobId === 'fams-mainline-integration-088';
if (preheatPackage) assert.equal(identity.packageBaseline.verification, offlinePackage ? 'strict_frontend_build_only' : undefined);
if (mode === 'preheat-ui' && identity.jobId === 'fams-mainline-integration-089')
  assert.equal(identity.sourceBinding, 'retained_performance_frontend_without_financial_inputs');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const save = (name, value) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2) + '\n');
function observePackageLimits() {
  const events = name => Object.fromEntries(fs.readFileSync('/limits/' + name, 'utf8').trim().split('\n')
    .map(line => line.split(/\s+/)).map(([key, value]) => [key, Number(value)]));
  const observation = { tasks: events('pids.events'), memory: events('memory.events'),
    memoryPeakBytes: Number(fs.readFileSync('/limits/memory.peak', 'utf8')) };
  if (observation.tasks.max || observation.memory.max || observation.memory.oom || observation.memory.oom_kill) {
    save('resource-limit.json', { status: 'failed', reason: 'PACKAGE_CGROUP_LIMIT_EVENT', ...observation });
    process.exit(3);
  }
  return observation;
}
const packageMonitor = offlinePackage ? setInterval(observePackageLimits, 250) : null;
packageMonitor?.unref();
const typePolicies = [];
function typePolicy(target, name, result) {
  const policy = classifyTypecheck(target, { ...result,
    stdout: fs.readFileSync(`${out}/${name}.stdout.log`, 'utf8'), stderr: fs.readFileSync(`${out}/${name}.stderr.log`, 'utf8'),
    sourceFiles: identity.sourceFiles, toolchainManifestSha256: identity.toolchainManifestSha256 });
  typePolicies.push({ target, ...policy }); save(`${name}-policy.json`, policy);
  return policy;
}
const remaining = identity.accounting.diskLimitBytes - identity.accounting.observedOwnDiskBytesBeforeRun - identity.sourceBytes;
function bytes(directory) {
  let count = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === '.sandbox-root') continue;
    const file = path.join(directory, entry.name), stat = fs.lstatSync(file);
    if (!stat.isSymbolicLink()) count += stat.isDirectory() ? bytes(file) : stat.size;
  }
  return count;
}
const diskGuard = setInterval(() => {
  if (bytes('/work') > remaining) {
    save('resource-limit.json', { status: 'failed', reason: 'NEW_DISK_LIMIT_REACHED' });
    process.exit(3);
  }
}, 2000);
diskGuard.unref();
const execute = async (name, args, cwd = '/repo/backend', extraEnv = {}, failFast = true) => {
  const stdout = fs.openSync(`${out}/${name}.stdout.log`, 'a'), stderr = fs.openSync(`${out}/${name}.stderr.log`, 'a');
  console.log(`START ${name}`);
  const child = spawn(process.execPath, args, { cwd, env: { ...process.env, ...extraEnv }, stdio: ['ignore', stdout, stderr] });
  try {
    const result = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })); });
    save(`${name}-exit.json`, result);
    console.log(`END ${name} ${result.code}`);
    if (failFast) assert.equal(result.code, 0, `${name} failed; see complete stdout/stderr`);
    return result;
  } finally { fs.closeSync(stdout); fs.closeSync(stderr); }
};
async function waitForSocket(server, port) {
  for (let attempt = 0; attempt < 100; attempt++) {
    if (server.exitCode !== null || server.signalCode) break;
    const ready = await new Promise(resolve => {
      const socket = net.connect({ host: '127.0.0.1', port }); socket.setTimeout(300);
      const finish = result => { socket.destroy(); resolve(result); };
      socket.once('connect', () => finish(true)); socket.once('error', () => finish(false)); socket.once('timeout', () => finish(false));
    });
    if (ready) return;
    await new Promise(resolve => setTimeout(resolve, 100));
  }
  throw new Error(`ISOLATED_SERVER_NOT_READY:${port}`);
}
async function stopChild(child, exited) {
  if (child.exitCode === null && !child.signalCode) child.kill('SIGTERM');
  const stopped = await Promise.race([exited, new Promise(resolve => setTimeout(() => resolve(null), 3000))]);
  if (stopped === null) child.kill('SIGKILL');
  await exited;
}

async function finishCleanup(steps, primaryError, record) {
  const failures = [];
  for (const [name, cleanup] of steps) {
    try { await cleanup(); } catch (error) { failures.push({ name, error: String(error) }); }
  }
  if (!failures.length) return;
  try { await record({ primaryError: primaryError ? String(primaryError) : null, failures }); }
  catch (error) { failures.push({ name: 'cleanup-receipt', error: String(error) }); }
  try { console.error('UI_CLEANUP_FAILURES', JSON.stringify(failures)); } catch { /* retain the original failure */ }
  if (!primaryError) throw new AggregateError(failures.map(row => new Error(`${row.name}: ${row.error}`)), 'UI cleanup failed');
}

async function verifyCleanupControls() {
  const attempted = [], original = new Error('synthetic primary failure');
  let primary;
  await assert.rejects(async () => {
    try { throw original; } catch (error) { primary = error; throw error; }
    finally {
      await finishCleanup([
        ['first', () => { attempted.push('first'); throw new Error('synthetic stop failure'); }],
        ['second', () => { attempted.push('second'); }],
      ], primary, () => { throw new Error('synthetic receipt failure'); });
    }
  }, error => error === original);
  assert.deepEqual(attempted, ['first', 'second']);
  await assert.rejects(() => finishCleanup([['only', () => { throw new Error('synthetic close failure'); }]], null, () => {}), /UI cleanup failed/);
  await finishCleanup([['success', () => {}]], null, () => { throw new Error('successful cleanup must not write a failure'); });
  save('cleanup-error-controls.json', { primaryErrorPreserved: true, allStepsAttempted: true, receiptFailurePreserved: true,
    cleanupFailureCannotPass: true, normalCleanupPassed: true, fixture: 'pure injected closures; no real process or data' });
}

function scCheckArguments(id, driver, options, output) {
  return id === 'served' ? ['/repo/scripts/' + driver, '--sc']
    : ['/repo/scripts/' + driver, ...options, '--base', 'http://127.0.0.1:4173', '--out', output];
}

if (mode === 'isolation') {
  const refused = [];
  for (const target of ['/repo/docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json', '/repo/scripts/run-mainline-integration-task.mjs']) {
    let fd, denial = false;
    try { fd = fs.openSync(target, 'r+'); } catch (error) { denial = ['EROFS', 'EACCES', 'EPERM'].includes(error.code); }
    finally { if (fd !== undefined) fs.closeSync(fd); }
    assert.equal(denial, true); refused.push(target);
  }
  for (const target of ['/mnt/c', '/home/administrator/.local/share/fams-research', '/repo/backend/data', '/repo/.git', '/repo/frontend/.env']) assert.equal(fs.existsSync(target), false);
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2).filter(s => s.includes(':')).map(s => s.split(':')[0].trim());
  assert.deepEqual(interfaces, ['lo']);
  assert.equal(fs.existsSync('/repo/docs/g1-input'), false);
  save('isolation-checks.json', { writesRefused: refused, interfaces, protectedPathsAbsent: true, financialInputParsing: false, businessDatabaseMapped: false });
  assert.deepEqual(scCheckArguments('served', 'verify-mainline-served.mjs', ['--sc'], out), ['/repo/scripts/verify-mainline-served.mjs', '--sc']);
  assert.deepEqual(scCheckArguments('saved-run', 'verify-sc-saved-run.mjs', [], out),
    ['/repo/scripts/verify-sc-saved-run.mjs', '--base', 'http://127.0.0.1:4173', '--out', out]);
  save('sc-driver-argument-controls.json', { explicitServedHasNoLiveArguments: true, nonServedArgumentsPreserved: true,
    servedOnlyReuse: 'existing single browser-ui result; no second served invocation' });
  await execute('publication-safety-controls', ['/repo/scripts/verify-mainline-publication-safety.mjs']);
  await execute('sc-publication-controls', ['/repo/scripts/verify-sc-publication-controls.mjs', '/repo/scripts/sc-publication-fixtures']);
  await execute('served-lifecycle-controls', ['/repo/scripts/verify-mainline-served-controls.mjs']);
} else if (mode === 'transport' || mode === 'transport-index') {
  assert.equal(identity.financialInputMapping, false);
  for (const target of ['/mnt/c', '/home/administrator/.local/share/fams-research', '/repo/backend/data', '/repo/.git', '/repo/frontend/.env', '/repo/docs/g1-input']) {
    assert.equal(fs.existsSync(target), false);
  }
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2).filter(s => s.includes(':')).map(s => s.split(':')[0].trim());
  assert.deepEqual(interfaces, ['lo']);
  save('transport-isolation-checks.json', { interfaces, protectedPathsAbsent: true, financialInputMapping: false,
    productAcceptance: false, fixture: mode === 'transport' ? 'eight hash-pinned technical assets and synthetic documents only'
      : '056 hash-pinned actual index and assets; duplicate mode only; all business API refused' });
  if (mode === 'transport') await execute('native-cors-minimal', ['/repo/scripts/diagnose-native-cors.mjs']);
  await execute('navigation-transport', ['/repo/scripts/diagnose-sc-navigation-transport.mjs',
    ...(mode === 'transport-index' ? ['--actual-index-only'] : [])]);
} else if (mode === 'report') {
  await execute('report-selfcheck', ['/repo/scripts/verify-mainline-integration-report.mjs']);
} else if (mode === 'preheat-ui' && identity.retainedFrontend) {
  if (identity.sourceBinding === 'retained_performance_frontend_without_financial_inputs') {
    await execute('actual-performance-retained-ui', ['/repo/scripts/verify-actual-performance-retained-ui.mjs']);
  } else {
    await execute('comparison-retained-ui', ['/repo/scripts/verify-comparison-retained-ui.mjs']);
  }
} else {
  if (['component', 'final'].includes(mode)) {
    const typeProject = await execute('typecheck-backend', ['/repo/backend/node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json'], '/repo/backend', {}, false);
    const backendTypes = typePolicy('backend', 'typecheck-backend', typeProject);
    const typeRunner = await execute('typecheck-component-runner', ['/repo/backend/node_modules/typescript/bin/tsc', '--noEmit', '--target', 'ES2022', '--module', 'ESNext', '--moduleResolution', 'bundler', '--strict', '--skipLibCheck', '--esModuleInterop', '--noUnusedLocals', '--noUnusedParameters', 'scripts/platform/verify-mainline-integration.ts', 'scripts/platform/mainline-integration-test-host.ts'], '/repo/backend', {}, false);
    const component = await execute('component', ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs', '/repo/backend/scripts/platform/verify-mainline-integration.ts', '--input-root', '/repo/docs/g1-input', '--repository-root', '/repo', '--report', `${out}/mainline-integration-component.json`], '/repo/backend', {}, false);
    assert.ok(backendTypes.affectedTypesPassed && [typeRunner, component].every(result => result.code === 0), 'component verification has new type/contract failures; see each raw exit receipt and separate legacy policy');
  }
  if (uiMode || mode === 'final') {
    if (preheatUi) {
      assert.equal(identity.financialInputMapping, false);
      if (preheatPackage) assert.deepEqual(identity.realInputs, []);
      assert.equal(identity.sourceBinding, 'current_native_code_without_financial_inputs');
      assert.equal(identity.buildComposition.profile, 'current_native');
      for (const forbidden of ['/repo/docs/g1-input', '/mnt/c', '/repo/backend/data', '/repo/.git', '/repo/frontend/.env']) {
        assert.equal(fs.existsSync(forbidden), false, `preheat component fixture exposed ${forbidden}`);
      }
      save('preheat-ui-isolation.json', { financialInputMapping: false, currentNativeDashboard: true,
        realBusinessServiceUsed: false, syntheticComponentOnly: true });
    }
    await verifyCleanupControls();
    if (mode === 'sc-ui') {
      await execute('sc-client-deadline-controls', ['/repo/scripts/verify-sc-research-consumption.mjs', '--client-controls-only']);
    }
    const frontendTypes = await execute('typecheck-frontend', ['/repo/frontend/node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.json'], '/repo/frontend', {}, false);
    const frontendTypePolicy = typePolicy('frontend', 'typecheck-frontend', frontendTypes);
    if (preheatPackage) assert.equal(frontendTypePolicy.fullProjectStatus, 'passed',
      'native package requires a clean raw frontend typecheck after the released compatibility fix');
    const candidate = '/work/candidate-source', frontend = `${candidate}/frontend`;
    fs.mkdirSync(frontend, { recursive: true });
    fs.cpSync('/repo/frontend/src', `${frontend}/src`, { recursive: true });
    for (const name of ['index.html', 'vite.config.ts', 'qqq-sealed-preview.mjs', 'mainline-readonly-plugin.mjs', 'package.json', 'tsconfig.json', 'tsconfig.node.json', 'postcss.config.js', 'tailwind.config.js']) fs.copyFileSync(`/repo/frontend/${name}`, `${frontend}/${name}`);
    if (preheatPackage) fs.copyFileSync('/repo/frontend/package-lock.json', `${frontend}/package-lock.json`);
    fs.mkdirSync(`${frontend}/public`, { recursive: true });
    fs.copyFileSync('/repo/frontend/public/fams-user-guide.html', `${frontend}/public/fams-user-guide.html`);
    if (preheatPackage) {
      for (const name of Object.keys(packageTools.preheatPublicResources)) {
        const destination = `${frontend}/public/${name}`;
        fs.mkdirSync(path.dirname(destination), { recursive: true });
        fs.copyFileSync('/repo/frontend/public/' + name, destination);
      }
    }
    for (const name of ['feedback_revision', 'deployment_v2', 'app_integration']) {
      const dest = `${candidate}/backend/scripts/research/qqq-research/${name}`;
      fs.mkdirSync(dest, { recursive: true });
      const filename = name === 'app_integration' ? 'accepted-app-adapter.mjs' : 'adapter.mjs';
      fs.copyFileSync(`/repo/backend/scripts/research/qqq-research/${name}/${filename}`, `${dest}/${filename}`);
    }
    fs.symlinkSync('/repo/frontend/node_modules', `${frontend}/node_modules`);
    const { build, stop } = await import('/repo/frontend/node_modules/esbuild/lib/main.js');
    fs.mkdirSync(`${frontend}/platform-readonly`, { recursive: true });
    await build({ entryPoints: ['/repo/backend/src/platform/mainline/presentationHost.ts'], outfile: `${frontend}/platform-readonly/runtime.mjs`,
      platform: 'node', format: 'esm', target: 'node20', bundle: true, sourcemap: false,
      banner: { js: 'import {createRequire as __famsCreateRequire} from "node:module";const require=__famsCreateRequire(import.meta.url);' } });
    const runtimeIdentity = { path: 'frontend/platform-readonly/runtime.mjs', sha256: hash(fs.readFileSync(`${frontend}/platform-readonly/runtime.mjs`)),
      sourceDigest: identity.sourceDigest, productionIndexImported: false };
    save('runtime-build.json', runtimeIdentity);
    const syntheticHostFile = `${candidate}/backend/scripts/platform/mainline-integration-test-host.mjs`;
    fs.mkdirSync(path.dirname(syntheticHostFile), { recursive: true });
    fs.mkdirSync(`${candidate}/scripts`, { recursive: true });
    fs.copyFileSync('/repo/scripts/mainline-integration-scenarios.mjs', `${candidate}/scripts/mainline-integration-scenarios.mjs`);
    if (!preheatUi) await build({ entryPoints: ['/repo/backend/scripts/platform/mainline-integration-test-host.ts'], outfile: syntheticHostFile,
      platform: 'node', format: 'esm', target: 'node20', bundle: true, sourcemap: false });
    stop();
    await execute('normal-app-build', ['/repo/frontend/node_modules/vite/bin/vite.js', 'build', '--sourcemap', 'hidden', '--config', `${frontend}/vite.config.ts`], frontend,
      preheatUi ? { VITE_API_BASE: preheatPackage ? packageTools.normalApiOrigin : 'http://127.0.0.1:4173' } : {});
    const index = fs.readFileSync(`${frontend}/dist/index.html`);
    const artifacts = [];
    for (const name of fs.readdirSync(`${frontend}/dist/assets`)) {
      if (!/\.(js|css|woff2?|ttf|png|jpe?g|webp|svg|ico)$/.test(name)) continue;
      const file = `${frontend}/dist/assets/${name}`;
      if (fs.statSync(file).isFile()) artifacts.push({ path: `assets/${name}`, bytes: fs.statSync(file).size, sha256: hash(fs.readFileSync(file)) });
    }
    // Bind the built runtime and public guide to this exact App build before UI runs.
    save('normal-build-manifest.json', { schemaVersion: 'fams.mainline.build.v2', sourceDigest: identity.sourceDigest,
      contractSha256: identity.contractSha256, addendumSha256: identity.addendumSha256,
      inputManifestSha256: identity.inputManifestSha256, indexSha256: hash(index), artifacts,
      runtime: runtimeIdentity, guideSha256: hash(fs.readFileSync(`${frontend}/dist/fams-user-guide.html`)),
      ...(preheatPackage ? { apiBase: packageTools.normalApiOrigin, previewOrigin: packageTools.normalAppOrigin } : {}),
      candidateOnly: true, normalDeploymentVerified: false });
    if (offlinePackage) {
      save('offline-package-resources.json', observePackageLimits());
    } else {
    const serverOut = fs.openSync(`${out}/normal-app-server.stdout.log`, 'a'), serverErr = fs.openSync(`${out}/normal-app-server.stderr.log`, 'a');
    const server = spawn(process.execPath, ['/repo/frontend/node_modules/vite/bin/vite.js', 'preview', '--config', `${frontend}/vite.config.ts`, '--host', '127.0.0.1', '--port', '4173', '--strictPort'], {
      cwd: frontend, env: { ...process.env, FAMS_MAINLINE_TEST_PORT: '4173' }, stdio: ['ignore', serverOut, serverErr],
    });
    const exited = new Promise(resolve => server.once('exit', (code, signal) => resolve({ code, signal })));
    let synthetic, syntheticExited, syntheticOut, syntheticErr, primaryError;
    try {
      await waitForSocket(server, 4173);
      if ((uiMode && !preheatUi) || mode === 'final') {
        // Port 4000 exists only in this private network namespace. The real readonly
        // prefixes stay in Vite's presentation host; unknown legacy fixtures stay 404.
        syntheticOut = fs.openSync(`${out}/synthetic-host.stdout.log`, 'a');
        syntheticErr = fs.openSync(`${out}/synthetic-host.stderr.log`, 'a');
        synthetic = spawn(process.execPath, [syntheticHostFile, '--host', '::', '--port', '4000',
          '--controller-port', '4011',
          '--receipts', `${out}/synthetic-host-receipts.json`], {
          cwd: '/repo/backend', env: process.env, stdio: ['ignore', syntheticOut, syntheticErr],
        });
        syntheticExited = new Promise(resolve => { synthetic.once('error', reject => resolve({ error: reject.message }));
          synthetic.once('exit', (code, signal) => resolve({ code, signal })); });
        await waitForSocket(synthetic, 4000);
        await waitForSocket(synthetic, 4011);
        save('synthetic-host-identity.json', { mode: 'synthetic_control', privateNamespace: true,
          realBusinessServiceUsed: false, port: 4000, unknownRoutes: '404', published: false });
      }
      save('socket-readiness.json', { method: 'tcp_only', dataRequestsBeforeBrowser: 0, actualAppEntry: 'frontend/index.html' });
      const selectionPath = '/repo/docs/audits/platform-mainline-integration-2026-11-23/TARGETED_UI_CHECKS.json';
      const selection = uiMode && fs.existsSync(selectionPath) ? JSON.parse(fs.readFileSync(selectionPath, 'utf8')) : {};
      const prefixes = selection.checkPrefixes || [];
      assert(Array.isArray(prefixes) && prefixes.length <= 20 && prefixes.every(value => /^[A-Z]+-[0-9A-Z-]+$/.test(value)));
      const minimalProbe = uiMode && prefixes.length === 0;
      const servedOnly = uiMode && prefixes.length === 1 && prefixes[0] === 'SERVED-01';
      const uiDriver = preheatUi ? '/repo/scripts/verify-holdings-history-native-ui.mjs'
        : servedOnly ? '/repo/scripts/verify-mainline-served.mjs' : minimalProbe ? '/repo/scripts/probe-mainline-integration-ui.mjs' : '/repo/scripts/verify-mainline-integration-ui.mjs';
      const browserUi = await execute(preheatUi ? 'preheat-ui' : minimalProbe ? 'browser-cold-probe' : 'browser-ui', [uiDriver, '--base', 'http://127.0.0.1:4173', '--out', out,
        ...(prefixes.length ? ['--checks', prefixes.join(',')] : []),
        ...(preheatPackage ? ['--api-origin', packageTools.normalApiOrigin] : [])], '/repo/backend', {}, false);
      const scChecks = [];
      if (mode === 'sc-ui') {
        const selected = selection.scChecks ?? ['research', 'saved-run'];
        const controls = {
          research: ['sc-research-consumption', 'verify-sc-research-consumption.mjs', []],
          'saved-run': ['sc-saved-run', 'verify-sc-saved-run.mjs', []],
          'route-scope': ['sc-route-scope', 'verify-sc-saved-run.mjs', ['--scope-only']],
          served: ['sc-served', 'verify-mainline-served.mjs', ['--sc']],
        };
        assert(Array.isArray(selected) && selected.length && new Set(selected).size === selected.length
          && selected.every(name => Object.hasOwn(controls, name)), 'invalid S-C control selection');
        save('sc-control-selection.json', { selected, reusedServedBrowserUi: servedOnly && selected.includes('served'),
          executionScope: 'selected_affected_controls_not_full_acceptance' });
        for (const id of selected) {
          if (id === 'served' && servedOnly) { scChecks.push(browserUi); continue; }
          const [name, driver, options] = controls[id];
          scChecks.push(await execute(name, scCheckArguments(id, driver, options, out), '/repo/backend', {}, false));
        }
      }
      const taskEvents = fs.readFileSync('/limits/pids.events', 'utf8');
      save('browser-resource-observation.json', { taskEvents, tasks: fs.readFileSync('/limits/pids.current', 'utf8').trim(), taskLimit: 96 });
      assert.equal(Number(taskEvents.match(/^max\s+(\d+)/m)?.[1]), 0, 'browser verification hit the task ceiling');
      assert.ok(frontendTypePolicy.affectedTypesPassed && browserUi.code === 0 && scChecks.every(check => check.code === 0), 'frontend verification has new type/behavior failures; see raw logs and separate legacy policy');
      if (mode === 'final') await execute('served-selfcheck', ['/repo/scripts/verify-mainline-served.mjs']);
    } catch (error) {
      primaryError = error;
      throw error;
    } finally {
      const steps = [
        ...(synthetic ? [['synthetic-host', () => stopChild(synthetic, syntheticExited)]] : []),
        ['normal-app-server', () => stopChild(server, exited)],
        ...[syntheticOut, syntheticErr, serverOut, serverErr].filter(fd => fd !== undefined)
          .map((fd, index) => [`log-${index}`, () => fs.closeSync(fd)]),
      ];
      await finishCleanup(steps, primaryError, value => save('ui-host-cleanup-errors.json', value));
    }
    }
  }
}
save('verification-domains.json', { mandatoryModeChecksPassed: true, mode,
  executionScope: offlinePackage ? 'strict_frontend_build_only'
    : mode === 'final' ? 'full_affected_candidate' : 'mode_specific_not_full_acceptance',
  projectTypechecks: typePolicies, fullProjectTypechecksPassed: typePolicies.length ? typePolicies.every(policy => policy.fullProjectStatus === 'passed') : null,
  actualAccountPositive: 'blocked', normalDeployment: false, humanAcceptance: false });
if (preheatPackage) {
  const build = JSON.parse(fs.readFileSync(`${out}/normal-build-manifest.json`, 'utf8'));
  let uiEvidence = { uiStatus: 'not_run', browserStarted: false, httpServerStarted: false };
  if (!offlinePackage) {
    const uiBytes = fs.readFileSync(`${out}/preheat-native-ui/preheat-native-ui.json`);
    const ui = JSON.parse(uiBytes);
    assert.equal(ui.status, 'passed');
    assert.equal(ui.controls.length, 17);
    assert.equal(ui.identity.apiOrigin, packageTools.normalApiOrigin);
    uiEvidence = { uiResultSha256: hash(uiBytes), transport: ui.transport };
  }
  const packageJson = JSON.parse(fs.readFileSync('/repo/frontend/package.json', 'utf8'));
  packageTools.writeCandidateManifest('/work', identity, {
    ...build, ...uiEvidence, projectTypecheck: typePolicies[0],
    externalRequirements: {
      previewToolchainManifestSha256: identity.toolchainManifestSha256,
      previewPackages: packageTools.pinnedPackageVersions('/repo/frontend',
        Object.fromEntries(['vite', '@vitejs/plugin-react'].map(name => [name, packageJson.devDependencies[name]]))),
      target: 'Compatible Node and pinned frontend preview dependencies, separately authorized API and controller services.',
      presentationInputs: identity.packageBaseline.acceptedDisplayInputManifest,
      presentationInputRoot: 'frontend/platform-readonly/repository',
      checklistEvidenceImages: 'Historical runtime/evidence images referenced by the formal checklist require a separately cleared existing public asset source.',
      qqqSeal: { packetSha256: '894bbe7c0107de285140921723f39bdb90994902cecff05ccb0feebf272b71bc',
        candidateSha256: 'e274e680d696dea8fa0995e6d8dac32acc61fae8277487ad9f9519736b3b4605',
        expectedHostRoot: '/home/administrator/.local/share/fams-research/jobs/qqq-fixed-product-seal-20261120a' },
    },
  });
}
console.log(`Mainline integration mode=${mode} completed; see separate type/actual/live domains; cleanup is verified by the outer launcher.`);
