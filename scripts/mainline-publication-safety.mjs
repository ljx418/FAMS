import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';

export const sha256 = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const sourceFiles = new Set([
  'App.tsx', 'index.css', 'components/layout/AppLayout.tsx', 'components/layout/GlobalWorkflowMap.tsx',
  'components/system/SystemReadinessModal.tsx', 'components/common/GlobalRequestProgress.tsx',
  'pages/ResearchHistoryWorkspace.tsx', 'pages/ResearchHistoryWorkspace.css', 'pages/Backtest.tsx',
  'pages/StrategyWorkspace.tsx', 'pages/StrategyPromotion.tsx', 'pages/StrategyLanding.tsx',
  'pages/ActualPerformance.tsx', 'pages/UserGuide.tsx', 'pages/StrategyLanding.css',
  'pages/ActualPerformance.css', 'pages/UserGuide.css', 'pages/Assets.tsx', 'pages/Positions.tsx',
  'pages/Dashboard.tsx', 'pages/RelativeRotation.tsx', 'pages/InvestmentPolicy.tsx',
  'pages/DailyReviews.tsx',
  'services/researchHistoryService.ts', 'services/actualPerformanceService.ts', 'services/readOnlySession.ts',
  'services/mainlinePageCache.ts', 'services/mainlineOperationObserver.ts', 'services/relativeRotationService.ts',
  'content/userGuideContent.ts',
]);

export function permittedSource(relative) {
  return relative.startsWith('frontend/src/') && (sourceFiles.has(relative.slice(13))
    || /^frontend\/src\/navigation\/[A-Za-z][A-Za-z0-9.-]*\.tsx?$/.test(relative));
}

export function permittedPublication(relative, kind, inputPaths = []) {
  if (typeof relative !== 'string' || path.isAbsolute(relative) || relative.includes('\\')
    || relative.split('/').some(part => !part || part === '.' || part === '..')) return false;
  if (kind === 'product_source') return permittedSource(relative);
  if (kind === 'entry_html') return relative === 'frontend/dist/index.html';
  if (kind === 'new_asset') return /^frontend\/dist\/assets\/[A-Za-z0-9_.-]+\.(?:js|css|woff2?|ttf|png|jpe?g|webp|svg|ico)$/.test(relative);
  if (kind === 'public_guide') return ['frontend/dist/fams-user-guide.html', 'frontend/public/fams-user-guide.html'].includes(relative);
  if (kind === 'readonly_runtime') return relative === 'frontend/platform-readonly/runtime.mjs';
  if (kind === 'frontend_host') return ['frontend/vite.config.ts', 'frontend/mainline-readonly-plugin.mjs'].includes(relative);
  if (kind === 'sealed_display_input' || kind === 'display_input_manifest') {
    return inputPaths.some(input => relative === `frontend/platform-readonly/repository/${input}`);
  }
  return false;
}

export function safeTarget(root, relative) {
  assert(!path.isAbsolute(relative) && !relative.includes('\\'));
  assert(relative.split('/').every(part => part && part !== '.' && part !== '..'));
  assert.equal(fs.realpathSync(root), root);
  const target = path.join(root, relative);
  let parent = path.dirname(target);
  while (!fs.existsSync(parent)) parent = path.dirname(parent);
  assert.equal(fs.realpathSync(parent), parent, 'target parent is a symlink');
  return target;
}

export function readRegular(file) {
  assert.equal(fs.realpathSync(file), file, 'symlink refused');
  const fd = fs.openSync(file, fs.constants.O_RDONLY | fs.constants.O_NOFOLLOW);
  try {
    const stat = fs.fstatSync(fd);
    assert(stat.isFile() && stat.size <= 32 * 1024 * 1024, 'regular bounded file required');
    return fs.readFileSync(fd);
  } finally { fs.closeSync(fd); }
}

export function currentFileIdentity(file) {
  try { return sha256(readRegular(file)); }
  catch (error) { if (error.code === 'ENOENT') return null; throw error; }
}

export function assertFileCas(file, expectedSha) {
  assert.equal(currentFileIdentity(file), expectedSha, `FILE_CAS_CONFLICT:${file}`);
}

// The stage has one cooperating writer. Recheck immediately before commit; this is
// not a promise against an arbitrary same-host writer bypassing the publication lease.
export function installFileCas(file, bytes, expectedSha, label = 'install') {
  const fixed = Buffer.from(bytes);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.fams-${label}-${crypto.randomUUID()}.tmp`;
  let made = false;
  try {
    const fd = fs.openSync(temporary, 'wx', 0o600);
    made = true;
    try { fs.writeFileSync(fd, fixed); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    assert.equal(sha256(readRegular(temporary)), sha256(fixed));
    assertFileCas(file, expectedSha);
    if (expectedSha === null) {
      fs.linkSync(temporary, file); // Creation must never replace a newly appeared file.
      fs.unlinkSync(temporary); made = false;
    } else {
      fs.renameSync(temporary, file); made = false;
    }
  } finally { if (made) fs.unlinkSync(temporary); }
}

export function restoreInstalledFile(file, installedSha, previousBytes) {
  if (currentFileIdentity(file) !== installedSha) return { restored: false, reason: 'FOREIGN_CHANGE_PRESERVED' };
  if (previousBytes === null) { assertFileCas(file, installedSha); fs.unlinkSync(file); }
  else installFileCas(file, previousBytes, installedSha, 'rollback');
  return { restored: true, reason: null };
}

export function freezePublicationFiles(root, rows, inputPaths = []) {
  const names = new Set();
  return rows.map(row => {
    assert(permittedPublication(row.relative, row.kind, inputPaths), `PUBLICATION_SCOPE_REFUSED:${row.relative}`);
    assert(!names.has(row.relative.toLowerCase()), 'duplicate target'); names.add(row.relative.toLowerCase());
    const target = safeTarget(root, row.relative), bytes = Buffer.from(readRegular(row.source));
    assert.equal(sha256(bytes), row.sha256, 'candidate identity changed before freeze');
    const expected = row.previous?.sha256 ?? null;
    assertFileCas(target, expected);
    const previousBytes = expected === null ? null : Buffer.from(readRegular(target));
    if (previousBytes) assert.equal(sha256(previousBytes), expected);
    return { row: structuredClone(row), bytes, previousBytes };
  });
}

export function commitPublicationFiles(root, frozen, installed, beforeEach = () => {}) {
  for (const entry of frozen) {
    beforeEach(entry.row);
    assert.equal(sha256(entry.bytes), entry.row.sha256, 'frozen byte buffer changed');
    const target = safeTarget(root, entry.row.relative);
    installFileCas(target, entry.bytes, entry.row.previous?.sha256 ?? null);
    installed.push(entry); // Rollback owns only successful installs, not the whole plan.
  }
}

export function rollbackPublicationFiles(root, installed) {
  const outcomes = [];
  for (const entry of [...installed].reverse()) {
    try {
      if (entry.previousBytes) assert.equal(sha256(entry.previousBytes), entry.row.previous.sha256);
      outcomes.push({ relative: entry.row.relative,
        ...restoreInstalledFile(safeTarget(root, entry.row.relative), entry.row.sha256, entry.previousBytes) });
    } catch (error) {
      outcomes.push({ relative: entry.row.relative, restored: false, reason: 'RESTORE_FAILED', error: error.message });
    }
  }
  return outcomes;
}

export function processIdentity(pid) {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, 'utf8');
    const fields = stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/\s+/);
    if (fields[0] === 'Z') return null;
    return {
      pid, uid: Number(fs.readFileSync(`/proc/${pid}/status`, 'utf8').match(/^Uid:\s+(\d+)/m)[1]),
      startTime: fields[19], pgid: Number(fields[2]), ppid: Number(fields[1]),
      cwd: fs.readlinkSync(`/proc/${pid}/cwd`), exe: fs.readlinkSync(`/proc/${pid}/exe`),
      command: fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').split('\0').filter(Boolean),
    };
  } catch (error) { if (['ENOENT', 'ESRCH'].includes(error.code)) return null; throw error; }
}

export function assertProcessIdentity(expected) {
  const current = processIdentity(expected.pid);
  assert(current, 'owned process disappeared');
  for (const key of ['pid', 'uid', 'startTime', 'pgid', 'cwd', 'exe']) assert.deepEqual(current[key], expected[key], `PROCESS_IDENTITY_CONFLICT:${key}`);
  assert.deepEqual(current.command, expected.command, 'PROCESS_IDENTITY_CONFLICT:argv');
  return current;
}

export function groupMembers(pgid) {
  const members = [];
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue;
    let stat;
    try { stat = fs.readFileSync(`/proc/${name}/stat`, 'utf8'); }
    catch (error) { if (['ENOENT', 'ESRCH'].includes(error.code)) continue; throw error; }
    const fields = stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/\s+/);
    if (Number(fields[2]) !== pgid || fields[0] === 'Z') continue;
    const current = processIdentity(Number(name));
    if (current) members.push(current);
  }
  return members.sort((a, b) => a.pid - b.pid);
}

export function listenerEvidence(pid, port) {
  const owned = new Set();
  for (const name of fs.readdirSync(`/proc/${pid}/fd`)) {
    try {
      const match = fs.readlinkSync(`/proc/${pid}/fd/${name}`).match(/^socket:\[(\d+)\]$/);
      if (match) owned.add(match[1]);
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  const listeners = [];
  for (const table of ['/proc/net/tcp', '/proc/net/tcp6']) {
    for (const row of fs.readFileSync(table, 'utf8').trim().split('\n').slice(1)) {
      const columns = row.trim().split(/\s+/);
      if (columns[3] === '0A' && parseInt(columns[1].split(':')[1], 16) === port) {
        listeners.push({ table: path.basename(table), address: columns[1], inode: columns[9], heldByExpectedPid: owned.has(columns[9]) });
      }
    }
  }
  assert(listeners.length > 0 && listeners.every(row => row.heldByExpectedPid), 'LISTENER_HOLDER_CONFLICT');
  return listeners;
}

const delay = ms => new Promise(resolve => setTimeout(resolve, ms));

export async function stopOwnedGroup(expected, expectedMembers, timeoutMs = 10000) {
  assert.equal(expected.pgid, expected.pid, 'process must own its group');
  const verifyRemaining = () => {
    const members = groupMembers(expected.pgid);
    for (const member of members) {
      const pinned = expectedMembers.find(row => row.pid === member.pid);
      assert(pinned, 'UNKNOWN_GROUP_MEMBER');
      assertProcessIdentity(pinned);
    }
    return members;
  };
  const first = verifyRemaining();
  if (!first.length) return;
  assertProcessIdentity(expected);
  process.kill(-expected.pgid, 'SIGTERM');
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (!verifyRemaining().length) return;
    await delay(50);
  }
  throw new Error('FRONTEND_STOP_NOT_CONFIRMED');
}

// Keep the child handle and identity before invoking the fallible PID-file writer.
// A failed registration must not leave a detached untracked frontend behind.
export async function launchOwnedProcess({ executable, args, cwd, env, stdout, writePid }) {
  const child = spawn(executable, args, { cwd, env, detached: true, stdio: ['ignore', stdout, stdout] });
  let identity;
  try {
    await new Promise((resolve, reject) => { child.once('spawn', resolve); child.once('error', reject); });
    identity = processIdentity(child.pid);
    assert(identity && identity.pgid === child.pid && identity.uid === process.getuid());
    assert.equal(identity.cwd, cwd);
    assert.equal(identity.exe, fs.realpathSync(executable));
    assert.deepEqual(identity.command.slice(1), args);
    await writePid(identity);
    child.unref();
    return identity;
  } catch (error) {
    if (identity && processIdentity(identity.pid)) {
      await stopOwnedGroup(identity, groupMembers(identity.pgid));
    } else if (child.pid && processIdentity(child.pid)) {
      // If exec identity has not settled, kill only our still-owned direct child.
      child.kill('SIGTERM');
      await new Promise(resolve => child.once('exit', resolve));
    }
    throw error;
  }
}
