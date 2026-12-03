import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { fileURLToPath, pathToFileURL } from 'node:url';

const windowsParent = '/mnt/c/Users/Administrator/AppData/Local/FAMS';
const packageParent = windowsParent + '/native-candidates';
const jobs = '/home/administrator/.local/share/fams-research/jobs';
const manifestName = 'native-candidate-manifest.json';
const copiedName = 'export-receipt.json';
const readyName = 'ARTIFACTS_RETAINED';
const toolchainManifestSha256 = '7caa941ec0fe94bd1bebae818099c1187d30fcf39f195cc4acd81a2682a51417';
export const workflowPackageMode = 'workflow-package';
const workflowBaseDigest = '940a8779a19e09d5759bb638df1c37b15029d873399d30c93c25c85c039d8aa5';
export const workflowPackageBase = '/home/administrator/.local/share/fams-research/imports/fams-sb-source-' + workflowBaseDigest.slice(0, 20);
export const workflowPackageConfig = Object.freeze({
  path: 'backend/config/asset-strategies/cn-market-closures.json', bytes: 1774,
  sha256: '94753a080f3fdf8761d5653d8b00e4bc3b70a87f40cebc673408ee636033de94',
});
const workflowLock = {
  path: 'backend/package-lock.json', bytes: 232422,
  sha256: '09665fec38145cbe8f32b8f0303ac75562e2d17d220467e7dde6ddaae71b5444',
};
const workflowBaseFiles = 807;
const workflowOverlaySha256 = 'f50d7f1cb662fa8593f0b5c55b2da7bb26a3235d5875f0ed1304fc0c7119f4c9';
const workflowSourceHelperSha256 = '50d973e5b2fac5357daa641bc5dddaf33fad6ef1334c09ff1dc95e8f71a9f0f7';
const workflowSnapshotScripts = ['native-workflow-source-inputs.mjs', 'run-native-backend-build.mjs', 'native-candidate-artifacts.mjs'];
const workflowRuntimeScripts = ['research-sandbox.sh', 'run-sb-transition-isolated.sh', 'prepare-sb-transition-job.mjs',
  'validate-sb-source-snapshot.mjs', 'native-candidate-artifacts.mjs', 'native-workflow-source-inputs.mjs'];
export const preheatPublicResources = Object.freeze({
  'daily-portfolio-review-human-checklist.html': '9ed574590adf26ce0ff522ce385674e8a1d0952400764ab4765d76f305f6a071',
  'formal-release-human-checklist.html': '5391f5f189e9d26c80d5bfcc612de4a4e2b44f112d9c06c622affae10230f7b4',
  'human-acceptance-guide/v2-step-1-sidepanel-guide.png': '30e0240df4403d15e21ab3ffd6576a912a099e5192dd2e3a15424f7ad57390e9',
  'human-acceptance-guide/v2-step-2-three-entry-guide.png': 'e6440e8503761c933c7d783c65fc267adcb55e47bcccd38fbf38ad9cb629532b',
  'human-acceptance-guide/v2-step-3-route-intents-guide.png': '1a1c0ca07130bd41bcb13452667c4e9f704bcde06605f73af32433e4b7ae4176',
  'human-acceptance-guide/v2-step-4-lifecycle-guide.png': '30d5d959cb6a2a7c1b674b0b1753752c567078c199762548d8a7dc05d818f4c7',
});

const profiles = {
  'native-package': {
    job: /^fams-sb-transition-[0-9]{3}$/, root: 'candidate', prefix: 'backend/',
    files: ['package.json', 'package-lock.json', 'prisma/schema.prisma'],
    trees: ['dist', 'node_modules/@prisma/client', 'node_modules/.prisma/client'],
    required: ['dist/index.js', 'node_modules/@prisma/client/package.json', 'node_modules/@prisma/client/default.js',
      'node_modules/.prisma/client/package.json', 'node_modules/.prisma/client/default.js',
      'node_modules/.prisma/client/schema.prisma', 'node_modules/.prisma/client/index.js',
      'node_modules/@prisma/client/runtime/library.js'],
    cleanupFile: 'cleanup.json', cleanupKey: 'cleanupPassed',
  },
  'preheat-package': {
    job: /^fams-mainline-integration-[0-9]{3}$/, root: 'candidate-source', prefix: '',
    files: ['frontend/platform-readonly/runtime.mjs', 'frontend/vite.config.ts', 'frontend/mainline-readonly-plugin.mjs',
      'frontend/qqq-sealed-preview.mjs', 'frontend/package.json', 'frontend/package-lock.json',
      'frontend/src/qqq-six-chart/main.tsx',
      'backend/scripts/research/qqq-research/feedback_revision/adapter.mjs',
      'backend/scripts/research/qqq-research/deployment_v2/adapter.mjs',
      'backend/scripts/research/qqq-research/app_integration/accepted-app-adapter.mjs'],
    trees: ['frontend/dist'],
    required: ['frontend/dist/index.html', 'frontend/dist/fams-user-guide.html',
      ...Object.keys(preheatPublicResources).map(name => 'frontend/dist/' + name)],
    cleanupFile: 'launcher-result.json', cleanupKey: 'cleanupVerified',
  },
};
profiles[workflowPackageMode] = {
  ...profiles['native-package'],
  files: [...profiles['native-package'].files, workflowPackageConfig.path.slice('backend/'.length)],
};

export const normalAppOrigin = 'http://127.0.0.1:4173';
export const normalApiOrigin = 'http://localhost:4000';
const normalCrossOriginReads = new Set(['/health', '/api/v1/alerts/unread?userId=default&limit=30']);

export function preheatRequestKind({ method, url, document, crossOrigin, hasAsset, shellReads, operationReads, submitPath }) {
  const suffix = url.pathname + url.search;
  if (url.username || url.password || url.hash) return null;
  if (url.origin === normalAppOrigin && method === 'GET'
    && (document ? ['/dashboard', '/user-guide'].includes(suffix) : hasAsset(suffix))) return 'asset';
  if (document) return null;
  const expectedOrigin = crossOrigin && normalCrossOriginReads.has(suffix) ? normalApiOrigin : normalAppOrigin;
  if (url.origin !== expectedOrigin) return null;
  if (method === 'OPTIONS' && expectedOrigin === normalApiOrigin && shellReads.has(suffix)) return 'cors-preflight';
  if (method === 'GET' && shellReads.has(suffix)) return expectedOrigin === normalApiOrigin ? 'cors-shell' : 'shell';
  if (method === 'GET' && operationReads.has(suffix)) return 'read';
  if (method === 'POST' && suffix === submitPath) return 'submit';
  return null;
}

export function preheatCorsPolicy({ method, suffix, host, origin, requestedMethod, requestedHeaders }) {
  if (host !== new URL(normalApiOrigin).host || origin !== normalAppOrigin)
    return { status: 403, reason: 'origin' };
  if (!normalCrossOriginReads.has(suffix)) return { status: 404, reason: 'path' };
  if (method === 'GET') return { status: 200, reason: 'read' };
  if (method !== 'OPTIONS' || requestedMethod !== 'GET') return { status: 405, reason: 'method' };
  if (requestedHeaders !== 'content-type') return { status: 403, reason: 'headers' };
  return { status: 204, reason: 'preflight' };
}

export const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function requireProjection(rows, select, count, expected, boundary) {
  const projection = rows.filter(row => select(row.path)).map(({ path, bytes, sha256 }) => ({ path, bytes, sha256 }))
    .sort((a, b) => a.path.localeCompare(b.path));
  const actualSha256 = sha256(JSON.stringify(projection));
  if (projection.length !== count || actualSha256 !== expected)
    throw Error(`PACKAGE_BASELINE_INVALIDATED:${boundary}:count=${projection.length}:${actualSha256}:expected=${expected}`);
  return { files: count, sha256: actualSha256 };
}

export function selectWorkflowPackageBase(root, lockFile) {
  const sums = readRegular(path.join(root, 'SHA256SUMS'), fs.readFileSync);
  if (sha256(sums) !== workflowBaseDigest) throw Error('PACKAGE_BASELINE_INVALIDATED:851 source index');
  const lines = sums.toString('utf8').trimEnd().split('\n');
  if (lines.length !== workflowBaseFiles) throw Error('PACKAGE_BASELINE_INVALIDATED:851 index count');
  const files = new Map();
  for (const line of lines) {
    const [sha256, relative] = line.split('  ');
    // Only the application and its admitted software config are copied from 851.
    if (relative !== workflowPackageConfig.path
      && !/^backend\/(src\/.+\.ts|package\.json|tsconfig\.json|prisma\/schema\.prisma)$/.test(relative)) continue;
    const inputSource = path.join(root, relative);
    const actual = measure(inputSource);
    if (actual.sha256 !== sha256) throw Error(`PACKAGE_BASELINE_INVALIDATED:851 file:${relative}`);
    files.set(relative, { path: relative, ...actual, inputSource });
  }
  requireProjection([...files.values()], () => true, 800,
    '0a477614ee531c8a80bb8115aa86e7174f9e749af408f18b247935754c4b781e', '851 application');
  verifyBytes(measure(lockFile), workflowLock);
  files.set(workflowLock.path, { ...workflowLock, inputSource: lockFile });
  return files;
}

export function workflowPackageBaseline(rows, overlay) {
  if (overlay?.manifestSha256 !== workflowOverlaySha256 || overlay.fileCount !== 22 || overlay.totalBytes !== 517289)
    throw Error('PACKAGE_BASELINE_INVALIDATED:workflow overlay manifest');
  requireProjection(overlay.entries, () => true, 22,
    '8d317130dff11eda85a7f047fb43faa2c4961b6db5fd4eb04b269ebd5a7b0abd', 'workflow overlay');
  const byPath = new Map(rows.map(row => [row.path, row]));
  const before = new Map(overlay.entries.map(row => [row.path, row.base]));
  const application = requireProjection(rows, name => name.startsWith('backend/'), 804,
    '261ae92a209d437983c50434bb4a210a273dd020872f04180a22885e12fcde8f', 'final workflow application');
  for (const entry of overlay.entries) {
    verifyBytes(byPath.get(entry.path) ?? {}, entry);
    if (entry.base !== null && entry.base?.path !== entry.path)
      throw Error(`PACKAGE_BASELINE_INVALIDATED:851 base path:${entry.path}`);
  }
  // New overlay paths have no 851 row to restore.
  const baselineRows = rows.filter(row => row.path !== workflowLock.path)
    .map(row => before.has(row.path) ? before.get(row.path) : row).filter(row => row !== null);
  const baseApplication = requireProjection(baselineRows, name => name.startsWith('backend/'), 800,
    '0a477614ee531c8a80bb8115aa86e7174f9e749af408f18b247935754c4b781e', '851 application');
  return {
    application,
    baselineSnapshot: { sourceDigest: workflowBaseDigest, files: workflowBaseFiles, application: baseApplication },
    overlay,
    bundledRuntimeConfig: workflowPackageConfig,
    dependencyLock: workflowLock,
    acceptedSourceReceiptSha256: 'f85ebb530767234bcea105f9a173012aaf4dc4369b43efb323a92b0567a74960',
    acceptedExecutionReceiptSha256: '825027f33871c7ad4b304c1b4d93538d8f2c735c9a7644559f67032c913d9125',
    sourceSchemaSha256: '93f0b1353446d0428205814fcd67fccb79678bea081d587f8ae488459995a052',
    generatedSchemaSha256: 'bc263ff7fe4e71f193e93cb9b7425eb17ef582cb3c4a27c9f9a0eedaf70677bd',
    inheritedEngineeringControls: { jobId: 'fams-sb-transition-851', tests: 56, rerun: false,
      scope: '851 historical affected validation, before the assetTrend HTTP status and history-only comparison consumer changes' },
    sealedRuntimeConfig: { path: 'backend/config/asset-strategies/c4-overheat-only-stock-ablation.json',
      bytes: 5973, sha256: 'ca95de3cabc8535c52396d4b43afbeb57834b754d56464466a1b13a8978503db',
      payloadRead: false, packageExternal: true },
  };
}

export function workflowPackageScripts(identity) {
  const rows = identity.sourceFiles;
  const sourceRows = rows.filter(row => !row.path.startsWith('backend/'));
  const snapshot = Object.fromEntries(workflowSnapshotScripts.map(name =>
    [name, sourceRows.find(row => row.path === 'scripts/' + name)?.sha256]));
  const runtime = Object.fromEntries(workflowRuntimeScripts.map(name => [name, identity.runtimeScripts?.[name]]));
  if (identity.mode !== workflowPackageMode || identity.financialInputMapping !== false
    || !Array.isArray(identity.realInputs) || identity.realInputs.length !== 0
    || sourceRows.length !== workflowSnapshotScripts.length
    || [...Object.values(snapshot), ...Object.values(runtime)].some(value => !/^[a-f0-9]{64}$/.test(value))
    || snapshot['native-workflow-source-inputs.mjs'] !== workflowSourceHelperSha256
    || runtime['native-workflow-source-inputs.mjs'] !== workflowSourceHelperSha256
    || runtime['native-candidate-artifacts.mjs'] !== snapshot['native-candidate-artifacts.mjs']
    || sha256(rows.map(row => `${row.sha256}  ${row.path}\n`).join('')) !== identity.sourceDigest
    || JSON.stringify(workflowPackageBaseline(rows, identity.workflowFreshnessOverlay)) !== JSON.stringify(identity.packageBaseline))
    throw Error('PACKAGE_WORKFLOW_SOURCE_IDENTITY_REFUSED');
  return { snapshot, runtime };
}

export function pinnedPackageVersions(root, requested) {
  const lockPins = {
    '/repo/backend': '8a54660b283138600c4e9f81f321081eb98b531cea5053061f39ea1c8be3c52a',
    '/repo/frontend': '28835e346017cc963ce6967a71dfc30438eac408057b536aed3c2acc65293656',
  };
  if (!Object.hasOwn(lockPins, root)) throw Error('PACKAGE_LOCK_ROOT_REFUSED');
  const lockFile = root + '/node_modules/.package-lock.json';
  const lockBytes = readRegular(lockFile, fs.readFileSync);
  const lockSha256 = sha256(lockBytes);
  if (lockSha256 !== lockPins[root]) throw Error('PACKAGE_TOOLCHAIN_LOCK_DRIFT');
  const lock = JSON.parse(lockBytes);
  const packages = Object.entries(requested).map(([name, range]) => {
    const key = 'node_modules/' + name;
    if (!/^(?:@[a-z0-9-]+\/)?[a-z0-9][a-z0-9.-]*$/.test(name) || typeof range !== 'string' || !lock.packages[key])
      throw Error(`PACKAGE_DEPENDENCY_METADATA_MISSING:${name}`);
    const packageBytes = readRegular(root + '/' + key + '/package.json', fs.readFileSync);
    const { name: actualName, version } = JSON.parse(packageBytes);
    const expected = lock.packages[key].version;
    if (name !== actualName || typeof version !== 'string'
      || (expected ? version !== expected : !/^@earendil-works\/pi-(agent-core|ai)$/.test(name)))
      throw Error(`PACKAGE_DEPENDENCY_METADATA_DRIFT:${name}`);
    return { name, requested: range, version, packageJsonSha256: sha256(packageBytes) };
  });
  return { lockSha256, packages, targetVerified: false };
}

function profileFor(mode, id) {
  const profile = Object.hasOwn(profiles, mode) && profiles[mode];
  if (!profile || !profile.job.test(id)) throw Error('PACKAGE_PROFILE_REFUSED');
  return profile;
}

function safePath(relative) {
  const prismaSqliteRuntime = typeof relative === 'string'
    && /^(?:backend\/)?node_modules\/@prisma\/client\/runtime\/query_engine_bg\.sqlite\.(?:js|wasm)$/.test(relative);
  if (typeof relative !== 'string' || !relative.split('/').every(part =>
    /^[A-Za-z0-9_.@-]+$/.test(part) && !part.startsWith('..') && !part.endsWith('.')
    && !(/^\./.test(part) && part !== '.prisma')
    && !/^(con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i.test(part)
    && !/^(logs?|backups?|data-private)$/i.test(part)
    && (!/\.(db3?|sqlite3?|wal|shm|journal|bak|lock|log)(?:[-.]|$)/i.test(part)
      || prismaSqliteRuntime && part === path.posix.basename(relative))))
    throw Error(`PACKAGE_PATH_REFUSED:${relative}`);
}

function permitted(profile, name) {
  if (profile.files.includes(name)) return true;
  if (profile.prefix && name.startsWith('dist/'))
    return /\.(js|json)$/.test(name) && !/(^|\/)(__tests__|tests|fixtures)(\/|$)|\.(test|spec)\./i.test(name);
  if (profile.prefix && name.startsWith('node_modules/'))
    return profile.trees.some(tree => name.startsWith(tree + '/'))
      && !/\/(@prisma\/client\/(generator-build|scripts)\/|(?:test|tests|__tests__|fixtures)\/)|\.(test|spec)\./i.test(name)
      && /(?:\.(?:[cm]?js|[cm]?ts|json|prisma|node|wasm|map|md)$|\/LICENSE$)/.test(name);
  return !profile.prefix && (profile.required.includes(name)
    || /^frontend\/dist\/assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?|ttf|png|jpe?g|webp|svg|ico)$/.test(name));
}

function omitted(name) {
  return /^dist\//.test(name) && (/\.(?:js|d\.ts)\.map$|\.d\.ts$/.test(name)
    || /(^|\/)(__tests__|tests|fixtures)(\/|$)|\.(test|spec)\./i.test(name))
    || /^frontend\/dist\/assets\/[A-Za-z0-9_.-]+\.(?:js|css)\.map$/.test(name)
    || /^node_modules\/@prisma\/client\/(generator-build|scripts)\//.test(name);
}

function directory(location) {
  const stat = fs.lstatSync(location);
  if (!stat.isDirectory() || fs.realpathSync(location) !== location)
    throw Error(`PACKAGE_DIRECTORY_REFUSED:${location}`);
}

function sameStat(a, b) {
  return ['dev', 'ino', 'mode', 'nlink', 'size', 'mtimeNs', 'ctimeNs'].every(key => a[key] === b[key]);
}

function readRegular(filename, consume) {
  directory(path.dirname(filename));
  const before = fs.lstatSync(filename, { bigint: true });
  if (!before.isFile() || before.nlink !== 1n) throw Error(`PACKAGE_FILE_REFUSED:${filename}`);
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    if (!sameStat(before, fs.fstatSync(fd, { bigint: true }))) throw Error('PACKAGE_FILE_REPLACED');
    const result = consume(fd);
    if (!sameStat(before, fs.fstatSync(fd, { bigint: true })) || !sameStat(before, fs.lstatSync(filename, { bigint: true })))
      throw Error('PACKAGE_FILE_CHANGED');
    return result;
  } finally { fs.closeSync(fd); }
}

function readJson(filename) {
  return readRegular(filename, fd => JSON.parse(fs.readFileSync(fd, 'utf8')));
}

function measure(filename, destFd) {
  return readRegular(filename, fd => {
    const buf = Buffer.allocUnsafe(128 * 1024);
    const hash = createHash('sha256');
    let bytes = 0, length;
    while ((length = fs.readSync(fd, buf, 0, buf.length, null)) > 0) {
      hash.update(buf.subarray(0, length));
      if (destFd !== undefined) {
        let offset = 0;
        while (offset < length) {
          const written = fs.writeSync(destFd, buf, offset, length - offset);
          if (written === 0) throw Error('PACKAGE_SHORT_WRITE');
          offset += written;
        }
      }
      bytes += length;
    }
    return { bytes, sha256: hash.digest('hex') };
  });
}

function uniquePaths(paths) {
  const seen = new Map();
  for (const name of paths) {
    safePath(name);
    const parts = name.split('/');
    for (let index = 1; index <= parts.length; index++) {
      const current = parts.slice(0, index).join('/');
      const key = current.toLowerCase();
      const kind = index === parts.length ? 'file' : 'dir';
      const prior = seen.get(key);
      if (prior && (prior.current !== current || prior.kind !== kind || kind === 'file'))
        throw Error(`PACKAGE_PATH_COLLISION:${name}`);
      seen.set(key, { current, kind });
    }
  }
}

function inventory(root, profile) {
  directory(root);
  if (profile === profiles[workflowPackageMode]) {
    assertNames(path.join(root, 'config'), ['asset-strategies']);
    assertNames(path.join(root, 'config/asset-strategies'), [path.posix.basename(workflowPackageConfig.path)]);
  }
  const files = [...profile.files];
  const walk = relative => {
    const dir = path.join(root, relative);
    directory(dir);
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const next = relative + '/' + entry.name;
      safePath(next);
      if (entry.isDirectory()) walk(next);
      else {
        if (!entry.isFile()) throw Error(`PACKAGE_FILE_REFUSED:${next}`);
        if (permitted(profile, next)) files.push(next);
        else if (!omitted(next)) throw Error(`PACKAGE_UNEXPECTED_OUTPUT:${next}`);
      }
    }
  };
  for (const tree of profile.trees) walk(tree);
  if (profile.required.some(name => !files.includes(name))
    || (profile.prefix && !files.some(name => /^node_modules\/\.prisma\/client\/libquery_engine-.+\.node$/.test(name)))
    || (!profile.prefix && !files.some(name => /^frontend\/dist\/assets\/.+\.js$/.test(name))))
    throw Error('PACKAGE_REQUIRED_COMPONENT_MISSING');
  uniquePaths(files);
  return files.sort();
}

function writeJson(filename, value) {
  directory(path.dirname(filename));
  const fd = fs.openSync(filename, 'wx', 0o600);
  try {
    fs.writeFileSync(fd, JSON.stringify(value, null, 2) + '\n');
    fs.fsyncSync(fd);
  } finally { fs.closeSync(fd); }
}

export function writeCandidateManifest(work, identity, build) {
  const { mode, jobId, sourceDigest, packageBaseline } = identity;
  const profile = profileFor(mode, jobId);
  if (identity.financialInputMapping !== false || identity.realInputs?.length !== 0 || !packageBaseline
    || identity.toolchainManifestSha256 !== toolchainManifestSha256)
    throw Error('PACKAGE_SOURCE_IDENTITY_REFUSED');
  const root = path.join(work, profile.root);
  const files = inventory(root, profile).map(name => ({ path: profile.prefix + name, ...measure(path.join(root, name)) }));
  const manifest = { schemaVersion: 'fams.native-candidate.v1', mode, jobId, sourceDigest, packageBaseline,
    ...(mode === workflowPackageMode ? { sourceScripts: workflowPackageScripts(identity) } : {}),
    financialInputMapping: false, realInputs: [], toolchainManifestSha256, build, files, targetDependenciesVerified: false };
  verifyManifest(manifest, identity, profile);
  writeJson(path.join(work, 'results', manifestName), manifest);
}

function verifyManifest(manifest, identity, profile) {
  const { mode, jobId, sourceDigest, packageBaseline, files } = manifest;
  if (manifest.schemaVersion !== 'fams.native-candidate.v1' || identity.mode !== mode || identity.jobId !== jobId
    || !/^[a-f0-9]{64}$/.test(sourceDigest) || identity.sourceDigest !== sourceDigest || !identity.packageBaseline
    || identity.financialInputMapping !== false || identity.realInputs?.length !== 0
    || JSON.stringify(packageBaseline) !== JSON.stringify(identity.packageBaseline)
    || manifest.toolchainManifestSha256 !== toolchainManifestSha256 || identity.toolchainManifestSha256 !== toolchainManifestSha256
    || manifest.financialInputMapping !== false || manifest.realInputs?.length !== 0 || manifest.targetDependenciesVerified !== false
    || !Array.isArray(files) || !files.length) throw Error('PACKAGE_MANIFEST_IDENTITY_REFUSED');
  uniquePaths(files.map(row => row.path));
  for (const row of files) {
    if (!row.path.startsWith(profile.prefix) || !permitted(profile, row.path.slice(profile.prefix.length))
      || !Number.isSafeInteger(row.bytes) || row.bytes <= 0 || !/^[a-f0-9]{64}$/.test(row.sha256))
      throw Error(`PACKAGE_MANIFEST_ROW_REFUSED:${row.path}`);
  }
  const fileMap = new Map(files.map(row => [row.path, row]));
  const checkSha = (name, sha256) => {
    if (!/^[a-f0-9]{64}$/.test(sha256) || fileMap.get(name)?.sha256 !== sha256)
      throw Error(`PACKAGE_BUILD_FILE_IDENTITY_REFUSED:${name}`);
  };
  if (profile.prefix) {
    checkSha('backend/prisma/schema.prisma', packageBaseline.generatedSchemaSha256);
    checkSha('backend/node_modules/.prisma/client/schema.prisma', packageBaseline.generatedSchemaSha256);
    if (mode === workflowPackageMode) {
      verifyBytes(fileMap.get(workflowPackageConfig.path) ?? {}, workflowPackageConfig);
      verifyBytes(fileMap.get(workflowLock.path) ?? {}, workflowLock);
      const sourcePackage = identity.sourceFiles.find(row => row.path === 'backend/package.json');
      verifyBytes(fileMap.get(sourcePackage.path) ?? {}, sourcePackage);
      const { build } = manifest;
      const expectedSteps = ['format-task-schema', 'generate-native-client', 'strict-native-types', 'compile-native-backend'];
      if (JSON.stringify(manifest.sourceScripts) !== JSON.stringify(workflowPackageScripts(identity))
        || build.entrypoint !== 'backend/dist/index.js' || build.sourceSchemaSha256 !== packageBaseline.sourceSchemaSha256
        || build.generatedSchemaSha256 !== packageBaseline.generatedSchemaSha256
        || build.formattedSchemaSha256 !== build.generatedSchemaSha256 || build.modelCount !== 99
        || (build.compilerChecks?.length !== expectedSteps.length)
        || build.compilerChecks.some((step, index) => step.name !== expectedSteps[index] || step.exitCode !== 0 || step.signal || step.error)
        || build.externalRequirements?.runtimePackages?.targetVerified !== false)
        throw Error('PACKAGE_WORKFLOW_BUILD_IDENTITY_REFUSED');
    }
  } else {
    const { build } = manifest;
    checkSha('frontend/dist/index.html', build.indexSha256);
    checkSha('frontend/dist/fams-user-guide.html', build.guideSha256);
    checkSha('frontend/platform-readonly/runtime.mjs', build.runtime.sha256);
    for (const name of Object.keys(preheatPublicResources))
      checkSha('frontend/dist/' + name, packageBaseline.publicResources[name]);
    const buildAssetPaths = build.artifacts.map(row => 'frontend/dist/' + row.path);
    uniquePaths(buildAssetPaths);
    for (const asset of build.artifacts) verifyBytes(fileMap.get('frontend/dist/' + asset.path) ?? {}, asset);
    if (buildAssetPaths.length !== files.filter(row => row.path.startsWith('frontend/dist/assets/')).length)
      throw Error('PACKAGE_BUILD_ASSET_SET_MISMATCH');
  }
}

function verifyBytes(actual, row) {
  if (actual.bytes !== row.bytes || actual.sha256 !== row.sha256) throw Error(`PACKAGE_BYTES_MISMATCH:${row.path}`);
}

function mkdirUnder(root, relative) {
  let current = root;
  directory(current);
  for (const part of relative.split('/').filter(Boolean)) {
    current = path.join(current, part);
    try { fs.mkdirSync(current, { mode: 0o700 }); }
    catch (error) { if (error.code !== 'EEXIST') throw error; }
    directory(current);
  }
}

function assertNames(directoryPath, expectedNames) {
  const actual = fs.readdirSync(directoryPath).sort();
  if (JSON.stringify(actual) !== JSON.stringify([...expectedNames].sort())) throw Error('PACKAGE_DESTINATION_SET_MISMATCH');
}

function verifyOutput(destination, manifest) {
  const directories = new Map([['', new Set([manifestName, copiedName])]]);
  for (const row of manifest.files) {
    const parts = row.path.split('/');
    for (let index = 0; index < parts.length; index++) {
      const dir = parts.slice(0, index).join('/');
      if (!directories.has(dir)) directories.set(dir, new Set());
      directories.get(dir).add(parts[index]);
    }
    verifyBytes(measure(path.join(destination, row.path)), row);
  }
  for (const [relative, names] of directories) assertNames(path.join(destination, relative), names);
}

function rejectExistingDestination(destination) {
  if (fs.readdirSync(path.dirname(destination)).some(name => name.toLowerCase() === path.basename(destination).toLowerCase()))
    throw Error('PACKAGE_DESTINATION_EXISTS');
}

// This function is called by the trusted namespace wrapper after the chrooted task exits.
export function exportCandidate(work, destination, identity, { beforeCopy = () => {} } = {}) {
  const profile = profileFor(identity.mode, identity.jobId);
  const manifest = readJson(path.join(work, 'results', manifestName));
  verifyManifest(manifest, identity, profile);
  const root = path.join(work, profile.root);
  const actual = inventory(root, profile).map(name => profile.prefix + name).sort();
  if (JSON.stringify(actual) !== JSON.stringify(manifest.files.map(row => row.path).sort()))
    throw Error('PACKAGE_SOURCE_SET_MISMATCH');
  directory(path.dirname(destination));
  rejectExistingDestination(destination);
  fs.mkdirSync(destination, { mode: 0o700 });
  const made = new Set([destination]);
  for (const row of manifest.files) {
    const target = path.join(destination, row.path);
    let current = destination;
    for (const part of row.path.split('/').slice(0, -1)) {
      directory(current);
      current = path.join(current, part);
      if (!made.has(current)) {
        fs.mkdirSync(current, { mode: 0o700 });
        made.add(current);
      }
    }
    directory(current);
    beforeCopy(row);
    const fd = fs.openSync(target, 'wx', 0o600);
    try {
      verifyBytes(measure(path.join(root, row.path.slice(profile.prefix.length)), fd), row);
      fs.fsyncSync(fd);
    } finally { fs.closeSync(fd); }
    verifyBytes(measure(target), row);
  }
  writeJson(path.join(destination, manifestName), manifest);
  const manifestIdentity = measure(path.join(destination, manifestName));
  writeJson(path.join(destination, copiedName), { mode: identity.mode, jobId: identity.jobId,
    ...(identity.mode === workflowPackageMode ? { sourceDigest: manifest.sourceDigest } : {}),
    files: manifest.files.length, bytes: manifest.files.reduce((total, row) => total + row.bytes, 0),
    manifestIdentity, copiedAndReadBack: true, cleanupPending: true });
}

export function finishCandidate(destination, identity, expectedManifest, cleanup, scopeExit, cleanupExit,
  { mark = location => fs.mkdirSync(location, { mode: 0o700 }) } = {}) {
  const profile = profileFor(identity.mode, identity.jobId);
  if (scopeExit !== 0 || cleanupExit !== 0 || cleanup?.[profile.cleanupKey] !== true
    || cleanup.exitCode !== 0 || cleanup.jobId !== identity.jobId || cleanup.mode !== identity.mode)
    throw Error(`PACKAGE_LAUNCH_OR_CLEANUP_FAILED:${scopeExit}:${cleanupExit}`);
  const manifestFile = path.join(destination, manifestName);
  const manifest = readJson(manifestFile);
  verifyManifest(manifest, identity, profile);
  if (JSON.stringify(manifest) !== JSON.stringify(expectedManifest)) throw Error('PACKAGE_EXPORTED_MANIFEST_DRIFT');
  const receipt = readJson(path.join(destination, copiedName));
  if (receipt.jobId !== identity.jobId || receipt.mode !== identity.mode || receipt.copiedAndReadBack !== true
    || receipt.manifestIdentity?.sha256 !== measure(manifestFile).sha256 || receipt.files !== manifest.files.length)
    throw Error('PACKAGE_EXPORT_RECEIPT_REFUSED');
  if (identity.mode === workflowPackageMode && (receipt.sourceDigest !== manifest.sourceDigest || receipt.cleanupPending !== true
    || receipt.bytes !== manifest.files.reduce((total, row) => total + row.bytes, 0)
    || receipt.manifestIdentity?.bytes !== measure(manifestFile).bytes))
    throw Error('PACKAGE_EXPORT_RECEIPT_REFUSED');
  verifyOutput(destination, manifest);
  // Exclusive mkdir makes the final marker indivisible. All verification precedes it.
  mark(path.join(destination, readyName));
}

function runCli() {
  const [action, mode, jobId, scopeCode, cleanupCode] = process.argv.slice(2);
  if (!['preflight', 'export', 'finish'].includes(action)
    || (action === 'finish' ? process.argv.length !== 7 || !/^\d+$/.test(scopeCode) || !/^\d+$/.test(cleanupCode)
      : process.argv.length !== 5)) throw Error('PACKAGE_INVOCATION_REFUSED');
  const profile = profileFor(mode, jobId);
  const job = path.join(jobs, jobId), destination = path.join(packageParent, jobId);
  const phase = action === 'export' ? 'copy' : action;
  try {
    const identity = readJson(path.join(job, 'source-identity.json'));
    if (identity.mode !== mode || identity.jobId !== jobId) throw Error('PACKAGE_JOB_IDENTITY_REFUSED');
    const helper = measure(fileURLToPath(import.meta.url)).sha256;
    if ((identity.runtimeScripts?.['native-candidate-artifacts.mjs']
      ?? identity.sourceFiles?.find(row => row.path === 'scripts/native-candidate-artifacts.mjs')?.sha256) !== helper)
      throw Error('PACKAGE_EXPORT_HELPER_IDENTITY_REFUSED');
    if (mode === workflowPackageMode) workflowPackageScripts(identity);
    if (action === 'preflight') {
      directory(windowsParent);
      if (fs.lstatSync(packageParent, { throwIfNoEntry: false })) {
        directory(packageParent);
        rejectExistingDestination(destination);
      }
    } else if (action === 'export') {
      directory(windowsParent);
      mkdirUnder(windowsParent, 'native-candidates');
      exportCandidate(path.join(job, '.sandbox-root/work'), destination, identity);
    } else {
      if (Number(scopeCode) !== 0 || Number(cleanupCode) !== 0)
        throw Error(`PACKAGE_LAUNCH_OR_CLEANUP_FAILED:${scopeCode}:${cleanupCode}`);
      const cleanup = readJson(path.join(job, profile.cleanupFile));
      const manifest = readJson(path.join(job, 'results', manifestName));
      finishCandidate(destination, identity, manifest, cleanup, Number(scopeCode), Number(cleanupCode));
    }
  } catch (error) {
    writeJson(path.join(job, `package-${phase}-failure.json`), { mode, jobId, phase, scopeCode, cleanupCode,
      destination, artifactsRetained: false, error: error.message });
    throw error;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) runCli();
