import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const target = '/mnt/c/workspace/financial-asset-manager';
const windows = '/mnt/c/Users/Administrator/AppData/Local/FAMS';
const audit = 'docs/audits/platform-productization-2026-11-21';
const scopeFile = 'SC_NATIVE_PUBLICATION_FILE_SCOPE_20261202.json';
const releaseFile = 'SF_WORKFLOW_PUBLICATION_BINDING_20261203.json';
const frontendReleaseFile = 'SF_FRONTEND_RESULT_BINDING_20261203.json';
const namedFrontendRelease = /^SF_[A-Z0-9]+(?:_[A-Z0-9]+)*_FRONTEND_BINDING_[0-9]{8}\.json$/;
const previousFrontendProfileSha = 'e5a56676c0bc5ca80029c968661a5cfec3c226fd4e3c4c36f9b930456e7efc3c';
const priorFullProfileShas = [
  previousFrontendProfileSha,
  'bf5f0579a04c383ca9f498daa4b80bf28f3c624195fc62dc9d2d81d9b8d5a3b0',
  '6c725c36f8eb343270cd2bc7f370f18af20147e0dacf2366ac8c87614e3d7ba3',
  '132385914ca14099180a90dfe887b9211b4c384b8ea3a85bb98b80e0ae17aa75',
  '5f6666a7864212ad7d8bbacd41d5f8a046b627a32a6af09efac5aa3bc2eff771',
];
const priorProductProfileShas = [
  '742ddf5145d241ed690722927ee2e753434127394e338d4041349d1b9f4bc4bf',
  '02b1aa1aa2fc1c4beee4e7d29fa392b54f55650c2cb2a6487cd6b1d8346e78be',
  'a82c3dea82e18fdf150537c054931e002004d58a1ef21749949fbd760f0dd189',
];
const index = 'frontend/dist/index.html';
const calendar = 'backend/config/asset-strategies/cn-market-closures.json';
const controlsRoot = windows + '/normal-lifecycle-controls-20261202/codex-fix/live-handoff';
const lifecycleFile = 'SC_NORMAL_LIFECYCLE_FILE_SCOPE_LIVE_HANDOFF_20261202.json';
const lifecyclePaths = [
  'scripts/mainline-publication-safety.mjs',
  'scripts/fams-lifecycle-coordination.mjs',
  'scripts/fams-service-controller.mjs',
  'scripts/start-fams.sh',
];
const lifecycleTools = [
  'scripts/mainline-native-publication.mjs', 'scripts/mainline-native-maintenance.mjs',
  'scripts/verify-mainline-native-publication.mjs', 'scripts/verify-mainline-native-maintenance.mjs',
  'scripts/verify-fams-lifecycle-coordination.mjs',
];
const manifestFile = 'native-candidate-manifest.json';
const maxBytes = 32 * 1024 * 1024;
const profilePath = fileURLToPath(import.meta.url);
const local = path.dirname(profilePath);
const toolPins = {
  [local + '/mainline-publication-safety.mjs']: '6b317c92f43aa57275438bd5555284305af0bda1463f89648d9cdca33b8c29ce',
  [local + '/prepare-mainline-publication.mjs']: '99f80f6095420a92f5f8fdb33cef873c97e60a4b30cd50bc76e5480ba6616467',
  [local + '/execute-mainline-publication.mjs']: '7bfe95205c35aefca553702434cdc503c8eead2d67e3febcd2f9558412b1653c',
  '/home/administrator/.local/share/fams-platform/sb-account-candidate-20261130-v1/frontend-publication-v2.mjs':
    '595f6d9db8cefd88bf67bc980e28256737c47300002d64eb3ceb7e61fb1d187a',
};
const production = {
  target,
  scope: target + '/' + audit + '/' + scopeFile,
  scopeSha: '23652cfcb859c0732ccd7ae827f24e4c0b02bd0b492c8b84313894c4e9113992',
  receipts: {
    [target + '/' + audit + '/SF_NATIVE_PACKAGE_CODEX_ACCEPTANCE_20261202.md']:
      '7f1a2de8639e9c4b348fbad20f7d8ddd14fce0b2f22dbcb59004b217c8dc7afc',
    [target + '/' + audit + '/SF_NATIVE_PACKAGE_INDEPENDENT_REVIEW_20261202.md']:
      '1cde5116a13bb6fc43e538ea40e26c81a6351436cb1c80241b1486abe2c935a1',
  },
  recovery: windows + '/native-publication-recovery',
  candidates: {
    backend: {
      jobId: 'fams-sb-transition-844', mode: 'native-package', count: 400,
      sha: '25b0dcc2273ab2d573c0eaf30e52b4c176fd9d33034efbc0133f15046e6614b5',
    },
    frontend: {
      jobId: 'fams-mainline-integration-077', mode: 'preheat-package', count: 74,
      sha: '2bf3d52fcd9f94bdc55574323a0301bed121f1c72f0a9251786bfc2846e8a052',
    },
  },
  candidateRoot: windows + '/native-candidates',
  counts: { backend: 30, frontend: 64 },
};
const sides = ['backend', 'frontend'];
const frontendComponents = ['frontend'];
const frontend086 = { jobId: 'fams-mainline-integration-086', mode: 'preheat-package', count: 74,
  sha: 'a2817bc28a229e1d8be844382d334cce8c329225359b0f02f6e36b6f6a4ec5eb' };
const frontend086Source = {
  engineeringSourceSha256: '75184c325c3180e7495d4eb26e06d8e19c7321aadb905413a293364d7198923a',
  independentReview: { file: 'SF_COMPARISON_RESULT_OWNERSHIP_REVIEW_20261203.md',
    sha256: 'e87d799cb40cf298a227c74bd5f36d36ead3deac8c00553339357941cfc499e3' },
};
const activeSides = config => config.frontendOnly ? frontendComponents : sides;
const counts = production.counts;
const requiredHooks = [
  'bindApproval', 'checkQuiescence', 'createConsistentBackup', 'verifyMaintenanceWriter',
  'stopGracefully', 'assertCommitFence', 'startControlled', 'verifyServed',
];
const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const json = value => Buffer.from(JSON.stringify(value, null, 2) + '\n');
const pinOf = bytes => ({ bytes: bytes.length, sha256: hash(bytes) });
const samePin = (left, right) => left === null || right === null ? left === right :
  left.bytes === right.bytes && left.sha256 === right.sha256;
const inodeOf = stat => ({ dev: String(stat.dev), ino: String(stat.ino) });
const sameInode = (left, right) => left && right && left.dev === right.dev && left.ino === right.ino;
const sha = /^[a-f0-9]{64}$/;
const segment = /^[A-Za-z0-9_@.-]+$/;
const reserved = /^(?:con|prn|aux|nul|com[0-9]|lpt[0-9])(?:\.|$)/i;
const failure = (code, message) => Object.assign(new Error(message), { code });
const detail = error => ({ code: error?.code ?? null, error: String(error), secondary: error?.secondary ?? [] });

function relative(name) {
  assert(typeof name === 'string' && name.length <= 512 && name.split('/').every(part =>
    segment.test(part) && !part.endsWith('.') && !reserved.test(part)), 'UNSAFE_RELATIVE_PATH');
  return name;
}

function statOptional(filename) {
  try { return fs.lstatSync(filename, { bigint: true }); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

function directory(root) {
  assert(fs.lstatSync(root).isDirectory() && fs.realpathSync(root) === root, 'UNSAFE_DIRECTORY');
  return root;
}

// Resolve each component before opening the leaf. DrvFS can resolve a different
// spelling to the same file, including when the deployed spelling is absent.
function location(root, name) {
  let current = directory(root);
  const parts = relative(name).split('/');
  for (const [offset, part] of parts.entries()) {
    const matches = fs.readdirSync(current).filter(entry => entry.toLowerCase() === part.toLowerCase());
    assert(matches.length === 0 || (matches.length === 1 && matches[0] === part), 'CASE_COLLISION:' + name);
    current = path.join(current, part);
    const stat = statOptional(current);
    if (!stat) return path.join(current, ...parts.slice(offset + 1));
    assert(!stat.isSymbolicLink(), 'SYMLINK_REFUSED:' + name);
    if (offset + 1 < parts.length) assert(stat.isDirectory(), 'DIRECTORY_REQUIRED:' + name);
  }
  return current;
}

function read(filename) {
  const entry = statOptional(filename);
  if (!entry) return null;
  assert(entry.isFile() && entry.size <= maxBytes && fs.realpathSync(filename) === filename,
    'BOUNDED_REGULAR_FILE_REQUIRED:' + filename);
  const fd = fs.openSync(filename, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW | fs.constants.O_NONBLOCK);
  try {
    const stat = fs.fstatSync(fd, { bigint: true });
    assert(stat.isFile() && stat.size <= maxBytes && sameInode(inodeOf(entry), inodeOf(stat)), 'FILE_IDENTITY_CHANGED');
    const buffer = Buffer.alloc(Number(stat.size) + 1);
    let length = 0;
    while (length < buffer.length) {
      const amount = fs.readSync(fd, buffer, length, buffer.length - length, null);
      if (amount === 0) break;
      length += amount;
    }
    const after = fs.fstatSync(fd, { bigint: true });
    assert(length === Number(stat.size) && stat.mtimeNs === after.mtimeNs && stat.ctimeNs === after.ctimeNs,
      'FILE_CHANGED_DURING_READ:' + filename);
    const bytes = buffer.subarray(0, length);
    return { bytes, pin: pinOf(bytes), identity: inodeOf(stat), mode: Number(stat.mode & 0o777n) };
  } finally { fs.closeSync(fd); }
}

function pinned(filename, expected, label) {
  const value = read(filename);
  assert(value && value.pin.sha256 === expected, label + ':' + filename);
  return value.bytes;
}

function normalizePin(value) {
  assert(value && Number.isSafeInteger(value.bytes) && value.bytes >= 0 && value.bytes <= maxBytes &&
    typeof value.sha256 === 'string' && sha.test(value.sha256) && Object.keys(value).length === 2, 'INVALID_FILE_PIN');
  return { bytes: value.bytes, sha256: value.sha256 };
}

function uniqueMap(rows) {
  assert(Array.isArray(rows), 'EXPECTED_ROW_ARRAY');
  const exact = new Map();
  const spelling = new Map();
  for (const row of rows) {
    const parts = relative(row.path).split('/');
    assert(!exact.has(row.path), 'DUPLICATE_PATH:' + row.path);
    for (const [offset] of parts.entries()) {
      const name = parts.slice(0, offset + 1).join('/');
      const folded = name.toLowerCase();
      assert(!spelling.has(folded) || spelling.get(folded) === name, 'CASE_COLLISION:' + name);
      spelling.set(folded, name);
    }
    exact.set(row.path, row);
  }
  return exact;
}

function allowed(side, name, bound = false) {
  if (side === 'frontend') return name.startsWith('frontend/dist/');
  if (bound) return name === calendar ||
    (/^backend\/dist\/(?:routes|services)\/.+\.js$/.test(name) && !/(?:^|\/)(?:__tests__|tests?)\/|\.(?:test|spec)\.js$/.test(name));
  return /^backend\/dist\/(?:platform|routes|services)\/.+\.js$/.test(name) ||
    /^backend\/node_modules\/\.prisma\/client\/(?:edge\.js|index-browser\.js|index\.d\.ts|index\.js|package\.json|schema\.prisma|wasm\.js)$/.test(name);
}

function retainedAsset(name) {
  return /^frontend\/dist\/assets\/(?:[^/]*-)?[\w-]{8}\.[A-Za-z0-9]+$/.test(name) && name.includes('-', 'frontend/dist/assets/'.length);
}

function observedPrevious(row, side) {
  if (side === 'frontend') return row.previous === null ? null : normalizePin(row.previous);
  if (row.status === 'missing') {
    assert(!Object.hasOwn(row, 'previous') || row.previous === null, 'MISSING_PREVIOUS_MUST_BE_NULL');
    return null;
  }
  assert.equal(row.status, 'different', 'UNKNOWN_BACKEND_OBSERVATION');
  return normalizePin(row.previous);
}

function readTarget(root, row, after = false, installedMode = null) {
  const filename = location(root, row.path);
  const current = read(filename);
  const expected = after ? row.next : row.previous;
  const mode = after && installedMode !== null ? installedMode : row.mode;
  if (!samePin(current?.pin ?? null, expected) || (current && mode !== null && current.mode !== mode)) {
    throw failure('CAS_CONFLICT', 'FILE_CAS_CONFLICT:' + row.path);
  }
  return { filename, current };
}

function checksFor(config) {
  const inputs = { ...config.receipts, [config.scope]: config.scopeSha };
  if (config.lifecycle) inputs[config.lifecycle.scope] = config.lifecycle.sha;
  if (config.sourceReview) inputs[config.sourceReview.path] = config.sourceReview.sha256;
  for (const side of activeSides(config)) {
    const item = config.candidates[side];
    inputs[manifestPath(config, item)] = item.sha;
    if (config.baseline) inputs[manifestPath(config, config.baseline[side])] = config.baseline[side].sha;
  }
  if (config.release) inputs[config.release.path] = config.release.sha256;
  return inputs;
}

const manifestPath = (config, item) => path.join(config.candidateRoot, item.jobId, manifestFile);

function releaseConfig(config, bytes) {
  assert.equal(hash(bytes), config.binding.sha256, 'RELEASE_BINDING_DRIFT');
  const binding = JSON.parse(bytes);
  assert.equal(binding.schemaVersion, 'fams.native.publication.release-binding.v1');
  assert.equal(binding.notAnExecutionApproval, true);
  assert.equal(binding.target, config.target, 'RELEASE_TARGET');
  const components = activeSides(config);
  if (config.frontendOnly) {
    assert.deepEqual(binding.components, frontendComponents, 'FRONTEND_COMPONENT_REQUIRED');
    assert.equal(binding.processActions, 'none', 'FRONTEND_RESTART_NOT_AUTHORIZED');
    for (const map of [binding.candidates, binding.baseline, binding.allowlist]) {
      assert.deepEqual(Object.keys(map ?? {}), frontendComponents, 'INACTIVE_COMPONENT_DECLARED');
    }
  } else {
    assert(!Object.hasOwn(binding, 'components'), 'WRONG_RELEASE_COMPONENT');
  }
  const identities = (items, baseline) => Object.fromEntries(components.map(side => {
    const item = items?.[side];
    const jobPattern = side === 'backend' ? /^fams-sb-transition-[0-9]+$/ : /^fams-mainline-integration-[0-9]+$/;
    const expectedMode = side === 'backend' && !baseline ? 'workflow-package' : production.candidates[side].mode;
    assert(typeof item?.jobId === 'string' && item.jobId.length <= 64 && jobPattern.test(item.jobId) &&
      item.mode === expectedMode && typeof item.manifestSha === 'string' &&
      sha.test(item.manifestSha) && Number.isSafeInteger(item.count) && item.count > 0, 'RELEASE_CANDIDATE_IDENTITY');
    return [side, { jobId: item.jobId, mode: item.mode, count: item.count, sha: item.manifestSha }];
  }));
  const candidates = identities(binding.candidates, false);
  const baseline = identities(binding.baseline, true);
  const allowlist = Object.fromEntries(components.map(side => {
    const names = binding.allowlist?.[side];
    const retainedFrontend = !config.frontendOnly && side === 'frontend' &&
      candidates[side].jobId === baseline[side].jobId;
    if (retainedFrontend) assert.deepEqual(candidates[side], baseline[side], 'RELEASE_BASELINE_IDENTITY');
    assert(Array.isArray(names) && names.length > 0 && names.length <= candidates[side].count &&
      (retainedFrontend || candidates[side].jobId !== baseline[side].jobId), 'RELEASE_ALLOWLIST_COUNT');
    const rows = uniqueMap(names.map(name => ({ path: name })));
    assert(names.every(name => allowed(side, name, true)), 'OUTSIDE_RELEASE_ALLOWLIST');
    return [side, rows];
  }));
  assert(allowlist.frontend.has(index), 'RELEASE_INDEX_REQUIRED');
  let sourceReview;
  if (config.frontendOnly) {
    const source = binding.source;
    assert(sha.test(source?.engineeringSourceSha256 ?? '') &&
      /^[A-Za-z0-9_-]+\.md$/.test(source?.independentReview?.file ?? '') &&
      sha.test(source.independentReview.sha256), 'FRONTEND_ACCEPTANCE_SOURCE_REQUIRED');
    sourceReview = { path: path.join(path.dirname(config.binding.path), source.independentReview.file),
      sha256: source.independentReview.sha256 };
    if (config.target === target && !config.namedFrontendBinding) {
      assert.deepEqual(candidates.frontend, frontend086, 'FIXED_FRONTEND_CANDIDATE_REQUIRED');
      assert.deepEqual(baseline.frontend, production.candidates.frontend, 'FIXED_FRONTEND_BASELINE_REQUIRED');
      assert.equal(allowlist.frontend.size, 64, 'FIXED_FRONTEND_ROW_COUNT_REQUIRED');
      assert.deepEqual(source, frontend086Source, 'FIXED_FRONTEND_SOURCE_REQUIRED');
    }
  }
  const release = { path: config.binding.path, sha256: config.binding.sha256, document: bytes.toString('utf8') };
  assert(bytes.equals(Buffer.from(release.document)), 'RELEASE_BINDING_UTF8_REQUIRED');
  if (binding.acceptance?.status !== 'accepted') {
    throw failure('PREPARED_NOT_AUTHORIZED', 'RELEASE_ACCEPTANCE_PENDING');
  }
  const doc = ref => {
    assert(ref && /^[A-Za-z0-9_-]+\.json$/.test(ref.file) && sha.test(ref.sha256) &&
      ![releaseFile, frontendReleaseFile].includes(ref.file) &&
      !namedFrontendRelease.test(ref.file), 'RELEASE_DOCUMENT_REFERENCE');
    return path.join(path.dirname(release.path), ref.file);
  };
  const scope = doc(binding.scope);
  const references = binding.acceptance.references;
  assert(Array.isArray(references) && references.length > 0, 'RELEASE_ACCEPTANCE_REQUIRED');
  const receipts = Object.fromEntries(references.map(ref => [doc(ref), ref.sha256]));
  assert(Object.keys(receipts).length === references.length && !Object.hasOwn(receipts, scope), 'DUPLICATE_RELEASE_DOCUMENT');
  return { ...config, release, candidates, baseline, allowlist, sourceReview, scope, scopeSha: binding.scope.sha256, receipts,
    counts: Object.fromEntries(components.map(side => [side, allowlist[side].size])) };
}

function installConfig(config) {
  if (!config.binding) return config;
  // The selector pins bytes at the fixed project document path. It cannot
  // choose a document root, candidate root or recovery directory.
  const filename = location(path.dirname(config.binding.path), path.basename(config.binding.path));
  return releaseConfig(config, pinned(filename, config.binding.sha256, 'RELEASE_BINDING_DRIFT'));
}

function manifestRows(documents, config, item) {
  const manifest = JSON.parse(documents.get(manifestPath(config, item)));
  assert.equal(manifest.schemaVersion, 'fams.native-candidate.v1');
  assert.equal(manifest.jobId, item.jobId);
  assert.equal(manifest.mode, item.mode);
  assert.equal(manifest.financialInputMapping, false);
  assert.deepEqual(manifest.realInputs, []);
  const files = uniqueMap(manifest.files);
  assert.equal(files.size, item.count, 'MANIFEST_COUNT');
  return files;
}

function manifestPin(row) {
  return row ? normalizePin({ bytes: row.bytes, sha256: row.sha256 }) : null;
}

function lifecycleRows(config, recovering = false) {
  if (!config.lifecycle) return [];
  const { scope, sha: expected, sourceRoot } = config.lifecycle;
  const section = JSON.parse(pinned(scope, expected, 'LIFECYCLE_SCOPE_DRIFT'));
  assert.equal(section.schemaVersion, 'fams.native.publication.lifecycle-scope.v1');
  assert.equal(section.notAnExecutionApproval, true);
  assert.equal(section.targetRoot, config.target + '/');
  assert.deepEqual(section.productScope, { path: config.scope, sha256: config.scopeSha, rows: 94 });
  assert.equal(section.sourceRoot, sourceRoot);
  assert.deepEqual(section.rows.map(row => row.path), lifecyclePaths, 'EXACT_ORDERED_LIFECYCLE_SCOPE_REQUIRED');
  assert.deepEqual(Object.keys(section.tools).sort(), [...lifecycleTools].sort(), 'EXACT_LIFECYCLE_TOOLS_REQUIRED');
  for (const name of lifecycleTools) {
    const expectedTool = normalizePin(section.tools[name]);
    if (!recovering) {
      const file = read(location(sourceRoot, name));
      assert(file && samePin(expectedTool, file.pin), 'LIFECYCLE_TOOL_DRIFT:' + name);
    }
  }
  return section.rows.map(row => {
    assert.equal(row.source, recovering ? path.join(sourceRoot, row.path) : location(sourceRoot, row.path), 'LIFECYCLE_ORIGIN');
    assert(row.previous === null || row.previous, 'LIFECYCLE_PREIMAGE_REQUIRED');
    const previous = row.previous === null ? null : normalizePin({ bytes: row.previous.bytes, sha256: row.previous.sha256 });
    const next = normalizePin(row.next);
    assert.notEqual(next, null);
    if (row.path === lifecyclePaths[0]) assert.equal(next.sha256, toolPins[local + '/mainline-publication-safety.mjs']);
    assert(Number.isInteger(row.mode) && row.mode >= 0 && row.mode <= 0o777 &&
      row.mode === (previous === null ? 0o644 : row.previous.mode), 'LIFECYCLE_MODE');
    return { side: 'lifecycle', path: row.path, previous, next, mode: row.mode };
  });
}

function prepared(config) {
  verifyTools();
  const bindings = checksFor(config);
  const documents = new Map(Object.entries(bindings).map(([name, digest]) => {
    if (config.release) location(path.dirname(name), path.basename(name));
    return [name, pinned(name, digest, 'INPUT_DRIFT')];
  }));
  const scope = JSON.parse(documents.get(config.scope));
  assert.equal(scope.schemaVersion, 'fams.native.publication.file-scope.v1');
  assert.equal(scope.notAnExecutionApproval, true);
  assert.equal(scope.targetRoot, config.target + '/');
  assert.deepEqual(scope.counts, config.counts);
  if (config.frontendOnly) {
    assert.deepEqual(scope.components, frontendComponents, 'FRONTEND_SCOPE_COMPONENT_REQUIRED');
    assert(!Object.hasOwn(scope, 'backend') && !Object.hasOwn(scope, 'lifecycle'), 'INACTIVE_SCOPE_ROWS');
  }
  if (config.release) {
    const descriptor = JSON.parse(config.release.document);
    for (const filename of Object.keys(config.receipts)) {
      const acceptance = JSON.parse(documents.get(filename));
      assert.equal(acceptance.schemaVersion, 'fams.native.publication.release-acceptance.v1');
      assert.equal(acceptance.status, 'accepted', 'RELEASE_ACCEPTANCE_REQUIRED');
      assert.equal(acceptance.target, config.target, 'ACCEPTANCE_TARGET');
      assert.equal(acceptance.synthetic, config.target !== target, 'ACCEPTANCE_ENVIRONMENT');
      assert.deepEqual(acceptance.candidates, descriptor.candidates, 'ACCEPTANCE_CANDIDATES');
      assert.deepEqual(acceptance.scope, descriptor.scope, 'ACCEPTANCE_SCOPE');
      if (config.frontendOnly) {
        assert.deepEqual(acceptance.components, frontendComponents, 'ACCEPTANCE_COMPONENTS');
        assert.deepEqual(acceptance.source, descriptor.source, 'ACCEPTANCE_SOURCE');
        if (config.namedFrontendBinding) {
          assert.deepEqual(acceptance.baseline, descriptor.baseline, 'ACCEPTANCE_BASELINE');
        }
      }
    }
  }
  const selected = [];
  for (const side of activeSides(config)) {
    const item = config.candidates[side];
    const base = path.join(config.candidateRoot, item.jobId);
    const files = manifestRows(documents, config, item);
    const baseline = config.baseline && manifestRows(documents, config, config.baseline[side]);
    const observed = uniqueMap(scope[side]);
    assert.equal(observed.size, config.counts[side], 'SCOPE_COUNT:' + side);
    if (config.allowlist) assert.deepEqual([...observed.keys()].sort(), [...config.allowlist[side].keys()].sort(),
      'EXACT_RELEASE_SCOPE:' + side);
    if (side === 'frontend') {
      assert.deepEqual([...observed.keys()].sort(), [...files.keys()].filter(name => allowed(side, name)).sort(),
        'FRONTEND_DIST_SET');
    }
    for (const row of observed.values()) {
      assert(allowed(side, row.path, Boolean(config.release)), 'OUTSIDE_PUBLICATION_SCOPE:' + row.path);
      const origin = location(base, row.path);
      assert.equal(row.source, origin, 'CANDIDATE_ORIGIN');
      const next = normalizePin(row.next);
      assert(files.has(row.path) && samePin(manifestPin(files.get(row.path)), next), 'MANIFEST_ROW_MISMATCH:' + row.path);
      const previous = observedPrevious(row, side);
      if (baseline) {
        const before = manifestPin(baseline.get(row.path));
        if (side === 'backend') {
          assert(!samePin(before, next), 'UNCHANGED_BACKEND_RELEASE_ROW:' + row.path);
          // An addition to the packaged manifest can have a real preimage
          // (for example a calendar installed separately). Scope pins it.
          if (before) assert(samePin(previous, before), 'RELEASE_BASELINE_MISMATCH:' + row.path);
        } else {
          if (row.path !== index) {
            assert(before ? samePin(before, next) : retainedAsset(row.path), 'FRONTEND_ASSET_IDENTITY:' + row.path);
          }
          assert(samePin(previous, before) || (!before && samePin(previous, next)), 'RELEASE_BASELINE_MISMATCH:' + row.path);
        }
      }
      assert(previous || side === 'backend' || retainedAsset(row.path), 'NEW_FRONTEND_FILE_MUST_BE_HASHED_ASSET');
      const candidate = read(origin);
      assert(candidate && samePin(candidate.pin, next), 'CANDIDATE_DRIFT:' + row.path);
      const current = read(location(config.target, row.path));
      if (!samePin(current?.pin ?? null, previous)) throw failure('CAS_CONFLICT', 'FILE_CAS_CONFLICT:' + row.path);
      selected.push({ side, path: row.path, previous, next, mode: current?.mode ?? 0o644 });
    }
  }
  assert(selected.some(row => row.path === index && row.previous), 'INDEX_PREIMAGE_REQUIRED');
  selected.sort((left, right) => Number(left.path === index) - Number(right.path === index) ||
    sides.indexOf(left.side) - sides.indexOf(right.side) || left.path.localeCompare(right.path, 'en'));
  const lifecycle = lifecycleRows(config);
  for (const row of lifecycle) {
    readTarget(config.target, row);
    candidateBytes(config, row);
  }
  const plan = {
    schemaVersion: 'fams.native.publication.plan.v1', status: 'PREPARED_NOT_AUTHORIZED',
    notAnExecutionApproval: true, target: config.target, synthetic: config.target !== target,
    targetRuntime: 'existing WSL Node chain', targetRuntimeVerified: false,
    generatedClientModels: config.target === target && !config.frontendOnly ? 99 : null, databaseSchemaVerified: false,
    ...(config.frontendOnly && { components: frontendComponents, processActions: 'none' }),
    inputs: bindings, tools: { ...toolPins }, profileSha: read(profilePath).pin.sha256,
    ...(config.lifecycle && { lifecycleScopeSha: config.lifecycle.sha }),
    ...(config.release && { releaseBinding: config.release }), rows: [...lifecycle, ...selected],
  };
  return { plan, planSha: hash(json(plan)) };
}

function verifyTools() {
  for (const [filename, expected] of Object.entries(toolPins)) pinned(filename, expected, 'PUBLICATION_TOOL_DRIFT');
}

async function loadPrimitives() {
  verifyTools();
  const [, , executorPath, recoveryPath] = Object.keys(toolPins);
  const [{ commitTracked }, { durableNew, createRecovery }] = await Promise.all(
    [executorPath, recoveryPath].map(filename => import(pathToFileURL(filename).href)));
  return { commitTracked, durableNew, createRecovery };
}

function recoveryRows(plan) {
  return plan.rows.filter(row => !samePin(row.previous, row.next));
}

function recoveryPayload(root, plan, planSha) {
  pinned(location(root, 'plan.json'), planSha, 'RECOVERY_PLAN_DRIFT');
  const records = recoveryRows(plan);
  const manifest = JSON.parse(read(location(root, 'code/recovery.json')).bytes);
  assert.deepEqual(manifest, {
    planSha, tempAbsenceVerified: true,
    rows: records.map(({ path, previous, next, mode }) => ({ path, previous, next, mode })),
  });
  const payload = new Map();
  for (const row of records) {
    const next = read(location(root, 'code/next/' + row.path));
    const previous = row.previous ? read(location(root, 'code/' + row.path)) : null;
    assert(next && samePin(next.pin, row.next) && samePin(previous?.pin ?? null, row.previous),
      'RECOVERY_PAYLOAD_DRIFT:' + row.path);
    payload.set(row.path, { next: next.bytes, previous: previous?.bytes ?? null });
  }
  return payload;
}

function candidateBytes(config, row) {
  const base = row.side === 'lifecycle' ? config.lifecycle.sourceRoot :
    path.join(config.candidateRoot, config.candidates[row.side].jobId);
  const candidate = read(location(base, row.path));
  assert(candidate && samePin(candidate.pin, row.next), 'CANDIDATE_DRIFT:' + row.path);
  return candidate.bytes;
}

function contextFor(config, planSha, run) {
  assert(typeof planSha === 'string' && sha.test(planSha), 'EXACT_PLAN_SHA_REQUIRED');
  assert(typeof run === 'string' && /^[a-z0-9][a-z0-9-]{0,63}$/.test(run) && !reserved.test(run), 'INVALID_RUN_NAME');
  return Object.freeze({
    planSha, target: config.target, synthetic: config.target !== target,
    ...(config.binding && { releaseBindingSha: config.binding.sha256 }),
    recoveryRoot: location(config.recovery, run),
    ...(config.frontendOnly ? { component: 'frontend', processActions: 'none' } :
      { backupDirectory: location(config.recovery, run + '-backup') }),
  });
}

function receipt(value, context) {
  return value?.planSha === context.planSha && value.target === context.target &&
    value.synthetic === context.synthetic && value.releaseBindingSha === context.releaseBindingSha &&
    value.component === context.component && value.processActions === context.processActions &&
    typeof value.receiptId === 'string' && value.receiptId.trim().length > 0;
}

async function approval(hooks, context, operation) {
  const value = await hooks.bindApproval(context, operation);
  if (!receipt(value, context) || value.operation !== operation || value.codeRollback !== true) {
    throw failure('PREPARED_NOT_AUTHORIZED', 'APPLICABLE_APPROVAL_REQUIRED');
  }
  return value.receiptId;
}

async function quiescent(hooks, context, phase) {
  const state = await hooks.checkQuiescence(context, phase);
  if (!receipt(state, context) || state.activeTasks !== 0 || state.quiescent !== true ||
      typeof state.stopRequired !== 'boolean') {
    throw failure('WAIT_QUIESCENCE', 'QUIESCENCE_UNKNOWN_OR_ACTIVE:' + phase);
  }
  return state.stopRequired;
}

async function writer(hooks, context, phase) {
  const state = await hooks.verifyMaintenanceWriter(context, phase);
  if (!receipt(state, context) || state.exclusive !== true || state.identityVerified !== true ||
      state.privateRecoveryVerified !== true || (context.component && state.controllerCooperative !== true)) {
    throw failure('WAIT_QUIESCENCE', 'WRITER_OR_IDENTITY_UNKNOWN:' + phase);
  }
  return state.receiptId;
}

function fence(hooks, context, owner, phase) {
  const state = hooks.assertCommitFence(context, phase);
  if (!receipt(state, context) || state.receiptId !== owner || state.identityVerified !== true ||
      state.exclusive !== true || (context.component ?
        state.controllerCooperative !== true || state.frontendStable !== true :
        state.activeTasks !== 0 || state.quiescent !== true || state.stopped !== true)) {
    throw failure('WAIT_QUIESCENCE', 'COMMIT_FENCE_UNVERIFIED:' + phase);
  }
}

async function stopIfNeeded(hooks, context, phase, stopRequired) {
  if (!stopRequired) return;
  const state = await hooks.stopGracefully(context, phase, 'SIGTERM');
  if (!receipt(state, context) || state.stopped !== true || state.identityVerified !== true || state.forceUsed !== false) {
    throw failure('WAIT_QUIESCENCE', 'GRACEFUL_STOP_UNVERIFIED:' + phase);
  }
}

function privateJournal(root, tools) {
  return (action, fields = {}) => tools.durableNew(location(root, 'events/' + randomUUID() + '.json'),
    json({ at: new Date().toISOString(), action, ...fields }));
}

function syncDirectory(root) {
  const fd = fs.openSync(root, fs.constants.O_RDONLY | fs.constants.O_DIRECTORY | fs.constants.O_NOFOLLOW);
  try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
}

function syncRecoveryDirectories(root) {
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    if (entry.isDirectory()) syncRecoveryDirectories(directory(path.join(root, entry.name)));
  }
  syncDirectory(root);
}

function trackName(row, kind) {
  return 'events/' + hash(row.path) + '.' + kind + '.json';
}

function journalError(log, secondary, action, fields) {
  try { log(action, fields); }
  catch (error) { secondary.push({ action, ...detail(error) }); }
}

function operationResult(status, planSha, extra = {}) {
  return { status, planSha, ...extra };
}

async function restore(config, plan, context, hooks, tools, inMemory, log) {
  const restored = [];
  const retainedAssets = [];
  const pending = [];
  const secondary = [];
  let indexReady = true;
  try {
    const payload = recoveryPayload(context.recoveryRoot, plan, context.planSha);
    const stopRequired = context.component ? false : await quiescent(hooks, context, 'rollback');
    const owner = await writer(hooks, context, 'rollback');
    await stopIfNeeded(hooks, context, 'rollback', stopRequired);
    fence(hooks, context, owner, 'rollback');
    for (const row of recoveryRows(plan).reverse()) {
      if (!indexReady) break;
      try {
        const intent = read(location(context.recoveryRoot, trackName(row, 'intent')));
        if (!intent && !inMemory.has(row.path)) {
          if (context.component || row.path === index || row.side === 'lifecycle') readTarget(config.target, row);
          continue;
        }
        if (intent) assert.deepEqual(JSON.parse(intent.bytes), { planSha: context.planSha, path: row.path });
        const saved = read(location(context.recoveryRoot, trackName(row, 'effect')));
        const effect = inMemory.get(row.path) ?? (saved && JSON.parse(saved.bytes));
        const filename = location(config.target, row.path);
        const current = read(filename);
        if (samePin(current?.pin ?? null, row.previous) && (!current || current.mode === row.mode)) continue;
        assert(effect?.planSha === context.planSha && effect.path === row.path && effect.ownership === 'committed' &&
          effect.sha256 === row.next.sha256 && Number.isInteger(effect.mode) && effect.mode >= 0 && effect.mode <= 0o777,
        'COMMIT_OWNERSHIP_UNCONFIRMED');
        const verify = () => {
          fence(hooks, context, owner, 'rollback');
          const { current: actual } = readTarget(config.target, row, true, effect.mode);
          assert(sameInode(actual.identity, effect.identity) && actual.mode === effect.mode, 'FOREIGN_INODE_OR_MODE_PRESERVED');
        };
        verify();
        if (!row.previous && retainedAsset(row.path)) {
          retainedAssets.push(row.path);
          journalError(log, secondary, 'retained_hashed_asset', { path: row.path });
          continue;
        }
        const before = payload.get(row.path).previous;
        if (row.previous) {
          tools.commitTracked(filename, before, row.next.sha256, row.mode, () => {}, verify);
        } else {
          fs.unlinkSync(filename);
          syncDirectory(path.dirname(filename));
        }
        readTarget(config.target, row);
        restored.push(row.path);
        journalError(log, secondary, 'code_restored', { path: row.path });
      } catch (error) {
        pending.push({ path: row.path, ...detail(error) });
        if (row.path === index || row.side === 'lifecycle' || error.code === 'WAIT_QUIESCENCE') indexReady = false;
      }
    }
    if (context.component && indexReady) {
      for (const row of plan.rows.filter(item => samePin(item.previous, item.next))) {
        try { readTarget(config.target, row); }
        catch (error) { pending.push({ path: row.path, ...detail(error) }); }
      }
      fence(hooks, context, owner, 'rollback-readback');
    }
  } catch (error) { pending.push(detail(error)); }
  journalError(log, secondary, 'code_rollback_result', { restored, retainedAssets, pending });
  return { restored, retainedAssets, pending, secondary };
}

function recoveryPlan(base, context) {
  const plan = JSON.parse(pinned(location(context.recoveryRoot, 'plan.json'), context.planSha, 'RECOVERY_PLAN_DRIFT'));
  assert(plan.schemaVersion === 'fams.native.publication.plan.v1' && plan.notAnExecutionApproval === true &&
    plan.target === base.target && plan.synthetic === context.synthetic, 'RECOVERY_PROFILE_MISMATCH');
  let config = base;
  if (base.binding) {
    assert(plan.releaseBinding?.path === base.binding.path && plan.releaseBinding.sha256 === base.binding.sha256 &&
      typeof plan.releaseBinding.document === 'string', 'RECOVERY_RELEASE_BINDING_MISMATCH');
    config = releaseConfig(base, Buffer.from(plan.releaseBinding.document));
    assert.deepEqual(plan.releaseBinding, config.release);
  } else {
    assert(!Object.hasOwn(plan, 'releaseBinding'), 'RECOVERY_RELEASE_BINDING_MISMATCH');
  }
  if (base.frontendOnly) {
    assert.deepEqual(plan.components, frontendComponents, 'RECOVERY_COMPONENTS');
    assert.equal(plan.processActions, 'none', 'RECOVERY_PROCESS_ACTIONS');
  } else {
    assert(!Object.hasOwn(plan, 'components'), 'RECOVERY_COMPONENTS');
  }
  assert.deepEqual(plan.inputs, checksFor(config));
  assert.deepEqual(plan.tools, toolPins);
  const knownProfile = base.frontendOnly ?
    !base.namedFrontendBinding && plan.profileSha === previousFrontendProfileSha :
    priorFullProfileShas.includes(plan.profileSha) ||
    (!base.lifecycle && priorProductProfileShas.includes(plan.profileSha));
  if (!knownProfile && plan.profileSha !== read(profilePath).pin.sha256) {
    throw failure('CAS_CONFLICT', 'RECOVERY_PROFILE_SHA_MISMATCH');
  }
  uniqueMap(plan.rows);
  for (const side of activeSides(config)) {
    const rows = plan.rows.filter(row => row.side === side && allowed(side, row.path, Boolean(config.release)));
    assert.equal(rows.length, config.counts[side]);
    if (config.allowlist) assert.deepEqual(rows.map(row => row.path).sort(), [...config.allowlist[side].keys()].sort());
  }
  const lifecycle = lifecycleRows(config, true);
  assert.equal(plan.lifecycleScopeSha, config.lifecycle?.sha, 'LIFECYCLE_SCOPE_MISMATCH');
  assert.deepEqual(plan.rows.filter(row => row.side === 'lifecycle'), lifecycle, 'RECOVERY_LIFECYCLE_ROWS');
  assert(plan.rows.length === Object.values(config.counts).reduce((sum, size) => sum + size, lifecycle.length) &&
    plan.rows.at(-1).path === index);
  return plan;
}

function publication(base) {
  const rollbackHooks = base.frontendOnly ? ['bindApproval', 'verifyMaintenanceWriter', 'assertCommitFence'] :
    ['bindApproval', 'checkQuiescence', 'verifyMaintenanceWriter', 'stopGracefully', 'assertCommitFence'];
  const installHooks = base.frontendOnly ? [...rollbackHooks, 'verifyServed'] : requiredHooks;
  return Object.freeze({
    ...(base.binding && { releaseCandidates: () => installConfig(base).candidates }),
    prepare: () => prepared(installConfig(base)),
    recoveryPlan: ({ planSha, run }) => recoveryPlan(base, contextFor(base, planSha, run)),
    async install({ planSha, run, hooks }) {
      if (!installHooks.every(name => typeof hooks?.[name] === 'function')) {
        return operationResult('PREPARED_NOT_AUTHORIZED', planSha, { error: 'MAINTENANCE_HOOKS_REQUIRED' });
      }
      let context;
      let plan;
      let tools;
      let log;
      let config;
      let codeBackup;
      const effects = new Map();
      const secondary = [];
      try {
        config = installConfig(base);
        ({ plan } = prepared(config));
        assert.equal(hash(json(plan)), planSha, 'EXACT_PLAN_SHA_REQUIRED');
        context = contextFor(config, planSha, run);
        assert(!statOptional(context.recoveryRoot), 'RECOVERY_DESTINATION_EXISTS');
        if (!base.frontendOnly) assert(!statOptional(context.backupDirectory), 'BACKUP_DESTINATION_EXISTS');
        tools = await loadPrimitives();
        const approvalReceiptId = await approval(hooks, context, 'install');
        let backup;
        let stopRequired = false;
        if (!base.frontendOnly) {
          await quiescent(hooks, context, 'before-backup');
          backup = await hooks.createConsistentBackup(context);
          assert(receipt(backup, context) && backup.consistent === true && backup.recoverable === true &&
            backup.useCase === 'SqliteBackupService' && backup.exclusiveDestination === true &&
            backup.destination === context.backupDirectory, 'CONSISTENT_BACKUP_REQUIRED');
          stopRequired = await quiescent(hooks, context, 'after-backup');
        }
        const owner = await writer(hooks, context, base.frontendOnly ? 'before-code-backup' : 'before-stop');
        await stopIfNeeded(hooks, context, 'install', stopRequired);
        fence(hooks, context, owner, 'install');

        const changed = recoveryRows(plan);
        for (const row of plan.rows) readTarget(config.target, row);
        const next = new Map(changed.map(row => [row.path, candidateBytes(config, row)]));
        fs.mkdirSync(context.recoveryRoot, { mode: 0o700 });
        fs.mkdirSync(location(context.recoveryRoot, 'events'), { mode: 0o700 });
        log = privateJournal(context.recoveryRoot, tools);
        tools.durableNew(location(context.recoveryRoot, 'plan.json'), json(plan));
        tools.createRecovery(config.target, location(context.recoveryRoot, 'code'), changed, planSha, next);
        const payload = recoveryPayload(context.recoveryRoot, plan, planSha);
        syncRecoveryDirectories(context.recoveryRoot);
        syncDirectory(config.recovery);
        if (base.frontendOnly) codeBackup = { kind: 'frontend_code_only', databaseNotTouched: true,
          recoverable: true, planSha, directory: location(context.recoveryRoot, 'code') };
        log('recovery_verified', {
          planSha, approvalReceiptId, ...(codeBackup ? { codeBackup } : { backupReceiptId: backup.receiptId }), writerReceiptId: owner,
          gracefulStopPerformed: stopRequired,
        });
        const verifyInputs = () => {
          for (const [filename, expected] of Object.entries(plan.inputs)) pinned(filename, expected, 'INPUT_DRIFT');
        };
        const applied = new Map();
        const verifyCode = peer => {
          const appliedEffect = applied.get(peer.path);
          const { current } = readTarget(config.target, peer, Boolean(appliedEffect), appliedEffect?.mode ?? null);
          if (appliedEffect && !sameInode(current.identity, appliedEffect.identity)) {
            throw failure('CAS_CONFLICT', 'COMMITTED_INODE_CHANGED:' + peer.path);
          }
        };
        for (const row of changed) {
          let readyToCommit = false;
          const verify = () => {
            verifyInputs();
            candidateBytes(config, row);
            if (row.path === index) {
              for (const peer of plan.rows) verifyCode(peer);
            }
            fence(hooks, context, owner, 'install');
            readTarget(config.target, row);
            readyToCommit = true;
          };
          tools.durableNew(location(context.recoveryRoot, trackName(row, 'intent')), json({ planSha, path: row.path }));
          const { filename } = readTarget(config.target, row);
          let commitError;
          try {
            tools.commitTracked(filename, payload.get(row.path).next, row.previous?.sha256 ?? null, row.mode,
              ({ ownership, sha256, identity, mode }) => effects.set(row.path, {
                planSha, path: row.path, ownership: readyToCommit ? ownership : 'unwritten', sha256, identity, mode,
              }), verify);
          } catch (error) { commitError = error; }
          const effect = effects.get(row.path);
          try {
            if (effect) tools.durableNew(location(context.recoveryRoot, trackName(row, 'effect')), json(effect));
          } catch (error) {
            if (!commitError) throw error;
            secondary.push({ action: 'commit_effect', ...detail(error) });
          }
          if (commitError) throw commitError;
          assert(effect?.ownership === 'committed' && (!row.previous || effect.mode === row.mode), 'COMMIT_READBACK_UNCONFIRMED');
          readTarget(config.target, row, true, effect.mode);
          applied.set(row.path, effect);
          log('code_committed', { path: row.path });
        }
        verifyInputs();
        for (const row of plan.rows) candidateBytes(config, row);
        for (const row of plan.rows) verifyCode(row);
        log('code_installed_self_check_pending', { planSha });
        let startup;
        if (!base.frontendOnly) {
          startup = await hooks.startControlled(context);
          assert(receipt(startup, context) && startup.started === true && startup.identityVerified === true,
            'CONTROLLED_START_UNVERIFIED');
        }
        const served = await hooks.verifyServed(context, startup);
        if (base.frontendOnly) {
          fence(hooks, context, owner, 'after-served');
          assert(receipt(served, context) && served.identityVerified === true &&
            served.indexSha === plan.rows.at(-1).next.sha256 && served.assetsVerified === true, 'FRONTEND_STATIC_CHECK_FAILED');
          for (const row of plan.rows) verifyCode(row);
        }
        if (!receipt(served, context) || served.status === 'pending') {
          log('served_self_check_pending', { planSha });
          return operationResult('CODE_INSTALLED_SELF_CHECK_PENDING', planSha,
            { synthetic: context.synthetic, ...(codeBackup && { codeBackup }) });
        }
        assert(served.status === 'verified' && served.identityVerified === true &&
          served.indexSha === plan.rows.at(-1).next.sha256 && served.api === true && served.interactions === true,
        'SERVED_SELF_CHECK_FAILED');
        if (base.frontendOnly) assert(served.history === true && served.results === true && served.cancel === true,
          'FRONTEND_INTERACTION_CHECK_INCOMPLETE');
        for (const row of plan.rows) verifyCode(row);
        log('served_self_check_observed', { receiptId: served.receiptId });
        return operationResult('CODE_INSTALLED_SELF_CHECK_VERIFIED', planSha,
          { synthetic: context.synthetic, ...(codeBackup && { codeBackup }) });
      } catch (error) {
        let rollback;
        if (log) {
          journalError(log, secondary, 'installation_failed', detail(error));
          if ([...effects.values()].some(effect => effect.ownership !== 'unwritten')) {
            rollback = await restore(config, plan, context, hooks, tools, effects, log);
          }
        }
        const status = rollback?.pending.length ? 'ROLLBACK_PENDING' :
          ['PREPARED_NOT_AUTHORIZED', 'WAIT_QUIESCENCE', 'CAS_CONFLICT'].includes(error.code) &&
          !secondary.length && !rollback?.secondary.length ?
            error.code : 'FAILED';
        return operationResult(status, planSha, { primary: detail(error), secondary, rollback, ...(codeBackup && { codeBackup }) });
      }
    },
    async rollback({ planSha, run, hooks }) {
      if (!rollbackHooks.every(name => typeof hooks?.[name] === 'function')) {
        return operationResult('ROLLBACK_PENDING', planSha, { error: 'MAINTENANCE_HOOKS_REQUIRED' });
      }
      try {
        const context = contextFor(base, planSha, run);
        const plan = recoveryPlan(base, context);
        const tools = await loadPrimitives();
        const approvalReceiptId = await approval(hooks, context, 'rollback');
        const log = privateJournal(context.recoveryRoot, tools);
        log('code_rollback_requested', { planSha, approvalReceiptId });
        const result = await restore(base, plan, context, hooks, tools, new Map(), log);
        return operationResult(result.pending.length ? 'ROLLBACK_PENDING' :
          result.secondary.length ? 'FAILED' : 'CODE_ROLLBACK_COMPLETE', planSha, result);
      } catch (error) {
        return operationResult('ROLLBACK_PENDING', planSha, { primary: detail(error) });
      }
    },
  });
}

function frontendBinding(directory, releaseBindingSha, file = frontendReleaseFile) {
  assert(typeof releaseBindingSha === 'string' && sha.test(releaseBindingSha), 'EXACT_FRONTEND_BINDING_SHA_REQUIRED');
  if (typeof file !== 'string' || file.length > 100 ||
      (file !== frontendReleaseFile && !namedFrontendRelease.test(file))) {
    throw failure('PREPARED_NOT_AUTHORIZED', 'EXACT_FRONTEND_BINDING_FILENAME_REQUIRED');
  }
  return { frontendOnly: true, namedFrontendBinding: file !== frontendReleaseFile,
    binding: { path: path.join(directory, file), sha256: releaseBindingSha } };
}

export function frontendPublication(releaseBindingSha, releaseBindingFile) {
  return publication({ ...production, ...frontendBinding(path.join(target, audit), releaseBindingSha, releaseBindingFile) });
}

export function nativePublication(lifecycleScopeSha, releaseBindingSha) {
  if (releaseBindingSha !== undefined) {
    assert(lifecycleScopeSha === undefined && typeof releaseBindingSha === 'string' && sha.test(releaseBindingSha),
      'EXACT_PRODUCT_RELEASE_BINDING_SHA_REQUIRED');
    return publication({ ...production, binding: {
      path: path.join(target, audit, releaseFile), sha256: releaseBindingSha,
    } });
  }
  if (lifecycleScopeSha === undefined) return publication(production);
  assert(typeof lifecycleScopeSha === 'string' && sha.test(lifecycleScopeSha), 'EXACT_LIFECYCLE_SCOPE_SHA_REQUIRED');
  return publication({ ...production, lifecycle: {
    scope: path.join(target, audit, lifecycleFile), sha: lifecycleScopeSha, sourceRoot: path.dirname(local),
  } });
}

export function syntheticPublication(root, pins) {
  assert.equal(path.dirname(root), controlsRoot, 'CONTROLS_ROOT_REQUIRED');
  assert(/^control-[A-Za-z0-9]+$/.test(path.basename(root)), 'EXCLUSIVE_CONTROL_DIRECTORY_REQUIRED');
  directory(root);
  assert(pins.release === undefined || (sha.test(pins.release) && !pins.lifecycle), 'EXACT_PRODUCT_RELEASE_BINDING_SHA_REQUIRED');
  assert(pins.frontendRelease === undefined || (sha.test(pins.frontendRelease) && !pins.release && !pins.lifecycle),
    'EXACT_FRONTEND_BINDING_SHA_REQUIRED');
  assert(pins.frontendReleaseFile === undefined || pins.frontendRelease !== undefined, 'EXACT_FRONTEND_BINDING_SHA_REQUIRED');
  return publication({
    target: path.join(root, 'target'), scope: path.join(root, scopeFile), scopeSha: pins.scope,
    ...(pins.lifecycle && { lifecycle: {
      scope: path.join(root, lifecycleFile), sha: pins.lifecycle, sourceRoot: path.join(root, 'lifecycle-source'),
    } }),
    receipts: {}, recovery: path.join(root, 'recovery'), candidateRoot: path.join(root, 'candidates'),
    candidates: Object.fromEntries(sides.map(side => [side, {
      ...production.candidates[side], count: counts[side], sha: pins[side],
    }])),
    counts,
    ...(pins.release && { binding: { path: path.join(root, releaseFile), sha256: pins.release } }),
    ...(pins.frontendRelease && frontendBinding(root, pins.frontendRelease, pins.frontendReleaseFile)),
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  try {
    assert(process.argv.length === 2 || (process.argv.length === 3 && process.argv[2] === '--metadata'),
      'READ_ONLY_CLI: use no arguments or --metadata');
    const { plan, planSha } = nativePublication().prepare();
    console.log(JSON.stringify(process.argv[2] === '--metadata' ? {
      status: plan.status, notAnExecutionApproval: true, planSha, counts,
      changed: recoveryRows(plan).length, targetRuntimeVerified: plan.targetRuntimeVerified,
    } : { planSha, plan }, null, 2));
  } catch (error) {
    console.error(JSON.stringify(operationResult(error.code === 'CAS_CONFLICT' ? error.code : 'FAILED', null,
      { primary: detail(error) })));
    process.exitCode = 1;
  }
}
