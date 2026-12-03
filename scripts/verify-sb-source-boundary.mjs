import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import assert from 'node:assert/strict';
import { snapshotDirectories, validateSourceSnapshot } from './validate-sb-source-snapshot.mjs';

if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1') throw Error('ISOLATION_REQUIRED');
const root = '/work/source-boundary';
fs.mkdirSync(root, { mode: 0o700 });
const bytes = Buffer.from('synthetic snapshot boundary control\n');
const rows = [{ path: 'backend/src/control.ts', bytes: bytes.length, sha256: crypto.createHash('sha256').update(bytes).digest('hex') }];
for (const dir of snapshotDirectories(rows)) fs.mkdirSync(path.join(root, dir), { recursive: true });
const file = path.join(root, rows[0].path), sums = Buffer.from(`${rows[0].sha256}  ${rows[0].path}\n`);
fs.writeFileSync(file, bytes, { mode: 0o400 });
fs.writeFileSync(path.join(root, 'SHA256SUMS'), sums, { mode: 0o400 });
const checks = [];
const check = (id, work) => { work(); checks.push({ id, status: 'passed' }); console.log(`PASS ${id}`); };
const rejects = () => assert.throws(() => validateSourceSnapshot(root, rows), /SOURCE_SNAPSHOT_REJECTED/);
check('CACHE-01 exact readonly snapshot may be safely reused', () => {
  assert.equal(validateSourceSnapshot(root, rows).exactFileSet, true);
  assert.equal(validateSourceSnapshot(root, rows).files, 2);
});
check('CACHE-02 same-byte symlink cannot replace a snapshot member', () => {
  const outside = '/work/synthetic-outside.ts'; fs.writeFileSync(outside, bytes);
  fs.unlinkSync(file); fs.symlinkSync(outside, file); rejects(); fs.unlinkSync(file);
  fs.writeFileSync(file, bytes, { mode: 0o400 });
});
check('CACHE-03 additional file is rejected even with an unchanged manifest', () => {
  const extra = path.join(root, 'unlisted.json'); fs.writeFileSync(extra, '{}', { mode: 0o400 }); rejects(); fs.unlinkSync(extra);
});
check('CACHE-04 writable member is rejected', () => {
  fs.chmodSync(file, 0o600); rejects(); fs.chmodSync(file, 0o400);
});
check('CACHE-05 changed bytes are rejected', () => {
  fs.chmodSync(file, 0o600); fs.writeFileSync(file, Buffer.from('X'.repeat(bytes.length))); fs.chmodSync(file, 0o400); rejects();
  fs.chmodSync(file, 0o600); fs.writeFileSync(file, bytes); fs.chmodSync(file, 0o400);
});
check('CACHE-06 additional empty directory is rejected and original still reusable', () => {
  const extra = path.join(root, 'unexpected'); fs.mkdirSync(extra); rejects(); fs.rmdirSync(extra);
  assert.equal(validateSourceSnapshot(root, rows).files, 2);
});
fs.writeFileSync('/work/results/source-boundary.json', JSON.stringify({ checks, overallStatus: 'passed', inputKind: 'synthetic_file_boundary_controls' }, null, 2));
