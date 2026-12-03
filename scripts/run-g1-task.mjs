import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import net from 'node:net';

assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'g1-readonly-v1');
assert.equal(process.cwd(), '/repo/backend');
const mode = process.argv[2];
const out = '/work/results';
fs.mkdirSync(out, { recursive: true });
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
const save = (name, value) => fs.writeFileSync(path.join(out, name), JSON.stringify(value, null, 2) + '\n');
const identity = JSON.parse(fs.readFileSync('/work/source-identity.json', 'utf8'));
const remainingJobBytes = identity.accounting.diskLimitBytes - identity.accounting.observedOwnDiskBytesBeforeRun - identity.sourceBytes;
const workBytes = directory => {
  let bytes = 0;
  for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
    if (entry.name === '.sandbox-root') continue;
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) continue; // Read-only dependency links do not allocate new bytes.
    bytes += entry.isDirectory() ? workBytes(file) : fs.statSync(file).size;
  }
  return bytes;
};
const diskGuard = setInterval(() => {
  const observedJobBytes = workBytes('/work');
  if (observedJobBytes > remainingJobBytes) {
    save('resource-limit.json', { status: 'failed', reason: 'G1_NEW_DISK_LIMIT_REACHED', observedJobBytes, remainingJobBytes });
    process.exit(3); // The namespace init exiting terminates its browser/server descendants.
  }
}, 2000);
diskGuard.unref();

if (mode === 'inspect') {
  const manifest = JSON.parse(fs.readFileSync('/repo/docs/audits/platform-productization-2026-11-23-g1/G1_INPUT_MANIFEST.json', 'utf8'));
  const shapes = [];
  for (const row of manifest.inputRows) {
    const bytes = fs.readFileSync(`/repo/${row.path}`);
    assert.equal(hash(bytes), row.sha256);
    if (!['pp-history.json', 'etf-history.json'].includes(row.name)) continue;
    const value = JSON.parse(bytes.toString()), dto = value.dto;
    const shape = { name: row.name, topKeys: Object.keys(value), dtoKeys: Object.keys(dto),
      sampleMetrics: dto.storedMetrics || dto.scenarios?.[0]?.storedMetrics,
      scenarios: dto.scenarios?.map(s => ({ id: s.scenarioId, label: s.scenarioLabel, count: s.storedCurve.length,
        pointKeys: Object.keys(s.storedCurve[0] || {}), start: s.storedCurve[0]?.date, end: s.storedCurve.at(-1)?.date })),
      etf: dto.storedCurve ? { count: dto.storedCurve.length, keys: Object.keys(dto.storedCurve[0] || {}), start: dto.storedCurve[0]?.date, end: dto.storedCurve.at(-1)?.date } : undefined };
    shapes.push(shape);
  }
  save('display-shapes.json', shapes);
  console.log('Fixed display DTO inspection complete; no research producer or database loaded.');
} else if (mode === 'isolation') {
  const attempts = [];
  for (const target of ['/repo/docs/g1-input/pp-history.json', '/repo/backend/src/platform/strategy-release/contracts.ts']) {
    let fd, refused = false;
    try { fd = fs.openSync(target, 'r+'); } catch (error) { refused = ['EROFS', 'EACCES', 'EPERM'].includes(error.code); }
    finally { if (fd !== undefined) fs.closeSync(fd); }
    attempts.push({ target, refused }); assert.equal(refused, true);
  }
  for (const target of ['/mnt/c', '/home/administrator/.local/share/fams-research', '/repo/backend/data', '/repo/.git', '/repo/frontend/.env']) {
    assert.equal(fs.existsSync(target), false, target);
  }
  const interfaces = fs.readFileSync('/proc/net/dev', 'utf8').split('\n').slice(2)
    .filter(line => line.includes(':')).map(line => line.split(':')[0].trim());
  assert.deepEqual(interfaces, ['lo']);
  save('isolation-checks.json', { writesRefused: attempts, protectedPathsAbsent: true, interfaces: ['lo'],
    noHostProxy: !process.env.HTTP_PROXY && !process.env.HTTPS_PROXY, databaseImported: false });
  console.log('G1 mappings read-only; protected and host paths absent.');
} else if (mode === 'timeout') {
  process.on('SIGTERM', () => { fs.appendFileSync('/work/timeout-signals.log', 'parent SIGTERM\n'); });
  const child = spawn(process.execPath, ['-e', "process.on('SIGTERM',()=>require('fs').appendFileSync('/work/timeout-signals.log','child SIGTERM\\n'));setInterval(()=>{},1000)"], { stdio: 'ignore' });
  save('timeout-start.json', { parentPid: process.pid, childPid: child.pid, negativeControl: true });
  setInterval(() => {}, 1000);
} else {
  const execute = async (name, args, cwd = '/repo/backend') => {
    const log = fs.openSync(`${out}/${name}.stdout.log`, 'a');
    const errors = fs.openSync(`${out}/${name}.stderr.log`, 'a');
    const child = spawn(process.execPath, args, { cwd, env: process.env, stdio: ['ignore', log, errors] });
    try {
      const status = await new Promise((resolve, reject) => { child.once('error', reject); child.once('exit', (code, signal) => resolve({ code, signal })); });
      save(`${name}-exit.json`, status);
      assert.equal(status.code, 0, `${name} failed; inspect complete stdout/stderr`);
    } finally { fs.closeSync(log); fs.closeSync(errors); }
  };
  if (mode === 'report') await execute('report-ui', ['/repo/scripts/verify-g1-report.mjs']);
  if (mode === 'component' || mode === 'final') {
    await execute('component', ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs',
      '/repo/backend/scripts/platform/verify-g1-history.ts', '--input-root', '/repo/docs/g1-input']);
    const report = JSON.parse(fs.readFileSync(`${out}/component.stdout.log`, 'utf8'));
    save('component-results.json', report);
  }
  if (['smoke', 'navigation', 'controls', 'recovery', 'audit', 'served', 'ui', 'final'].includes(mode)) {
    const frontend = '/work/candidate-source/frontend';
    fs.mkdirSync(frontend, { recursive: true });
    fs.cpSync('/repo/frontend/src', `${frontend}/src`, { recursive: true });
    for (const name of ['g1-preview.html', 'vite.g1-preview.config.ts', 'package.json', 'tsconfig.json', 'tsconfig.node.json', 'postcss.config.js', 'tailwind.config.js'])
      fs.copyFileSync(`/repo/frontend/${name}`, `${frontend}/${name}`);
    fs.symlinkSync('/repo/frontend/node_modules', `${frontend}/node_modules`);
    await execute('frontend-build', ['/repo/frontend/node_modules/vite/bin/vite.js', 'build', '--config', `${frontend}/vite.g1-preview.config.ts`], frontend);
    const serverOut = fs.openSync(`${out}/preview-server.stdout.log`, 'a');
    const serverErr = fs.openSync(`${out}/preview-server.stderr.log`, 'a');
    const server = spawn(process.execPath, ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs',
      '/repo/backend/scripts/platform/start-g1-preview-server.ts', '--static-root', '/work/candidate',
      '--input-root', '/repo/docs/g1-input', '--port', '4173'], { stdio: ['ignore', serverOut, serverErr] });
    const serverExit = new Promise(resolve => server.once('exit', (code, signal) => resolve({ code, signal })));
    try {
      let ready = false;
      for (let attempt = 0; attempt < 100; attempt++) {
        if (server.exitCode !== null || server.signalCode) break;
        ready = await new Promise(resolve => {
          const socket = net.connect({ host: '127.0.0.1', port: 4173 });
          socket.setTimeout(300);
          socket.once('connect', () => { socket.destroy(); resolve(true); });
          socket.once('error', () => { socket.destroy(); resolve(false); });
          socket.once('timeout', () => { socket.destroy(); resolve(false); });
        });
        if (ready) break;
        await new Promise(resolve => setTimeout(resolve, 100));
      }
      assert.equal(ready, true, 'candidate socket did not become ready; inspect server stderr');
      save('preview-readiness.json', { method: 'tcp_socket_only', dataRequestsBeforeUi: 0, browserColdCachePreserved: true });
      if (mode !== 'served') await execute('browser-ui', ['/repo/scripts/verify-g1-history-ui.mjs', '--base', 'http://127.0.0.1:4173', '--out', out,
        ...(mode === 'smoke' ? ['--smoke'] : mode === 'navigation' ? ['--navigation-smoke'] : mode === 'controls' ? ['--controls-smoke'] : mode === 'recovery' ? ['--recovery-only'] : mode === 'audit' ? ['--audit-delta'] : [])]);
      if (['served', 'ui', 'final'].includes(mode)) await execute('served-audit', ['/repo/scripts/verify-g1-served.mjs']);
    } finally {
      if (server.exitCode === null && !server.signalCode) server.kill('SIGTERM');
      const stopped = await Promise.race([serverExit, new Promise(resolve => setTimeout(() => resolve(null), 3000))]);
      if (stopped === null) server.kill('SIGKILL');
      await serverExit;
      fs.closeSync(serverOut); fs.closeSync(serverErr);
    }
  }
}
