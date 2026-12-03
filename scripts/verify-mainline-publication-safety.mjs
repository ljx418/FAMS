import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {
  sha256, permittedPublication, safeTarget, assertFileCas, installFileCas,
  restoreInstalledFile, processIdentity, assertProcessIdentity,
  freezePublicationFiles, commitPublicationFiles, rollbackPublicationFiles,
  launchOwnedProcess, stopOwnedGroup, groupMembers,
} from './mainline-publication-safety.mjs';
import { legacyTypeBaseline, classifyTypecheck } from './mainline-type-baseline.mjs';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'mainline-integration-v1');
const root = '/work/publication-controls';
fs.mkdirSync(root, { recursive: true });
const checks = [];
function check(id, run) { run(); checks.push({ id, status: 'passed', domain: 'synthetic_filesystem_control' }); }
check('PUB-PATH', () => {
  assert(permittedPublication('frontend/src/pages/ActualPerformance.tsx', 'product_source'));
  assert(permittedPublication('frontend/src/pages/DailyReviews.tsx', 'product_source'));
  for (const file of ['backend/src/routes/platformPerformance.ts', 'frontend/src/pages/QQQ.tsx', 'frontend/src/../backend/index.ts']) {
    assert.equal(permittedPublication(file, 'product_source'), false);
  }
  assert.equal(permittedPublication('frontend/platform-readonly/repository/docs/secret.json', 'sealed_display_input', ['docs/g1-input/approved.json']), false);
});
check('PUB-CAS-EXISTING', () => {
  const file = safeTarget(root, 'existing.txt');
  fs.writeFileSync(file, 'old');
  assertFileCas(file, sha256('old'));
  fs.writeFileSync(file, 'concurrent edit');
  assert.throws(() => installFileCas(file, Buffer.from('candidate'), sha256('old')), /FILE_CAS_CONFLICT/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'concurrent edit');
});
check('PUB-CAS-NEW', () => {
  const file = safeTarget(root, 'new.txt');
  installFileCas(file, Buffer.from('candidate'), null);
  assert.throws(() => installFileCas(file, Buffer.from('replacement'), null), /FILE_CAS_CONFLICT/);
  assert.equal(fs.readFileSync(file, 'utf8'), 'candidate');
});
check('PUB-ROLLBACK-FOREIGN', () => {
  const file = safeTarget(root, 'foreign.txt');
  fs.writeFileSync(file, 'candidate');
  fs.writeFileSync(file, 'foreign edit');
  assert.equal(restoreInstalledFile(file, sha256('candidate'), Buffer.from('old')).restored, false);
  assert.equal(fs.readFileSync(file, 'utf8'), 'foreign edit');
});
check('PUB-ROLLBACK-OWN', () => {
  const file = safeTarget(root, 'owned.txt');
  fs.writeFileSync(file, 'old');
  installFileCas(file, Buffer.from('candidate'), sha256('old'));
  assert.equal(restoreInstalledFile(file, sha256('candidate'), Buffer.from('old')).restored, true);
  assert.equal(fs.readFileSync(file, 'utf8'), 'old');
  installFileCas(file, Buffer.from('new'), sha256('old'));
  assert.equal(restoreInstalledFile(file, sha256('new'), null).restored, true);
  assert.equal(fs.existsSync(file), false);
});
check('PUB-LINK', () => {
  fs.symlinkSync('/tmp', path.join(root, 'linked'));
  assert.throws(() => safeTarget(root, 'linked/not-written'), /symlink/);
});
check('PUB-PROCESS-IDENTITY', () => {
  const own = processIdentity(process.pid);
  assert(own && own.uid === process.getuid());
  assertProcessIdentity(own);
  assert.throws(() => assertProcessIdentity({ ...own, startTime: 'wrong' }), /PROCESS_IDENTITY_CONFLICT/);
  assert.throws(() => assertProcessIdentity({ ...own, command: ['wrong'] }), /PROCESS_IDENTITY_CONFLICT/);
});
check('TYPE-BASELINE-EXACT-ONLY', () => {
  const baseline = legacyTypeBaseline('frontend');
  const fixture = { code: 2, signal: null, stdout: baseline.messages.join('\n') + '\n', stderr: '',
    sourceFiles: Object.entries(baseline.files).map(([file, sha]) => ({ path: file, sha256: sha })),
    toolchainManifestSha256: baseline.toolchainManifestSha256 };
  const allowed = classifyTypecheck('frontend', fixture);
  assert.equal(allowed.affectedTypesPassed, true);
  assert.equal(allowed.fullProjectStatus, 'legacy_baseline_blocked');
  assert.equal(allowed.rawExitCode, 2);
  assert.equal(classifyTypecheck('frontend', { ...fixture, stdout: fixture.stdout + 'same old file: a new failure\n' }).affectedTypesPassed, false);
  assert.equal(classifyTypecheck('frontend', { ...fixture, sourceFiles: fixture.sourceFiles.map(row => ({ ...row, sha256: 'changed' })) }).affectedTypesPassed, false);
  assert.equal(classifyTypecheck('frontend', { ...fixture, code: 1 }).affectedTypesPassed, false);
  assert.equal(classifyTypecheck('frontend', { ...fixture, stderr: 'compiler crash' }).affectedTypesPassed, false);
});
check('PUB-TRANSACTION-FROZEN-BYTES', () => {
  const candidate = path.join(root, 'candidate.mjs'); fs.writeFileSync(candidate, 'accepted bytes');
  const rows = [{ relative: 'frontend/src/App.tsx', source: candidate, sha256: sha256('accepted bytes'), previous: null, kind: 'product_source' }];
  const frozen = freezePublicationFiles(root, rows), installed = [];
  fs.writeFileSync(candidate, 'changed after freeze');
  commitPublicationFiles(root, frozen, installed);
  assert.equal(fs.readFileSync(path.join(root, rows[0].relative), 'utf8'), 'accepted bytes');
  assert(rollbackPublicationFiles(root, installed).every(row => row.restored));
  assert.equal(fs.existsSync(path.join(root, rows[0].relative)), false);
});
check('PUB-TRANSACTION-PARTIAL-CAS', () => {
  const candidate = path.join(root, 'transaction.mjs'); fs.writeFileSync(candidate, 'candidate');
  const rows = ['frontend/src/App.tsx', 'frontend/src/pages/Backtest.tsx'].map(relative => {
    const file = safeTarget(root, relative); fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, 'old');
    return { relative, source: candidate, sha256: sha256('candidate'), previous: { sha256: sha256('old') }, kind: 'product_source' };
  });
  const frozen = freezePublicationFiles(root, rows), installed = [];
  assert.throws(() => commitPublicationFiles(root, frozen, installed, row => {
    if (row.relative === rows[1].relative) fs.writeFileSync(safeTarget(root, row.relative), 'concurrent edit');
  }), /FILE_CAS_CONFLICT/);
  assert.equal(installed.length, 1);
  assert(rollbackPublicationFiles(root, installed).every(row => row.restored));
  assert.equal(fs.readFileSync(safeTarget(root, rows[0].relative), 'utf8'), 'old');
  assert.equal(fs.readFileSync(safeTarget(root, rows[1].relative), 'utf8'), 'concurrent edit');
});
let spawned;
await assert.rejects(() => launchOwnedProcess({ executable: process.execPath,
  args: ['-e', 'setInterval(() => {}, 1000)'], cwd: root, env: { PATH: '/usr/bin:/bin' }, stdout: 'ignore',
  writePid: identity => { spawned = identity; throw new Error('SYNTHETIC_PID_WRITE_FAILED'); },
}), /SYNTHETIC_PID_WRITE_FAILED/);
assert(spawned);
assert.equal(processIdentity(spawned.pid), null);
assert.deepEqual(groupMembers(spawned.pgid), []);
checks.push({ id: 'PUB-PID-WRITE-FAILURE-CLEANUP', status: 'passed', domain: 'synthetic_process_control' });
const owned = await launchOwnedProcess({ executable: process.execPath,
  args: ['-e', 'setInterval(() => {}, 1000)'], cwd: root, env: { PATH: '/usr/bin:/bin' }, stdout: 'ignore',
  writePid: identity => { spawned = identity; },
});
try {
  await assert.rejects(() => stopOwnedGroup({ ...owned, startTime: 'wrong' }, [owned]), /PROCESS_IDENTITY_CONFLICT/);
  assertProcessIdentity(owned);
} finally { await stopOwnedGroup(owned, [owned]); }
assert.deepEqual(groupMembers(owned.pgid), []);
checks.push({ id: 'PUB-OWNED-GROUP-STOP', status: 'passed', domain: 'synthetic_process_control' });
const report = { status: 'passed', checks, productionMutationPerformed: false, businessDatabaseAccess: false,
  limitations: ['synthetic files and disposable isolated child processes only; no normal deployment or actual served acceptance'] };
fs.mkdirSync('/work/results', { recursive: true });
fs.writeFileSync('/work/results/publication-safety-controls.json', JSON.stringify(report, null, 2) + '\n');
console.log(`publication safety controls ${checks.length}/${checks.length}; not a deployment acceptance`);
