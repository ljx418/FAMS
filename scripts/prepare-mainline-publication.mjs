import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  groupMembers, listenerEvidence, permittedPublication, processIdentity, readRegular, safeTarget, sha256,
} from './mainline-publication-safety.mjs';

export const repo = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1';
export const target = '/mnt/c/workspace/financial-asset-manager';
const home = '/home/administrator';
const study = home + '/.local/share/fams-research';
const jobId = 'fams-mainline-integration-056';
const job = study + '/jobs/' + jobId;
export const audit = target + '/docs/audits/platform-productization-2026-11-21';
export const planName = 'SC_DEPLOYMENT_PLAN_20261201_ATTEMPT4.json';
export const resultName = 'SC_DEPLOYMENT_RESULT_20261201_ATTEMPT4.json';
export const journalName = 'SC_DEPLOYMENT_EXECUTION_20261201_ATTEMPT4.jsonl';
export const rollbackResultName = 'SC_ROLLBACK_RESULT_20261201_ATTEMPT4.json';
export const rollbackJournalName = 'SC_ROLLBACK_EXECUTION_20261201_ATTEMPT4.jsonl';
export const rollbackMarkerName = 'SC_ROLLBACK_IN_PROGRESS_20261201_ATTEMPT4.json';
export const backupRoot = study + '/deployments/' + jobId + '-sc-20261201-attempt4-code-backup';
export const leasePath = '.runtime/fams-mainline-publication.json';
export const frontendPidPath = '.runtime/fams-frontend.pid';
const schemaVersion = 'fams.mainline.sc-frontend-publication.v1';
const indexPath = 'frontend/dist/index.html';
export const recoveryLibrary = home + '/.local/share/fams-platform/sb-account-candidate-20261130-v1/frontend-publication-v2.mjs';
const recoveryLibrarySha = '595f6d9db8cefd88bf67bc980e28256737c47300002d64eb3ceb7e61fb1d187a';
const safetyLibrarySha = '6b317c92f43aa57275438bd5555284305af0bda1463f89648d9cdca33b8c29ce';
const acceptanceSha = 'a7e58acec9f42cbfcc4e8b67c23ebcd48a03c1030a4ef0490a2a35e9c7c15495';
const inputManifestSha = 'da268ef4c6d2e6c46d27cdbe4e6990b8fe3721afe95ce05edb28add2a0da415a';
const sourceDigest = '531c66322db04f4708137949c1fb7aee1455a1e24ba7de18cbee4419b7d00e44';
export const browserToolchain = Object.freeze({
  root: study + '/imports/fip-two-strategy-toolchain',
  manifestSha256: '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417',
});
export const servedToolNames = ['verify-mainline-served.mjs', 'run-mainline-served-check.sh', 'mainline-served-lifecycle.mjs'];
const startupPackagePaths = [
  'vite/bin/vite.js', 'vite/package.json', 'vite/dist/node/cli.js', 'vite/dist/node/index.js',
  ...['BB45zftN', 'BK3b2jBa', 'D-7KCb9p', 'Dnp7gl8U', 'IQS-Za7F'].map(name => 'vite/dist/node/chunks/dep-' + name + '.js'),
  '@vitejs/plugin-react/package.json', '@vitejs/plugin-react/dist/index.js', 'esbuild/package.json',
  'esbuild/lib/main.js', '@esbuild/linux-x64/bin/esbuild',
].map(relative => 'frontend/node_modules/' + relative);
const dashboard = 'frontend/src/pages/Dashboard.tsx';
const originalDashboardSha = 'eeed66d9ec16250d9046e0c22f97e702a50b919b99da22bdd8c8b96eaf0d6f0b';
const builtDashboardSha = 'b8bc6a502dae2dad49314776b69ab939e1b752aa3c24c3e387431d095b5b8cb4';
const inputManifestPath = 'docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json';
const inputPaths = [
  ...['dividend-handoff-manifest.json', 'dividend-handoff.md', 'etf-acceptance.md', 'etf-history.json',
    'leader-admission.md', 'pp-acceptance.md', 'pp-history.json', 'qqq-rb-acceptance.json',
    'qqq-rb-report.md', 'qqq-rb-review.html'].map(name => 'docs/g1-input/' + name),
  inputManifestPath,
];
const authorizationPath = target + '/docs/audits/qqq-research/669_FAMS_FRONTEND_CONTINUING_AUTHORIZATION.md';

// These are the actual mixed-root preimages for the S-C source changes. A changed
// file requires a new review of the delta, even when a new plan has yet to be written.
const sourcePreimages = {
  'frontend/src/components/layout/AppLayout.tsx': '699c5e5aa2105387bd41ea95f7f3075a396a19d0c606abd8c71bf823fbf9ffb5',
  'frontend/src/navigation/readOnlyShell.ts': 'f9ba806254d5aacfb8cc29f0a2249ce5bc2dc1b7ec6a2d5e699c434f5678dad5',
  'frontend/src/navigation/strategyContext.ts': '68f34a533300bb77447982df371d08496b0e02887d0c9e78b47b9f4632e5a917',
  'frontend/src/pages/Backtest.tsx': 'a55a83055b5d84913f5931cd1cd0d7ad9d8d44e36dec63990ef3da38523abae5',
  'frontend/src/pages/ResearchHistoryWorkspace.tsx': 'e0be18127fadb539d0a5820c510eeb500e2501057745607ad591825fea337cdf',
  'frontend/src/pages/StrategyLanding.tsx': 'b7bd73eb8fac6460afd9ec22336c5330afdaff713259b5bf4ea77d6c32406637',
  'frontend/src/pages/StrategyWorkspace.tsx': 'f5c7a2a942e44d8aff978fe9dfe750b9caeeb2525368030dfe60206d37c3605c',
  'frontend/src/services/mainlinePageCache.ts': '022f3840b5593271dc278b12b0237f2afab5860647583a68fdd4428908fe7bcc',
  'frontend/src/services/researchHistoryService.ts': '35e8efc0a6348d7440598a3e8bfcfa83696a27b3fdfa6ef4a3c5052b64b6ed0c',
  'frontend/vite.config.ts': 'b6cc40e79a07b7bdb3d492db09d52644e047163e2f52627a3977e204538b20ed',
};
const protectedCode = {
  'backend/dist/index.js': 'a03e87c39285a1c95be838ab19973593cd45151dd5b4a27ff9220cb5e9eb89dd',
  'scripts/fams-service-controller.mjs': 'de81ff66552271dd24c5e6ab56e66048b6a6fbfb72ae8f94bbfc2f16d0425300',
  'scripts/start-fams.sh': 'ee515e81b54c385341b3bed7e894efa39af80b580df36fa1d016abfe85c838d2',
  'scripts/start-fams.ps1': '055de71208d48458eeeb0757c0879af35a02b26f173e9d3c70e989822c57b24f',
  'scripts/fams-platform-backend.mjs': '773dfaaa0797f3f238bd9a58ff9484bdc88ab729ec26ee1096a0f2cd1da03e9e',
  '.runtime/fams-sb-platform-launch.json': '242e027798448be155d00de84f4b950aa7669459cbe302ac45bd7a613d8af860',
  [dashboard]: originalDashboardSha,
};
const previewDependencies = [
  'frontend/qqq-sealed-preview.mjs', 'frontend/src/qqq-six-chart/main.tsx',
  'backend/scripts/research/qqq-research/feedback_revision/adapter.mjs',
  'backend/scripts/research/qqq-research/deployment_v2/adapter.mjs',
  'backend/scripts/research/qqq-research/app_integration/accepted-app-adapter.mjs',
  'frontend/public/fams-user-guide.html', 'frontend/dist/fams-user-guide.html',
];
const specs = [
  ['frontend', frontendPidPath, target + '/frontend', 3000,
    ['node_modules/vite/bin/vite.js', 'preview', '--host', '127.0.0.1', '--port', '3000', '--strictPort']],
  ['backend', '.runtime/fams-backend.pid', target + '/backend', 4000, ['dist/index.js']],
  ['controller', '.runtime/fams-controller.pid', target, 4011, ['scripts/fams-service-controller.mjs']],
];
export const startup = () => ({
  executable: '/usr/bin/node', args: [...specs[0][4]], cwd: specs[0][2],
  env: { PATH: '/usr/bin:/bin', HOME: home, LANG: 'C.UTF-8', TZ: 'Asia/Shanghai',
    VITE_API_PROXY_TARGET: 'http://localhost:4000', VITE_WS_PROXY_TARGET: 'ws://localhost:4000', FAMS_CONTROLLER_PORT: '4011' },
  arbitraryEnvironmentInheritance: false,
});

export const jsonBytes = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
export const isEntry = url => process.argv[1] && url === pathToFileURL(path.resolve(process.argv[1])).href;
export const filePin = bytes => ({ bytes: bytes.length, sha256: sha256(bytes) });
function checked(read, file, expected) {
  const bytes = read(file);
  assert.equal(sha256(bytes), expected, 'PIN_MISMATCH:' + file);
  return bytes;
}

export function loadScBundle(read = readRegular, rollbackToolPins = null) {
  const acceptance = JSON.parse(checked(read, audit + '/SC_STABLE_CANDIDATE_ENGINEERING_ACCEPTANCE_20261201.json', acceptanceSha));
  const accepted = acceptance.candidate;
  assert.equal(acceptance.verdict, 'ACCEPTED_ENGINEERING_SCOPE_ONLY');
  assert.equal(acceptance.stage, 'S-C');
  assert.equal(acceptance.independentReview.closure.originalFindingsClosed, 7);
  assert.equal(acceptance.codexFinalDecision.N1.independentPostFixReviewClaimed, false);
  assert.equal(acceptance.verification.normalDeployment, false);
  assert.equal(accepted.jobId, jobId);
  assert.equal(accepted.sourceDigest, sourceDigest);
  const identity = JSON.parse(checked(read, job + '/source-identity.json', accepted.sourceIdentitySha256));
  const build = JSON.parse(checked(read, job + '/results/normal-build-manifest.json', accepted.buildManifestSha256));
  const launcher = JSON.parse(checked(read, job + '/launcher-result.json', accepted.launcherSha256));
  const runtimeBuildSha256 = 'b8bb678a8c4ba631c964225f495aef0e0efc3b8a00ad41c618ee3f5abffbf982';
  const runtime = JSON.parse(checked(read, job + '/results/runtime-build.json', runtimeBuildSha256));
  const authorizationSha256 = '7e582b45a1c6f2d13c2ed54b9a7e0701d3ef3a3f195f22bc0d2d05c94d0e0847';
  checked(read, authorizationPath, authorizationSha256);
  assert.equal(identity.jobId, jobId);
  assert.equal(launcher.jobId, jobId);
  assert.equal(identity.mode, 'sc-ui');
  assert.equal(launcher.mode, 'sc-ui');
  assert.equal(launcher.exitCode, 0);
  assert.equal(launcher.cleanupVerified, true);
  assert.equal(launcher.productionServicesUsed, false);
  assert.equal(launcher.businessDatabaseMapped, false);
  assert.equal(identity.source, study + '/imports/fams-mainline-source-531c66322db04f470813');
  assert.equal(identity.sourceDigest, sourceDigest);
  assert.equal(build.sourceDigest, sourceDigest);
  assert.equal(build.schemaVersion, 'fams.mainline.build.v2');
  assert.equal(build.candidateOnly, true);
  assert.equal(build.normalDeploymentVerified, false);
  assert.equal(build.contractSha256, identity.contractSha256);
  assert.equal(build.addendumSha256, identity.addendumSha256);
  assert.deepEqual(build.runtime, runtime);
  assert.equal(runtime.sourceDigest, sourceDigest);
  assert.equal(runtime.productionIndexImported, false);
  assert.equal(runtime.path, 'frontend/platform-readonly/runtime.mjs');
  assert.equal(identity.inputManifestSha256, inputManifestSha);
  assert.equal(identity.toolchainManifestSha256, browserToolchain.manifestSha256);
  assert.equal(build.inputManifestSha256, inputManifestSha);
  assert.deepEqual(identity.buildComposition, accepted.buildComposition);
  assert.equal(accepted.buildComposition.profile, 'sc_frontend_with_accepted_834_dashboard');
  assert.equal(accepted.buildComposition.buildSource.path, dashboard);
  assert.equal(accepted.buildComposition.buildSource.sha256, builtDashboardSha);
  assert.deepEqual(accepted.buildComposition.preservedNativeSources, [{ path: dashboard, bytes: 24584, sha256: originalDashboardSha }]);
  const files = new Map(identity.sourceFiles.map(row => [row.path, row]));
  assert.equal(files.size, identity.sourceFiles.length, 'duplicate snapshot paths');
  assert.equal(files.get(dashboard).sha256, builtDashboardSha);
  const manifest = JSON.parse(checked(read, identity.source + '/' + inputManifestPath, inputManifestSha));
  assert.deepEqual(manifest.inputRows.map(row => row.path).sort(), inputPaths.slice(0, -1).sort());
  assert(manifest.inputRows.every(row => row.protectedValuesAllowed === false), 'protected value material cannot be published');
  const tools = new Map([
    ...['prepare-mainline-publication.mjs', 'execute-mainline-publication.mjs', ...servedToolNames]
      .map(name => [repo + '/scripts/' + name, null]),
    [repo + '/scripts/mainline-publication-safety.mjs', safetyLibrarySha], [recoveryLibrary, recoveryLibrarySha],
  ]);
  const toolPins = [...tools].map(([file, expected]) => {
    // Rollback executes neither the browser wrapper nor its driver/helper.
    // Keep their original pins even if the failed served preflight found drift.
    if (rollbackToolPins && servedToolNames.includes(path.basename(file))) {
      const matches = rollbackToolPins.filter(pin => pin.path === file);
      assert.equal(matches.length, 1, 'missing/ambiguous frozen served tool: ' + file);
      assert.match(matches[0].sha256, /^[a-f0-9]{64}$/);
      return { path: file, sha256: matches[0].sha256 };
    }
    const bytes = expected ? checked(read, file, expected) : read(file);
    return { path: file, sha256: sha256(bytes) };
  });
  const sums = checked(read, browserToolchain.root + '/SHA256SUMS', browserToolchain.manifestSha256).toString();
  const startupHashes = new Map();
  for (const line of sums.split('\n')) {
    const relative = line.slice(66);
    if (!startupPackagePaths.includes(relative)) continue;
    assert(!startupHashes.has(relative), 'normal startup baseline is ambiguous: ' + relative);
    assert.match(line, /^[a-f0-9]{64}  /);
    startupHashes.set(relative, line.slice(0, 64));
  }
  const normalStartupDependencies = startupPackagePaths.map(relative => {
    const expected = startupHashes.get(relative);
    assert(expected, 'normal startup baseline missing: ' + relative);
    return { relative, sha256: expected };
  });
  const identityPins = {
    jobId, sourceDigest, acceptanceSha256: acceptanceSha, sourceIdentitySha256: accepted.sourceIdentitySha256,
    buildManifestSha256: accepted.buildManifestSha256, launcherSha256: accepted.launcherSha256, runtimeBuildSha256,
    runtimeSha256: runtime.sha256, inputManifestSha256: inputManifestSha, authorizationSha256,
    contractSha256: identity.contractSha256, addendumSha256: identity.addendumSha256,
    buildComposition: accepted.buildComposition, toolPins, browserToolchain, normalStartupDependencies,
  };
  return { identity, build, files, manifest, identityPins };
}

export function scFileSpecs(bundle) {
  const { identity, build, files, manifest } = bundle;
  const snapshot = identity.source;
  const candidate = job + '/candidate-source';
  const source = (relative, kind) => ({
    relative, source: snapshot + '/' + relative, kind, sha256: files.get(relative).sha256, bytes: files.get(relative).bytes,
  });
  const inputs = inputPaths.map(relative => {
    const row = source(relative, relative === inputManifestPath ? 'display_input_manifest' : 'sealed_display_input');
    if (relative !== inputManifestPath) {
      const admitted = manifest.inputRows.find(item => item.path === relative);
      assert.equal(row.sha256, admitted.sha256);
      assert.equal(row.bytes, admitted.bytes);
    }
    return { ...row, relative: 'frontend/platform-readonly/repository/' + relative };
  });
  const fromBuild = (relative, kind, hash, bytes = null) => ({
    relative, source: candidate + '/' + relative, kind, sha256: hash, bytes,
  });
  const rows = [
    ...Object.keys(sourcePreimages).map(relative => source(relative,
      relative === 'frontend/vite.config.ts' ? 'frontend_host' : 'product_source')),
    source('frontend/mainline-readonly-plugin.mjs', 'frontend_host'),
    fromBuild(build.runtime.path, 'readonly_runtime', build.runtime.sha256),
    ...inputs,
    ...build.artifacts.map(row => fromBuild('frontend/dist/' + row.path, 'new_asset', row.sha256, row.bytes)),
    fromBuild(indexPath, 'entry_html', build.indexSha256),
  ];
  const names = new Set();
  for (const row of rows) {
    assert(row.relative !== dashboard && permittedPublication(row.relative, row.kind, inputPaths), 'SC_SCOPE_REFUSED:' + row.relative);
    assert(!names.has(row.relative.toLowerCase()), 'SC_DUPLICATE_TARGET:' + row.relative);
    names.add(row.relative.toLowerCase());
  }
  return rows;
}

export function regularStat(filename) {
  const stat = fs.lstatSync(filename, { throwIfNoEntry: false });
  if (!stat) {
    let ancestor = path.dirname(filename);
    while (!fs.lstatSync(ancestor, { throwIfNoEntry: false })) ancestor = path.dirname(ancestor);
    assert.equal(fs.realpathSync(ancestor), ancestor, 'absent path has a symlink ancestor');
    return null;
  }
  assert(stat.isFile() && fs.realpathSync(filename) === filename, 'regular physical file required: ' + filename);
  return stat;
}

export function readOptional(filename) {
  return regularStat(filename) ? readRegular(filename) : null;
}

function isDisplayValue(row) { return row.kind === 'sealed_display_input'; }

export function captureScFiles(bundle, read = readRegular, readPrevious = readOptional, stat = regularStat) {
  const fileSpecs = scFileSpecs(bundle);
  const files = fileSpecs.map(row => {
    const next = isDisplayValue(row) ? { bytes: row.bytes, sha256: row.sha256 } : filePin(read(row.source));
    assert.equal(next.sha256, row.sha256, 'candidate bytes drift: ' + row.relative);
    if (row.bytes !== null) assert.equal(next.bytes, row.bytes);
    const name = safeTarget(target, row.relative);
    let previous;
    if (isDisplayValue(row)) {
      // Prepare never opens display values. The approved opaque copy is checked by
      // hash during execution even when the plan only reuses it.
      const existing = stat(name);
      if (existing) assert.equal(existing.size, next.bytes, 'unexpected display copy size: ' + row.relative);
      previous = existing ? next : null;
    } else {
      const before = readPrevious(name);
      previous = before === null ? null : filePin(before);
    }
    if (row.relative in sourcePreimages) {
      assert([sourcePreimages[row.relative], next.sha256].includes(previous?.sha256), 'SC_SOURCE_PREIMAGE_DRIFT:' + row.relative);
    }
    if (row.kind === 'new_asset' && previous) assert.deepEqual(previous, next, 'hash asset collision: ' + row.relative);
    if (row.relative === indexPath) assert(previous, 'original index is required');
    const previousMode = previous ? stat(name).mode & 0o777 : null;
    return { ...row, bytes: next.bytes, previous, previousMode };
  });
  const guide = bundle.files.get('frontend/public/fams-user-guide.html');
  assert.equal(bundle.build.guideSha256, guide.sha256);
  assert.equal(sha256(read(job + '/candidate-source/frontend/dist/fams-user-guide.html')), guide.sha256);
  const preserved = [...Object.keys(protectedCode), ...previewDependencies].map(relative => {
    const current = filePin(read(safeTarget(target, relative)));
    const expected = protectedCode[relative] ?? (relative === 'frontend/dist/fams-user-guide.html'
      ? guide.sha256 : bundle.files.get(relative)?.sha256);
    assert(expected, 'SC_PROTECTED_CODE_BASELINE_MISSING:' + relative);
    assert.equal(current.sha256, expected, 'SC_PROTECTED_CODE_DRIFT:' + relative);
    return { relative, ...current };
  });
  for (const row of bundle.identityPins.normalStartupDependencies) {
    assert.equal(sha256(read(safeTarget(target, row.relative))), row.sha256, 'SC_NORMAL_STARTUP_BASELINE_DRIFT:' + row.relative);
  }
  const sourcePins = [
    ...fileSpecs.filter(row => ['product_source', 'frontend_host'].includes(row.kind))
      .map(row => ({ relative: row.relative, bytes: row.bytes, sha256: row.sha256 })),
    { relative: dashboard, bytes: 24584, sha256: originalDashboardSha },
  ];
  for (const row of sourcePins) assert.deepEqual(filePin(read(repo + '/' + row.relative)), { bytes: row.bytes, sha256: row.sha256 });
  assert.deepEqual(filePin(read(bundle.identity.source + '/' + dashboard)), { bytes: 15323, sha256: builtDashboardSha });
  return { files, preserved, sourcePins, inputPaths, originalIndexSha256: files.at(-1).previous.sha256 };
}

export function assertScPlan(plan, bundle, captured, processes) {
  const expected = makeScPlan(bundle, captured, processes, plan.generatedAt);
  assert.deepEqual(plan, expected, 'SC_PLAN_OR_TARGET_CAS_CONFLICT');
}

export function makeScPlan(bundle, captured, processes, generatedAt = new Date().toISOString()) {
  assert(Number.isFinite(Date.parse(generatedAt)), 'invalid plan timestamp');
  return {
    schemaVersion, stage: 'S-C', generatedAt, target, ...bundle.identityPins, ...captured,
    executionAttempt: 4, previousPlanSha256: 'c77db7c8861baa6147c7867464c70760cea5757793a30cee01241cc48d91b4ce',
    processes, startup: startup(), backupRoot,
    authorization: '669_FRONTEND_ONLY', backendRestartAllowed: false, controllerRestartAllowed: false,
    businessDatabaseOrLockAccessAllowed: false, newListenerAllowed: false,
    controllerCommandStateVerified: false,
  };
}

export function frontendMembers(identity, members) {
  assert(members.some(member => member.pid === identity.pid && member.startTime === identity.startTime), 'frontend group leader not found');
  for (const member of members) {
    assert.equal(member.pgid, identity.pgid, 'foreign frontend group');
    assert.equal(member.uid, identity.uid, 'foreign frontend group uid');
    assert.equal(member.cwd, identity.cwd, 'foreign frontend group cwd');
    if (member.pid === identity.pid) continue;
    assert.equal(member.ppid, identity.pid, 'unexpected frontend descendant');
    assert.match(member.exe, /^\/mnt\/c\/workspace\/financial-asset-manager\/frontend\/node_modules\/@esbuild\/linux-[a-z0-9]+\/bin\/esbuild$/);
    assert.match(member.command[1] ?? '', /^--service=\d+\.\d+\.\d+$/);
    assert.deepEqual(member.command.slice(2), ['--ping']);
  }
  return members;
}

export function readListeners(port) {
  return ['/proc/net/tcp', '/proc/net/tcp6'].flatMap(table =>
    fs.readFileSync(table, 'utf8').trim().split('\n').slice(1).map(line => line.trim().split(/\s+/))
      .filter(fields => fields[3] === '0A' && parseInt(fields[1].split(':')[1], 16) === port)
      .map(fields => ({ table: path.basename(table), address: fields[1], inode: fields[9] })));
}

const bootId = () => fs.readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim();
const netNamespace = () => fs.readlinkSync('/proc/self/ns/net');

function unregisteredOwners(cwd, argv) {
  const candidates = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    try {
      if (fs.readlinkSync('/proc/' + name + '/cwd') !== cwd) continue;
      const identity = processIdentity(Number(name));
      if (identity?.command.some(arg => arg === argv[0] || arg === path.join(cwd, argv[0]))) candidates.push(identity.pid);
    } catch (error) {
      if (!['EACCES', 'EPERM', 'ENOENT', 'ESRCH'].includes(error.code)) throw error;
    }
  }
  return candidates;
}

export function captureScProcesses({
  readPid = relative => readOptional(safeTarget(target, relative)), identify = processIdentity,
  pidMode = relative => regularStat(safeTarget(target, relative)).mode & 0o777,
  members = groupMembers, listeners = readListeners, ownedListener = listenerEvidence,
  unregistered = unregisteredOwners, uid = process.getuid(), boot = bootId, network = netNamespace,
  only = ['frontend', 'backend', 'controller'],
} = {}) {
  const states = specs.filter(([name]) => only.includes(name)).map(([name, relative, cwd, port, argv]) => {
    const bytes = readPid(relative);
    const pidText = bytes?.toString();
    if (bytes) assert(/^[1-9]\d{0,6}\n?$/.test(pidText) && Number(pidText) > 1, 'invalid service PID file: ' + name);
    const pid = bytes ? Number(pidText) : null;
    const identity = pid === null ? null : identify(pid);
    const pidFile = bytes ? { ...filePin(bytes), mode: pidMode(relative) } : null;
    const observedListeners = listeners(port);
    assert.deepEqual(unregistered(cwd, argv).filter(candidate => candidate !== pid), [], 'unregistered service: ' + name);
    if (!identity) {
      assert.equal(observedListeners.length, 0, 'unknown or foreign listener: ' + name);
      if (pid !== null) assert.equal(members(pid).length, 0, 'stale PID still has group members: ' + name);
      return { name, pid, pidFile, state: 'absent', identity: null, members: [], listeners: [] };
    }
    assert.equal(identity.uid, uid, 'foreign PID uid: ' + name);
    assert.equal(identity.cwd, cwd, 'foreign PID cwd: ' + name);
    assert.equal(identity.exe, '/usr/bin/node', 'foreign PID executable: ' + name);
    assert(['node', '/usr/bin/node', ...(name === 'backend' ? ['dist/index.js'] : [])].includes(identity.command[0]), 'foreign PID program: ' + name);
    assert.deepEqual(identity.command.slice(1), argv, 'foreign PID argv: ' + name);
    assert.equal(identity.pgid, pid, 'service is not a group leader: ' + name);
    const group = members(pid);
    if (name === 'frontend') frontendMembers(identity, group);
    const bound = ownedListener(pid, port);
    assert(bound.length > 0, 'registered service has no owned listener: ' + name);
    assert.equal(bound.length, observedListeners.length, 'listener set changed: ' + name);
    assert.deepEqual(bound.map(({ heldByExpectedPid, ...row }) => row), observedListeners, 'listener set changed: ' + name);
    assert(bound.every(row => row.heldByExpectedPid), 'foreign listener: ' + name);
    if (name !== 'backend') assert(bound.every(row => row.table === 'tcp' && row.address.startsWith('0100007F:')), 'non-local listener: ' + name);
    return { name, pid, pidFile, state: 'running', identity, members: group, listeners: bound };
  });
  return { bootId: boot(), networkNamespace: network(), states };
}

function main() {
  const args = process.argv.slice(2);
  assert.deepEqual(args, ['--sc-056'], 'Use --sc-056. Historical final/safety-job preparation is sealed and cannot be regenerated.');
  const bundle = loadScBundle();
  const plan = makeScPlan(bundle, captureScFiles(bundle), captureScProcesses());
  const bytes = jsonBytes(plan);
  const filename = safeTarget(audit, planName);
  fs.writeFileSync(filename, bytes, { flag: 'wx', mode: 0o600, flush: true });
  console.log(JSON.stringify({ plan: filename, sha256: sha256(bytes), productionMutationPerformed: false }));
}

if (isEntry(import.meta.url)) main();
