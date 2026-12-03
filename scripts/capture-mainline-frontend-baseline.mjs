import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const target = '/mnt/c/workspace/financial-asset-manager';
const out = '/home/administrator/orca/workspaces/financial-asset-manager/fams-platform-g1/docs/audits/platform-mainline-integration-2026-11-23/NORMAL_FRONTEND_BASELINE.json';
if (fs.existsSync(out)) throw Error('BASELINE_ALREADY_CAPTURED');
const expected = [
  [139640, `${target}/frontend`, 'vite/bin/vite.js preview --host 127.0.0.1 --port 3000 --strictPort'],
  [139218, `${target}/backend`, 'dist/index.js'],
  [139101, target, 'scripts/fams-service-controller.mjs'],
];
const processes = expected.map(([pid, cwd, command]) => {
  const actualCwd = fs.readlinkSync(`/proc/${pid}/cwd`), actualCommand = fs.readFileSync(`/proc/${pid}/cmdline`, 'utf8').replaceAll('\0', ' ').trim();
  if (actualCwd !== cwd || !actualCommand.includes(command)) throw Error('TARGET_PROCESS_IDENTITY_CHANGED');
  return { pid, cwd, command: actualCommand };
});
const response = await fetch('http://127.0.0.1:3000/', { redirect: 'error', signal: AbortSignal.timeout(5000) });
if (!response.ok || !response.headers.get('content-type')?.includes('text/html')) throw Error('NORMAL_FRONTEND_NOT_HTML');
const served = Buffer.from(await response.arrayBuffer());
if (served.length > 2 * 1024 * 1024) throw Error('HTML_SIZE_REFUSED');
const hash = b => crypto.createHash('sha256').update(b).digest('hex');
const disk = fs.readFileSync(path.join(target, 'frontend/dist/index.html'));
if (hash(served) !== hash(disk)) throw Error('SERVED_DISK_SKEW');
const result = { capturedAt: new Date().toISOString(), target, publicUrl: 'http://localhost:3000/', processes,
  servedIndexSha256: hash(served), diskIndexSha256: hash(disk), htmlBytes: served.length,
  readRequests: ['GET http://127.0.0.1:3000/'], businessApiRequests: 0, databaseOrLockAccess: false,
  mutationPerformed: false, normalFrontendPublicationVerified: false };
fs.writeFileSync(out, JSON.stringify(result, null, 2) + '\n', { flag: 'wx', mode: 0o600 });
console.log(JSON.stringify(result));
