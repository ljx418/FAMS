import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createServiceController } from './fams-service-controller.mjs';
import { backendHealth, codeIdentity, controllerPort, lifeBlock, lockLifecycle, normalRuntime, protocol,
  resolveBackendDatabase, serviceRuntime, verifyControllerProtocol, viteEsbuild, waitDesktopLock } from './fams-lifecycle-coordination.mjs';
import { groupMembers, processIdentity, stopOwnedGroup } from './mainline-publication-safety.mjs';

const controls = '/mnt/c/Users/Administrator/AppData/Local/FAMS/normal-lifecycle-controls-20261202/codex-fix/vite-owned-recovery';
const helper = new URL('./fams-lifecycle-coordination.mjs', import.meta.url).href;
const controller = new URL('./fams-service-controller.mjs', import.meta.url);
const serviceArgs = ['fixture.mjs'];
const node = '/usr/bin/node';

function folder(t, autoCleanup = true) {
  const root = fs.mkdtempSync(controls + '/lifecycle-');
  if (autoCleanup) t.after(() => fs.rmSync(root, { recursive: true }));
  return root;
}

test('esbuild real Vite service child is admitted for persisted frontend spawn and stopped with its leader', async t => {
  const dir = folder(t, false);
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const port = await available(t);
  assert.notEqual(port, 5173);
  const esbuild = '/mnt/c/workspace/financial-asset-manager/frontend/' + viteEsbuild.relative;
  const spec = { executable: node, cwd: dir, port, args: ['app.mjs'], finalArgs: ['app.mjs'], esbuild };
  const stages = [];
  for (const scenario of ['owned', 'wrong-argv', 'extra', 'wrong-exe', 'wrong-parent', 'foreign-listener', 'backend', 'controller', 'lost-leader']) {
    const side = ['backend', 'controller'].includes(scenario) ? scenario : 'frontend';
    const f = path.join(dir, 'fams-' + side + '.pid');
    const runtime = serviceRuntime(dir, { [side]: spec });
    const lock = lockLifecycle(dir);
    const binary = scenario === 'wrong-exe' ? path.join(dir, 'foreign-esbuild') : esbuild;
    if (binary !== esbuild) fs.copyFileSync(esbuild, binary);
    let foreign;
    const servingPort = scenario === 'foreign-listener' ? await available(t) : port;
    assert.notEqual(servingPort, 5173);
    if (scenario === 'foreign-listener') {
      foreign = http.createServer((req, res) => res.end('foreign fixture'));
      foreign.listen(port, '127.0.0.1');
      await once(foreign, 'listening');
    }
    if (scenario === 'wrong-parent') {
      fs.writeFileSync(path.join(dir, 'relay.mjs'), `import { spawn } from 'node:child_process';
        spawn(${JSON.stringify(esbuild)}, ['--service=0.21.5','--ping'], { stdio:['inherit','ignore','ignore'] }).unref();`);
    }
    fs.writeFileSync(path.join(dir, 'app.mjs'), `import { spawn } from 'node:child_process';
      import http from 'node:http';
      import net from 'node:net';
      let closePeer;
      ${scenario === 'wrong-parent' ? `
        const forward = net.createServer(socket => {
          spawn(process.execPath, ['relay.mjs'], { stdio:[socket,'ignore','ignore'] }).unref();
          socket.destroy();
        });
        let keepOpen;
        forward.listen(0, '127.0.0.1', () => {
          const boundPort = forward.address().port;
          if ([3000,4000,4001,4011,5173].includes(boundPort)) throw Error('fixture port refused');
          keepOpen = net.connect(boundPort, '127.0.0.1');
        });
        closePeer = () => { keepOpen?.destroy(); forward.close(); };
      ` : `
        const peer = spawn(${JSON.stringify(binary)}, ['--service=0.21.5','--ping'${scenario === 'wrong-argv' ? ",'--ping'" : ''}],
          { stdio: ['pipe','ignore','ignore'] });
        closePeer = () => peer.stdin.end();
      `}
      ${scenario === 'extra' ? "const extra = spawn(process.execPath,['-e','setInterval(() => {}, 1000)'],{stdio:'ignore'});" : ''}
      const server = http.createServer((req,res) => res.end('fixture'));
      server.listen(${servingPort},'127.0.0.1');
      process.on('SIGTERM',()=>{ closePeer(); ${scenario === 'extra' ? "extra.kill('SIGTERM');" : ''}
        server.closeAllConnections(); server.close(); });`);
    const child = spawn(node, ['app.mjs'], { cwd: dir, detached: true, stdio: 'ignore' });
    const exited = once(child, 'exit');
    try {
      await once(child, 'spawn');
      const { ppid, ...birth } = processIdentity(child.pid);
      for (let i = 0; i < 100 && groupMembers(child.pid).length < (scenario === 'extra' ? 3 : 2); i++) await delay(20);
      if (scenario === 'wrong-parent') {
        for (let i = 0; i < 100 && !groupMembers(child.pid).some(row => row.exe === esbuild && row.ppid !== child.pid); i++) await delay(20);
        assert(groupMembers(child.pid).some(row => row.exe === esbuild && row.ppid !== child.pid));
      }
      assert.equal(groupMembers(child.pid).length, scenario === 'extra' ? 3 : 2, scenario);
      for (let i = 0; i < 100; i++) {
        try { if ((await fetch('http://127.0.0.1:' + servingPort, { signal: AbortSignal.timeout(200) })).ok) break; }
        catch (error) { if (i === 99) throw error; }
        await delay(20);
      }
      if (scenario === 'owned' || scenario === 'lost-leader') {
        fs.writeFileSync(f, '4194304\n');
        const previous = runtime.records('frontend');
        const check = () => runtime.resumeFrontend({ spawn: birth, boot: runtime.boot, previous,
          fence: lock.verify, checkReady: async () => {} });
        if (scenario === 'lost-leader') {
          child.kill('SIGTERM');
          await exited;
          await assert.rejects(check(), { code: 'CONTROLLED_START_FAILED' });
        } else {
          fs.writeFileSync(f, '4194303\n');
          await assert.rejects(check(), { code: 'PID_CAS_CONFLICT' });
          assert.equal(fs.readFileSync(f, 'utf8'), '4194303\n');
          const ready = await runtime.resumeFrontend({ spawn: birth, boot: runtime.boot,
            previous: runtime.records('frontend'), fence: lock.verify, checkReady: async () => {} });
          assert.equal(ready.members[1].ppid, child.pid);
          assert.equal(ready.members[1].executableSha256, viteEsbuild.sha256);
          assert.deepEqual(runtime.observe('frontend'), ready);
          stages.push({ scenario, members: ready.members });
          await runtime.stop('frontend', ready, lock.verify, 4000);
          await exited;
        }
      } else {
        fs.writeFileSync(f, child.pid + '\n');
        if (scenario === 'foreign-listener') assert.throws(() => runtime.observe(side), /LISTENER_HOLDER_CONFLICT/);
        else assert.throws(() => runtime.observe(side), { code: 'WAIT_QUIESCENCE' }, scenario);
      }
      stages.push({ scenario, port });
    } finally {
      const leader = processIdentity(child.pid);
      if (leader && scenario === 'wrong-parent') await stopOwnedGroup(leader, groupMembers(child.pid), 4000);
      else if (leader) child.kill('SIGTERM');
      await exited;
      for (let i = 0; i < 50 && groupMembers(child.pid).length; i++) await delay(20);
      assert.equal(groupMembers(child.pid).length, 0);
      if (foreign) { foreign.closeAllConnections(); await new Promise(resolve => foreign.close(resolve)); }
      lock.release();
      for (const name of fs.readdirSync(dir).filter(name => name.startsWith('fams-' + side + '.pid'))) fs.unlinkSync(path.join(dir, name));
    }
  }
  fs.rmSync(dir, { recursive: true });
  console.log(JSON.stringify({ pin: viteEsbuild, stages, cleanupVerified: true }));
});

test('esbuild recovery requires the controller advertised loaded helper rather than current disk bytes', async t => {
  const boot = { bootId: 'non-financial-fixture', network: 'fixture' };
  const oldSource = { controller: 'controller-sha', coordination: 'old-helper', safety: 'safety-sha' };
  const newSource = { ...oldSource, coordination: 'new-helper' };
  let source = oldSource;
  const server = http.createServer((req, res) => {
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify({ schemaVersion: protocol, boot, source, pid: process.pid, port: server.address().port }));
  });
  const port = await listener(t, server);
  assert.notEqual(port, 5173);
  const ready = { info: { pid: process.pid } };
  await verifyControllerProtocol(port, boot, ready, oldSource);
  await assert.rejects(verifyControllerProtocol(port, boot, ready, newSource), { code: 'WAIT_QUIESCENCE' });
  source = newSource;
  await verifyControllerProtocol(port, boot, ready, newSource);
});

async function listener(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(async () => {
    server.closeAllConnections();
    if (server.listening) await new Promise(resolve => server.close(resolve));
  });
  const port = server.address().port;
  assert(![3000, 4000, 4001, 4011].includes(port));
  return port;
}

async function available(t) {
  const server = http.createServer();
  const port = await listener(t, server);
  await new Promise(resolve => server.close(resolve));
  return port;
}

const childSource = `
import fs from 'node:fs';
import http from 'node:http';
const info = name => { try { return fs.readlinkSync('/proc/self/fd/' + name); } catch { return ''; } };
console.log(JSON.stringify(fs.readdirSync('/proc/self/fd').map(info)));
const server = http.createServer((req, res) => res.end('fixture'));
if (process.env.BIND === 'true') server.listen(Number(process.env.PORT), '127.0.0.1');
const keepAlive = setInterval(() => {
  if (fs.existsSync('release')) finish();
}, 50);
function finish() { clearInterval(keepAlive); server.closeAllConnections(); server.close(); }
process.on('SIGTERM', () => { console.log('received SIGTERM'); if (process.env.IGNORE !== 'true') finish(); });
`;

async function processFixture(t, { bind = true, ignore = false, side = 'frontend' } = {}) {
  const root = folder(t, false);
  const port = await available(t);
  const logfile = path.join(root, 'process.log');
  fs.writeFileSync(path.join(root, serviceArgs[0]), childSource);
  const spec = { cwd: root, executable: node, port, args: serviceArgs, finalArgs: serviceArgs, log: logfile };
  const runtime = serviceRuntime(root, { [side]: spec });
  const lock = lockLifecycle(root);
  const pids = [];
  t.after(async () => {
    fs.writeFileSync(path.join(root, 'release'), '');
    for (const saved of pids) {
      for (let i = 0; i < 50 && processIdentity(saved); i++) await delay(20);
      assert.equal(processIdentity(saved), null, 'fixture process released');
    }
    lock.release();
    const returned = lockLifecycle(root);
    returned.release();
    fs.rmSync(root, { recursive: true });
  });
  const launch = options => runtime.launch(side, {
    env: { PORT: String(port), BIND: String(bind), IGNORE: String(ignore) },
    timeout: 3000, stopTimeout: 100, fence: lock.verify, checkReady: async () => {},
    ...options, effect(value) {
      if (value.spawnPid) pids.push(value.spawnPid);
      options?.effect?.(value);
    },
  });
  return { root, spec, runtime, lock, launch, logfile };
}

test('imports are inert and desktop defaults agree with the unchanged PowerShell protocol', () => {
  const trap = `import fs from 'node:fs';
    import net from 'node:net';
    import child from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const deny = () => { throw new Error('operational side effect'); };
    for (const key of ['mkdirSync','writeFileSync','appendFileSync','unlinkSync','renameSync']) fs[key] = deny;
    child.spawn = child.execFileSync = net.Server.prototype.listen = globalThis.fetch = deny;
    syncBuiltinESMExports();
    await import(${JSON.stringify(helper)});
    await import(${JSON.stringify(controller.href)});`;
  const checked = spawnSync(node, ['--input-type=module', '-e', trap], { encoding: 'utf8' });
  assert.deepEqual([checked.status, checked.stdout, checked.stderr], [0, '', '']);
  assert.equal(controllerPort(), 4011);
  assert.equal(controllerPort('4111'), 4111);
  for (const invalid of ['00411', '4000', '65536', 'abc']) assert.throws(() => controllerPort(invalid));
  const ps = fs.readFileSync('/mnt/c/workspace/financial-asset-manager/scripts/start-fams.ps1', 'utf8');
  const launcher = fs.readFileSync(new URL('./start-fams.sh', import.meta.url), 'utf8');
  assert.match(ps, /FAMS_CONTROLLER_PORT=4011/);
  assert.match(launcher, /FAMS_CONTROLLER_PORT:-4011/);
  assert.match(launcher, /fams-lifecycle-coordination\.mjs" --desktop-start/);
});

test('cross-process flock is exclusive and controller reads remain available', async t => {
  const root = folder(t);
  const lease = path.join(root, '.maintenance-lease');
  const check = `import {lockLifecycle} from ${JSON.stringify(helper)};
    try { const lock = lockLifecycle(process.argv[1]); lock.release(); }
    catch (error) { if (error.code !== 'LIFECYCLE_BUSY') throw error; process.exitCode=75; }`;
  const subprocess = () => spawnSync(node, ['--input-type=module', '-e', check, root], { encoding: 'utf8' });
  const api = { runtime: root, boot: {}, observe: () => null, controller: async () => null,
    block: () => lifeBlock(root, lease), fence(guard) {
      guard.verify();
      if (this.block()) throw Object.assign(Error(this.block()), { code: 'LIFECYCLE_BUSY' });
    } };
  const port = await available(t);
  api.port = port;
  const server = createServiceController(api, {});
  server.listen(port, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  const url = 'http://127.0.0.1:' + port;
  const session = await fetch(url + '/session', { headers: { Origin: 'http://127.0.0.1:3000' } });
  const cookie = session.headers.get('set-cookie').split(';')[0];
  const headers = { Cookie: cookie, Origin: 'http://127.0.0.1:3000', 'Content-Type': 'application/json' };
  const body = JSON.stringify({ target: 'backend', action: 'stop', requestId: 'fixture-request' });
  const post = () => fetch(url + '/commands', { method: 'POST', headers, body });
  const lock = lockLifecycle(root);
  let busy;
  try {
    assert.equal(subprocess().status, 75);
    const reply = await post();
    assert.equal(reply.status, 409);
    busy = await reply.json();
    assert.equal(busy.status, 'busy');
    assert.equal((await fetch(url + '/status')).status, 200);
  } finally { lock.release(); }
  assert.equal(subprocess().status, 0);
  fs.mkdirSync(lease);
  try {
    const blocked = await post();
    const record = await blocked.json();
    assert.equal(blocked.status, 409);
    assert.equal(record.commandId, busy.commandId);
    assert.equal(record.error, 'maintenance_lease_present_or_pending_recovery');
    assert(fs.lstatSync(lease).isDirectory());
    assert.equal((await (await fetch(url + '/status')).json()).lifecycle.status, 'busy');
  } finally { fs.rmdirSync(lease); }
  const retry = await post();
  assert.equal(retry.status, 202);
  assert.equal((await retry.json()).commandId, busy.commandId);
  let state;
  const deadline = Date.now() + 3000;
  do {
    state = await (await fetch(url + '/commands/' + busy.commandId, { headers })).json();
    if (state.status === 'succeeded') break;
    await delay(30);
  } while (Date.now() < deadline);
  assert.equal(state.status, 'succeeded');
  assert.equal((await (await post()).json()).status, 'succeeded');
  assert.equal((await fetch(url + '/commands', { method: 'POST', headers, body: ' '.repeat(8193) })).status, 413);
  assert.equal((await fetch(url + '/commands', { method: 'POST', headers: { ...headers, Origin: 'http://unexpected.test' }, body })).status, 403);
  assert.equal((await fetch(url + '/commands', { method: 'POST', headers: { ...headers, Cookie: '' }, body })).status, 401);
  const badHost = await new Promise((resolve, reject) => {
    const request = http.get(url + '/status', { headers: { Host: 'unknown.test' } }, response => {
      response.resume();
      resolve(response.statusCode);
    });
    request.on('error', reject);
  });
  assert.equal(badHost, 403);
});

test('a child has no lock FD, exact PID sidecars detect drift and replacements stay foreign', async t => {
  const fixture = await processFixture(t);
  const { root, runtime, lock, launch, logfile } = fixture;
  const ready = await launch();
  assert.deepEqual(runtime.observe('frontend'), ready);
  const pid = path.join(root, 'fams-frontend.pid');
  const identity = pid + '.identity.json';
  assert.equal(Number(fs.readFileSync(pid)), ready.info.pid);
  const proof = JSON.parse(fs.readFileSync(identity));
  assert.deepEqual(proof.boot, runtime.boot);
  assert.deepEqual(proof.process, ready.info);
  const fds = JSON.parse(fs.readFileSync(logfile, 'utf8').split('\n')[0]);
  assert(!fds.some(fd => fd.includes('fams-launcher.lock')));
  for (const drift of [
    { ...proof, boot: { ...proof.boot, bootId: 'foreign' } },
    ...Object.entries({ command: ['wrong'], cwd: '/wrong', uid: -1, pgid: 1, startTime: '0' })
      .map(([key, value]) => ({ ...proof, process: { ...proof.process, [key]: value } })),
  ]) {
    fs.writeFileSync(identity, JSON.stringify(drift));
    assert.throws(() => runtime.observe('frontend'), { code: 'WAIT_QUIESCENCE' });
  }
  fs.writeFileSync(identity, JSON.stringify(proof));
  await runtime.stop('frontend', ready, lock.verify, 2000);
  assert.equal(runtime.observe('frontend'), null);
  assert.match(fs.readFileSync(logfile, 'utf8'), /received SIGTERM/);
  const restarted = await launch();
  assert.notEqual(restarted.info.pid, ready.info.pid);
  assert.deepEqual(runtime.observe('frontend'), restarted);
  await runtime.stop('frontend', restarted, lock.verify, 2000);
  const foreign = path.join(root, 'foreign');
  fs.writeFileSync(foreign, 'foreign\n');
  fs.unlinkSync(pid);
  fs.symlinkSync(foreign, pid);
  assert.throws(() => runtime.observe('frontend'), { code: 'PID_CAS_CONFLICT' });
  assert.equal(fs.readFileSync(foreign, 'utf8'), 'foreign\n');
});

test('a failed PID CAS preserves foreign bytes and cleans up the registered child with TERM', async t => {
  const { runtime, launch, root, logfile } = await processFixture(t);
  const pid = path.join(root, 'fams-frontend.pid');
  await assert.rejects(launch({ registered() { fs.writeFileSync(pid, '4194304\n'); } }),
    { code: 'PID_CAS_CONFLICT' });
  assert.equal(fs.readFileSync(pid, 'utf8'), '4194304\n');
  assert.match(fs.readFileSync(logfile, 'utf8'), /received SIGTERM/);
  assert.equal(runtime.observe('frontend'), null);
});

test('log close and registration errors preserve the primary and clean up the exact child', async t => {
  const { launch, root, logfile } = await processFixture(t);
  const close = fs.closeSync;
  fs.closeSync = fd => {
    let owned = false;
    try { owned = fs.readlinkSync('/proc/self/fd/' + fd) === logfile; } catch { /* not the service log */ }
    close(fd);
    if (owned) throw Error('injected log descriptor close');
  };
  let pid;
  try {
    await assert.rejects(launch({ registered(info) {
      pid = info.pid;
      throw Error('injected registration write');
    } }), error => error.message === 'injected registration write' &&
      error.secondary.some(row => row.action === 'service_log_close:frontend'));
  } finally { fs.closeSync = close; }
  assert.equal(processIdentity(pid), null);
  assert(!fs.existsSync(path.join(root, 'fams-frontend.pid')));
});

test('non-listening startup and TERM timeout retain actual effects with no force escalation', async t => {
  const { launch, root, logfile } = await processFixture(t, { bind: false, ignore: true, side: 'backend' });
  let started;
  await assert.rejects(launch({ timeout: 500, effect(value) { if (value.spawnPid) started = value.spawnPid; } }), error =>
    error.code === 'CONTROLLED_START_FAILED' && error.secondary[0].pid === started);
  assert(processIdentity(started));
  assert.match(fs.readFileSync(logfile, 'utf8'), /received SIGTERM/);
  assert(!fs.existsSync(path.join(root, 'fams-backend.pid')));
});

test('late quiescence refusal sends no TERM and a subsequent timeout keeps the verified PID', async t => {
  const { launch, runtime, lock, logfile, root } = await processFixture(t, { ignore: true });
  const ready = await launch();
  await assert.rejects(runtime.stop('frontend', ready, lock.verify, 100, async () => {
    throw Object.assign(Error('fixture activity'), { code: 'WAIT_QUIESCENCE' });
  }), error => error.signalStarted === false);
  assert.deepEqual(runtime.observe('frontend'), ready);
  assert.doesNotMatch(fs.readFileSync(logfile, 'utf8'), /received SIGTERM/);
  await assert.rejects(runtime.stop('frontend', ready, lock.verify, 100), { code: 'SERVICE_STOP_PENDING' });
  assert.match(fs.readFileSync(logfile, 'utf8'), /received SIGTERM/);
  assert(processIdentity(ready.info.pid));
  assert.equal(Number(fs.readFileSync(path.join(root, 'fams-frontend.pid'))), ready.info.pid);
  assert.throws(() => runtime.observe('frontend'), { code: 'SERVICE_STOP_PENDING' });
});

test('non-2xx, malformed, incomplete and corrupted health fail closed', async () => {
  for (const reply of [new Response('{}', { status: 503 }), new Response('bad JSON'), new Response('{}')]) {
    await assert.rejects(backendHealth('fixture', '/fixture.db', async () => reply), { code: 'WAIT_QUIESCENCE' });
  }
  await assert.rejects(backendHealth('fixture', '/fixture.db', async () => { throw Error('offline'); }),
    { code: 'WAIT_QUIESCENCE' });
});

for (const kind of ['unknown', 'busy', 'idle-then-unknown', 'incomplete']) {
  test('listening backend cleanup never signals with ' + kind + ' health', async t => {
    const { root, launch, logfile } = await processFixture(t, { side: 'backend' });
    const pidFile = path.join(root, 'fams-backend.pid');
    const effects = [];
    let probes = 0;
    await assert.rejects(launch({ timeout: 650, effect: value => effects.push(value), async checkReady() {
      probes++;
      if (kind !== 'unknown' && probes === 1) {
        fs.writeFileSync(pidFile, '4194304\n'); // Drift after spawn, immediately before the PID CAS.
        return { busy: false };
      }
      if (kind === 'busy') return { busy: true };
      if (kind === 'incomplete') return {};
      throw Object.assign(Error('fixture health unknown'), { code: 'WAIT_QUIESCENCE' });
    } }), error => {
      assert.equal(error.code, kind === 'unknown' ? 'CONTROLLED_START_FAILED' : 'PID_CAS_CONFLICT');
      const pending = error.secondary.find(row => row.action === 'launch_cleanup:backend');
      assert.equal(pending.cleanup, 'pending');
      assert.equal(pending.identity.pid, pending.pid);
      assert.match(pending.message, /health unknown|active tasks|incomplete/);
      return true;
    });
    const spawn = effects.find(row => row.spawnPid);
    assert.equal(effects.at(-1).pid, spawn.spawnPid);
    assert(processIdentity(spawn.spawnPid));
    assert.doesNotMatch(fs.readFileSync(logfile, 'utf8'), /received SIGTERM/);
    assert(!effects.some(row => row.cleanup === 'term_intent'));
    if (kind !== 'unknown') assert.equal(fs.readFileSync(pidFile, 'utf8'), '4194304\n');
  });
}

test('only an exact non-listening failed backend can be cleaned without a health observation', async t => {
  const { launch, logfile } = await processFixture(t, { side: 'backend', bind: false });
  const effects = [];
  await assert.rejects(launch({ timeout: 450, effect: row => effects.push(row),
    checkReady: () => assert.fail('no listener') }), { code: 'CONTROLLED_START_FAILED' });
  assert.equal(effects.at(-1).cleanup, 'stopped');
  assert.equal(processIdentity(effects[0].spawnPid), null);
  assert.match(fs.readFileSync(logfile, 'utf8'), /received SIGTERM/);
});

test('legacy decimal PID is archived on handoff while live PID reuse and malformed bytes remain pending', async t => {
  const { root, runtime, launch } = await processFixture(t);
  const pidFile = path.join(root, 'fams-frontend.pid');
  fs.writeFileSync(pidFile, process.pid + '\n');
  assert.throws(() => runtime.observe('frontend'), { code: 'PID_RECORD_PENDING' });
  assert.equal(fs.readFileSync(pidFile, 'utf8'), process.pid + '\n');
  for (const malformed of ['', '4194304', '12\n3', '0\n']) {
    fs.writeFileSync(pidFile, malformed);
    assert.throws(() => runtime.observe('frontend'), { code: 'PID_RECORD_PENDING' });
    assert.equal(fs.readFileSync(pidFile, 'utf8'), malformed);
  }
  fs.writeFileSync(pidFile, '4194304\n');
  assert.equal(runtime.observe('frontend'), null);
  const ready = await launch();
  const filename = fs.readdirSync(root).find(name => /^fams-frontend\.pid\.legacy-/.test(name));
  const archive = JSON.parse(fs.readFileSync(path.join(root, filename)));
  assert.equal(archive.record.bytes, '4194304\n');
  assert.deepEqual(archive.boot, runtime.boot);
  assert.equal(archive.priorPidAndGroupAbsent, true);
  assert.equal(archive.replacement.pid, ready.info.pid);
  assert.equal(Number(fs.readFileSync(pidFile)), ready.info.pid);
  fs.unlinkSync(pidFile + '.identity.json');
  assert.deepEqual(runtime.observe('frontend'), ready, 'the exact matching live legacy service is reusable');
});

test('desktop waits once and acquires after overlap, with a bounded recoverable timeout', async t => {
  const root = folder(t);
  let alerts = 0;
  let held = lockLifecycle(root);
  try {
    await assert.rejects(waitDesktopLock(root, 65, () => alerts++), { code: 'LIFECYCLE_BUSY' });
    assert.equal(alerts, 1);
    held.verify();
    const waiting = waitDesktopLock(root, 1000, () => alerts++);
    await delay(50);
    held.release();
    held = null;
    const acquired = await waiting;
    acquired.verify();
    acquired.release();
    assert.equal(alerts, 2);
  } finally { held?.release(); }
});

test('the fixed config probe uses backend cwd, dotenv priority, and resolver identity for health', async t => {
  const root = folder(t);
  const backend = path.join(root, 'backend');
  fs.mkdirSync(path.join(backend, 'dist/db'), { recursive: true });
  fs.mkdirSync(path.join(backend, 'node_modules'));
  fs.symlinkSync('/mnt/c/workspace/financial-asset-manager/backend/node_modules/dotenv',
    path.join(backend, 'node_modules/dotenv'), 'dir');
  fs.writeFileSync(path.join(backend, 'package.json'), '{"type":"module"}');
  const resolver = path.join(backend, 'dist/db/databaseUrl.js');
  fs.writeFileSync(resolver, `export function resolveDatabaseUrl() {
    return { kind: 'sqlite', sqlitePath: process.env.FAMS_SQLITE_DATABASE_PATH ?? process.env.DATABASE_URL.slice(5) };
  }`);
  const config = path.join(backend, '.env');
  const file = 'DATABASE_URL="file:/fixture-a.db" # dotenv inline comment\n';
  fs.writeFileSync(config, file);
  const selected = await resolveBackendDatabase(root, {});
  assert.equal(selected.database, '/fixture-a.db');
  assert.equal((await resolveBackendDatabase(root, { DATABASE_URL: 'file:/override.db' })).database, '/override.db');
  assert.equal((await resolveBackendDatabase(root, { DATABASE_URL: 'file:/override.db', DOTENV_CONFIG_OVERRIDE: 'true' })).database, '/fixture-a.db');
  assert.equal((await resolveBackendDatabase(root, { FAMS_SQLITE_DATABASE_PATH: '/path-override.db' })).database, '/path-override.db');
  const health = databaseFile => {
    const now = new Date().toISOString();
    const row = (name, extra) => ({ name, ...extra, runtime: { localRunning: false, taskStarted: true }, lease: null });
    return { schemaVersion: 'fams.health.v1', service: 'fams-backend', database: 'ok', status: 'degraded',
      generatedAt: now, startedAt: now, uptimeSeconds: 1,
      operations: { runningOperations: 0, queuedOperations: 0, activeFivdRRefresh: null },
      runtimeHealth: { schemaVersion: 'fams.runtime_health.v1', status: 'critical', databaseUrlKind: 'sqlite',
        databaseFile, databaseFileStat: { exists: true }, sqliteHealthy: true,
        structuralCheck: { status: 'completed', healthy: true },
        integrityCheck: { status: 'skipped_lightweight', rows: [] }, quickCheck: { status: 'skipped_lightweight', rows: [] },
        recoveryReadiness: { requirement: 'verified_backup_younger_than_49_hours', ready: false, backupPath: null },
        decision: { reason: 'recent_verified_recovery_backup_missing' } },
      schedulers: { factsetRefresh: row('factset_refresh'), dailyPortfolioReview: row('daily_portfolio_review'),
        alipayResearchWorkflow: row(null, { schemaVersion: 'fams.alipay-research-workflow-scheduler.v1' }),
        brokerReviewReminder: row('broker_daily_review_reminder'), industryCrowdingBackfill: row('industry_crowding_backfill'),
        dividendLowVolV3Shadow: { name: 'dlv3-forward-shadow-v3', enabled: false, running: false },
        sqliteBackup: { schemaVersion: 'fams.sqlite-backup-scheduler.v1', enabled: true, status: 'scheduled', databasePath: databaseFile } }
    };
  };
  const fetchHealth = file => async () => new Response(JSON.stringify(health(file)));
  assert.equal((await backendHealth('fixture', selected.database, fetchHealth(selected.database))).busy, false);
  await assert.rejects(backendHealth('fixture', selected.database, fetchHealth('/other.db')), { code: 'WAIT_QUIESCENCE' });
  await assert.rejects(backendHealth('fixture', undefined, fetchHealth(selected.database)), { code: 'WAIT_QUIESCENCE' });
  fs.appendFileSync(config, '# drift without changing the SQLite path\n');
  assert.notEqual((await resolveBackendDatabase(root, {})).identity, selected.identity);
  const port = await available(t);
  const life = normalRuntime(root, { port, specs: { backend: { port } }, env: {}, legacyPorts: [] });
  await assert.rejects(life.checkReady('backend', null, undefined, selected), /configuration changed/);
  fs.unlinkSync(config);
  await assert.rejects(resolveBackendDatabase(root, {}), { code: 'WAIT_QUIESCENCE' });
  fs.unlinkSync(resolver);
  await assert.rejects(resolveBackendDatabase(root, { DATABASE_URL: 'file:/fixture.db' }), { code: 'WAIT_QUIESCENCE' });
});

test('a cooperating fixture is accepted and old protocol or an alternate listener is rejected', async t => {
  const root = folder(t, false);
  const port = await available(t);
  const oldPort = await available(t);
  const scripts = path.join(root, 'scripts');
  fs.mkdirSync(scripts);
  for (const name of ['fams-service-controller.mjs', 'fams-lifecycle-coordination.mjs', 'mainline-publication-safety.mjs']) {
    fs.writeFileSync(path.join(scripts, name), 'fixture identity ' + name);
  }
  const args = ['fixture-controller.mjs'];
  const spec = { executable: node, cwd: root, port, args, finalArgs: args, log: path.join(root, 'controller.log') };
  const life = normalRuntime(root, { port, runtime: root, specs: { controller: spec }, legacyPorts: [oldPort],
    lease: path.join(root, 'lease'), env: { ...process.env } });
  const record = JSON.stringify({ schemaVersion: protocol, port, boot: life.boot, source: codeIdentity(root) });
  fs.writeFileSync(path.join(root, args[0]), `import http from 'node:http';
    const record = ${record};
    const server = http.createServer((req,res) => {
      res.setHeader('content-type','application/json');
      res.end(JSON.stringify({ ...record, pid: process.pid }));
    });
    server.listen(${port},'127.0.0.1');
    process.on('SIGTERM', () => { server.closeAllConnections(); server.close(); });`);
  const lock = lockLifecycle(root);
  let owned;
  t.after(async () => {
    try {
      if (owned && processIdentity(owned.info.pid)) await stopOwnedGroup(owned.info, groupMembers(owned.info.pgid), 2000);
    } finally {
      lock.release();
      fs.rmSync(root, { recursive: true });
    }
  });
  owned = await life.launch('controller', { fence: lock.verify, timeout: 3000 });
  assert.deepEqual(await life.controller(), owned);
  const legacy = http.createServer((request, response) => response.end('{}'));
  legacy.listen(oldPort, '127.0.0.1');
  await once(legacy, 'listening');
  try { await assert.rejects(life.controller(), { code: 'WAIT_QUIESCENCE' }); }
  finally { await new Promise(resolve => legacy.close(resolve)); }
  fs.appendFileSync(path.join(scripts, 'fams-service-controller.mjs'), 'new bytes');
  await assert.rejects(life.controller(), { code: 'WAIT_QUIESCENCE' });
  assert(processIdentity(owned.info.pid));
});
