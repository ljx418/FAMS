// 回窗观察器合成反例：纯 node，不起真实观察者、不挂载、不写盘、不联网。
// 内联口径与生产一致：把 beginReturnWindow.toString() 放进合成作用域，
// 只把 await import('node:child_process') 换成注入的 __cp（测试专用替换，源码本身不改）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { EventEmitter } from 'node:events'
import { beginReturnWindow } from '../controller/return-window.mjs'

const SRC = beginReturnWindow.toString()
const SEAM = "await import('node:child_process')"
assert.equal(SRC.split(SEAM).length - 1, 1)
const BODY = SRC.split(SEAM).join('__cp')
assert.equal(SRC.includes('process.env'), false)
assert.equal(SRC.includes('console.'), false)

const APP = '/work/C/app'
const APP_DB = APP + '/backend/prisma/dev.db'
const DB = '/work/C/test.db'
const SCRIPTS = APP + '/scripts'
const GATE = APP_DB + '.gate'
const CTRL = 4242
const NPID = 4100

let seq = 5000
const mk = (t, extra) => {
  seq += 1
  const meta = { dev: 2049, ino: seq, size: 4096, mtimeNs: 100, ctimeNs: 200, nlink: t === 'd' ? 2 : 1 }
  return Object.assign({ t, meta }, extra)
}
const file = (c, meta) => { const n = mk('f', { c }); if (meta) Object.assign(n.meta, meta); return n }
const dirN = (children) => mk('d', { children })
const linkN = (to) => mk('l', { to })
const statLine = (pid, pgrp, start, state = 'S') => pid + ' (node) ' +
  [state, '1', String(pgrp), String(pgrp), '0', '-1', '0', '0', '0', '0', '0', '0',
    '0', '0', '0', '0', '20', '0', '1', String(start)].join(' ')

const MOUNTINFO = [
  '25 30 0:23 / / rw,relatime - ext4 /dev/sda1 rw',
  '26 25 0:24 / /usr ro,relatime - ext4 /dev/sda1 ro',
  '27 25 0:25 / /proc rw,nosuid,nodev,noexec,relatime - proc proc rw',
  '28 25 0:26 / /work rw,relatime - tmpfs tmpfs rw',
].join(String.fromCharCode(10))

const baseTree = () => ({
  '/proc': dirN(['1', '2', String(CTRL), 'self']),
  '/proc/1': dirN(['stat', 'cmdline', 'ns']),
  '/proc/1/stat': file(statLine(1, 1, 111111)),
  '/proc/1/cmdline': file('init'),
  '/proc/1/ns': dirN(['pid']),
  '/proc/1/ns/pid': linkN('pid:[4026531836]'),
  '/proc/2': dirN(['stat', 'cmdline']),
  '/proc/2/stat': file(statLine(2, 0, 222222)),
  '/proc/2/cmdline': file(''),
  ['/proc/' + CTRL]: dirN(['stat', 'cmdline', 'cwd']),
  ['/proc/' + CTRL + '/stat']: file(statLine(CTRL, CTRL, 987654)),
  ['/proc/' + CTRL + '/cwd']: linkN(APP),
  ['/proc/' + CTRL + '/cmdline']: file('node' + String.fromCharCode(0) + 'scripts/fams-service-controller.mjs'),
  '/proc/self': dirN(['mountinfo', 'ns']),
  '/proc/self/mountinfo': file(MOUNTINFO),
  '/proc/self/ns': dirN(['pid']),
  '/proc/self/ns/pid': linkN('pid:[4026531836]'),
  '/usr': dirN(['bin']),
  '/usr/bin': dirN(['python3']),
  '/usr/bin/python3': file('#!python' + String.fromCharCode(10)),
  '/work': dirN(['C']),
  '/work/C': dirN(['app', 'test.db']),
  '/work/C/app': dirN(['backend', 'scripts']),
  '/work/C/app/backend': dirN(['prisma']),
  '/work/C/app/backend/prisma': dirN(['dev.db']),
  '/work/C/app/backend/prisma/dev.db': file('ledger-a' + String.fromCharCode(10), { ino: 1234 }),
  [GATE]: file('gate' + String.fromCharCode(10)),
  '/work/C/test.db': file('ledger-b' + String.fromCharCode(10), { ino: 1234 }),
  [SCRIPTS]: dirN(['fams-lifecycle-coordination.mjs', 'fams-service-controller.mjs']),
  [SCRIPTS + '/fams-lifecycle-coordination.mjs']: file('lifecycle' + String.fromCharCode(10)),
  [SCRIPTS + '/fams-service-controller.mjs']: file('controller' + String.fromCharCode(10)),
})

const snapOf = (tree, p) => {
  const n = tree[p]
  if (!n) return ['absent']
  const m = n.meta
  return [String(m.dev), String(m.ino), String(m.size), String(m.mtimeNs),
    String(m.ctimeNs), String(m.nlink), n.t === 'f', n.t === 'd', n.t === 'l']
}
const digestOf = (tree, p) => {
  const n = tree[p]
  if (!n || n.t !== 'f') { const e = new Error('ENOENT: ' + p); e.code = 'ENOENT'; throw e }
  return createHash('sha256').update(n.c).digest('hex')
}
const mkfs = (tree) => {
  const get = (p) => {
    const n = tree[p]
    if (!n) { const e = new Error('ENOENT: ' + p); e.code = 'ENOENT'; throw e }
    return n
  }
  const lstat = (p, opts) => {
    const n = get(p)
    const big = Boolean(opts && opts.bigint)
    const f = (v) => (big ? BigInt(v) : v)
    const m = n.meta
    return {
      dev: f(m.dev), ino: f(m.ino), size: f(m.size), mtimeNs: f(m.mtimeNs),
      ctimeNs: f(m.ctimeNs), nlink: f(m.nlink),
      isFile: () => n.t === 'f', isDirectory: () => n.t === 'd',
      isSymbolicLink: () => n.t === 'l',
    }
  }
  return {
    constants: { X_OK: 1 },
    readdirSync: (p) => { const n = get(p); if (n.t !== 'd') get(p + '/x'); return [...n.children] },
    readFileSync: (p) => { const n = get(p); if (n.t !== 'f') get(p + '/x'); return n.c },
    realpathSync: (p) => { get(p); return p },
    lstatSync: lstat,
    statSync: lstat,
    accessSync: (p) => { get(p) },
    readlinkSync: (p) => { const n = get(p); if (n.t !== 'l') get(p + '/x'); return n.to },
  }
}

const fakeSpawn = (plan, snapRows) => (cmd, args) => {
  const child = new EventEmitter()
  child.pid = 5151
  const out = new EventEmitter()
  out.setEncoding = () => {}
  const err = new EventEmitter()
  err.setEncoding = () => {}
  child.stdout = out
  child.stderr = err
  child.stdin = { write: (s) => { child.emit('stdin', String(s)); return true }, end: () => {} }
  child.kill = (sig) => { child.killed = sig; child.emit('close', null, sig) }
  const nonce = args[4]
  const watches = JSON.parse(args[5])
  const tracked = JSON.parse(args[6])
  const wds = {}
  watches.forEach((w, i) => { wds[String(i + 1)] = w.p })
  if (plan.mode === 'close-before-ready') {
    queueMicrotask(() => child.emit('close', 3, null))
    return child
  }
  queueMicrotask(() => {
    const line = plan.readyRaw !== undefined ? plan.readyRaw : JSON.stringify({
      phase: 'ready', nonce: plan.readyNonce || nonce,
      wds: plan.readyWds || wds, rows: plan.readyRows || snapRows(tracked),
    })
    out.emit('data', line + String.fromCharCode(10))
  })
  child.on('stdin', (s) => {
    if (!String(s).includes('STOP')) return
    if (plan.mode === 'no-stop') { queueMicrotask(() => child.emit('close', 0, null)); return }
    queueMicrotask(() => {
      const stop = {
        phase: 'stop', nonce: plan.stopNonce || nonce, wds: plan.stopWds || wds,
        events: plan.events || [], overflow: plan.overflow === true,
        lost: plan.lost === true, rows: plan.stopRows || snapRows(tracked),
      }
      out.emit('data', (plan.stopRaw !== undefined ? plan.stopRaw : JSON.stringify(stop)) +
        String.fromCharCode(10))
      child.emit('close', plan.exitCode === undefined ? 0 : plan.exitCode, null)
    })
  })
  return child
}

const NSTART = {
  version: 'N', commandId: '11111111-1111-4111-8111-111111111111',
  status: 'succeeded', pid: NPID,
  writerLock: { present: true, pid: NPID, nonce: 'n-1' },
  gate: { busy: true }, loaded: { version: 'N', digest: 'a'.repeat(64) },
}
const NSTOP = {
  label: 'N-before-C', previousPid: NPID,
  commandId: '22222222-2222-4222-8222-222222222222', status: 'succeeded',
  writerLockPresent: false, gateBusy: false, backendPort: [],
}
const PRIOR = { key: 'k', busyId: 'b', ledger: { dev: '2049', ino: '1234', digest: 'b'.repeat(64) } }
const LOADED = { version: 'C', digest: 'd'.repeat(64), mountOptions: 'ro,relatime' }
const COMMAND = { body: { commandId: 'b' } }
const DONE = { status: 'failed' }

const makeWorld = (over = {}) => {
  const tree = baseTree()
  if (over.tree) {
    for (const [p, v] of Object.entries(over.tree)) { if (v === null) delete tree[p]; else tree[p] = v }
  }
  const alive = new Set(over.alive || [1, 2, CTRL])
  const calls = []
  const snapRows = (paths) => paths.map((p) => [p, snapOf(tree, p)])
  const w = {
    tree, calls, alive, fs: mkfs(tree),
    spawnSync: () => { throw new Error('spawnSync must not be used') },
    isolation: over.isolation || {
      environment: { sandbox: 'platform-candidate-v1' },
      chroot: { hostPathsAbsent: true },
      network: { devices: ['lo'], defaultRoutes: 0 },
      syntheticDb: { absent: true, layoutAbsent: true },
    },
    scriptDigests: over.scriptDigests || {
      'fams-lifecycle-coordination.mjs': digestOf(tree, SCRIPTS + '/fams-lifecycle-coordination.mjs'),
      'fams-service-controller.mjs': digestOf(tree, SCRIPTS + '/fams-service-controller.mjs'),
    },
    databaseMount: over.databaseMount || { dev: '2049', ino: '1234' },
    gatePath: over.gatePath || (() => GATE),
    stoppedLedger: over.stoppedLedger || (() => {
      calls.push('stoppedLedger')
      return { dev: '2049', ino: '1234', digest: 'b'.repeat(64) }
    }),
    comparePrestart: over.comparePrestart || ((prior, loaded, command, done, post) => {
      calls.push('comparePrestart')
      return { allowRollback: false, rollback: 'not-adjudicated',
        externalEffects: 'not-asserted', ledgerDigest: post.digest }
    }),
    backendProcesses: over.backendProcesses || (() => []),
    backendPort: over.backendPort || (() => []),
    writerRecord: over.writerRecord || (() => ({ present: false })),
    gateState: over.gateState || (() => ({ probe: { busy: false } })),
    LIFECYCLE: over.LIFECYCLE || { observe: () => null },
    serviceEnv: over.serviceEnv || (() => ({
      FAMS_BIND_HOST: '127.0.0.1', FAMS_SQLITE_BACKUP_ENABLED: 'false',
      FAMS_DAILY_REVIEW_LLM_ENABLED: 'false', FAMS_MCP_HTTP_ENABLED: 'false',
    })),
    processIdentity: over.processIdentity || ((pid) => (alive.has(pid) ? { pid } : null)),
    createDigest: (p) => digestOf(tree, p),
  }
  w.spawn = fakeSpawn(over.plan || {}, snapRows)
  return w
}

const build = (w) => new Function(
  'fs', 'assert', 'createHash', 'spawnSync', 'APP', 'APP_DB', 'APP_BACKEND',
  'APP_SCRIPTS', 'db', 'isolation', 'scriptDigests', 'APP_DIST', 'APP_RUNTIME',
  'TMPFS', 'databaseMount', 'gatePath', 'stoppedLedger', 'comparePrestart',
  'backendProcesses', 'backendPort', 'writerRecord', 'gateState', 'LIFECYCLE',
  'serviceEnv', 'processIdentity', 'createDigest', '__cp',
  'return (' + BODY + ')')(
  w.fs, assert, createHash, w.spawnSync, APP, APP_DB, APP + '/backend', SCRIPTS,
  DB, w.isolation, w.scriptDigests, APP + '/dist', APP + '/runtime', 'tmpfs',
  w.databaseMount, w.gatePath, w.stoppedLedger, w.comparePrestart,
  w.backendProcesses, w.backendPort, w.writerRecord, w.gateState, w.LIFECYCLE,
  w.serviceEnv, w.processIdentity, w.createDigest, { spawn: w.spawn })

const open = (over = {}) => {
  const w = makeWorld(over)
  return build(w)(over.nStart || NSTART, over.nStop || NSTOP, CTRL).then((close) => ({ w, close }))
}
const beginRefuses = async (over, re) => {
  await assert.rejects(async () => { await open(over) }, re)
}
const closeRefuses = async (over, re) => {
  await assert.rejects(async () => {
    const { w, close } = await open(over)
    if (over.plan && over.plan.mutate) over.plan.mutate(w)
    await close(over.prior || PRIOR, LOADED, COMMAND, DONE)
  }, re)
}
const R = /E48_RETURN_WINDOW_REFUSED/

test('正例：开窗成功、收口返回绑定材料且无授信 API', async () => {
  const { w, close } = await open()
  const ev = await close(PRIOR, LOADED, COMMAND, DONE)
  assert.equal(ev.schema, 'e48.return-window.evidence.v1')
  assert.equal(ev.controllerPid, CTRL)
  assert.deepEqual(ev.nCommandIds, [NSTART.commandId, NSTOP.commandId])
  assert.equal(ev.observer.watches, 3)
  assert.equal(ev.observer.gateEvents, 0)
  assert.match(ev.nonce, /^[0-9a-f]{64}$/)
  assert.equal(ev.ledger.digest, 'b'.repeat(64))
  assert.deepEqual(ev.probes, { backend: 0, ports: 0, lifecycle: 0, writers: 0 })
  assert.equal(ev.report.allowRollback, false)
  assert.deepEqual(w.calls, ['stoppedLedger', 'stoppedLedger', 'comparePrestart'])
  for (const v of Object.values(ev)) assert.notEqual(typeof v, 'function')
  for (const k of Object.keys(ev)) assert.equal(/allow|approve|authoriz|grant/i.test(k), false)
})

test('正例：准入门 gatePath 正常持放被排除', async () => {
  const plan = { events: [[1, 0x8, 0, 'dev.db.gate'], [1, 0x8, 0, 'dev.db.gate']] }
  const { close } = await open({ plan })
  const ev = await close(PRIOR, LOADED, COMMAND, DONE)
  assert.equal(ev.observer.gateEvents, 2)
  assert.equal(ev.observer.ledgerEvents, 0)
})

test('反例：起点不静默一律拒绝', async () => {
  await beginRefuses({ writerRecord: () => ({ present: true }) }, /writer record at begin/)
  await beginRefuses({ gateState: () => ({ probe: { busy: true } }) }, /gate state at begin/)
  await beginRefuses({ backendProcesses: () => [7] }, /backend at begin/)
  await beginRefuses({ backendPort: () => [4000] }, /backend at begin/)
  await beginRefuses({ LIFECYCLE: { observe: () => ({ pid: 9 }) } }, /lifecycle at begin/)
})

test('反例：旧 N 写者或进程组未退即拒绝', async () => {
  await beginRefuses({ alive: [1, 2, CTRL, NPID] }, /old N writer alive/)
  await beginRefuses({ tree: {
    '/proc': dirN(['1', '2', String(CTRL), '4101', 'self']),
    '/proc/4101': dirN(['stat']),
    '/proc/4101/stat': file(statLine(4101, NPID, 333333)),
  } }, /old N process group alive/)
})

test('反例：控制器不真实即拒绝', async () => {
  await beginRefuses({ alive: [1, 2] }, /controller absent/)
  await beginRefuses({ tree: { ['/proc/' + CTRL + '/stat']: file(statLine(CTRL, CTRL, 987654, 'Z')) } }, /controller state/)
  await beginRefuses({ tree: { ['/proc/' + CTRL + '/cwd']: linkN('/work/C/backend') } }, /controller cwd/)
  await beginRefuses({ tree: { ['/proc/' + CTRL + '/cmdline']: file('node' + String.fromCharCode(0) + 'scripts/fams-lifecycle-coordination.mjs') } }, /controller script/)
  await beginRefuses({ tree: { ['/proc/' + CTRL + '/stat']: file(statLine(CTRL, CTRL, 987654).replace('987654', 'x')) } }, /controller generation/)
  await beginRefuses({ tree: { ['/proc/' + CTRL + '/cmdline']: file('node' + String.fromCharCode(0) + '/usr/bin/other.mjs') } }, /controller script/)
  await beginRefuses({ scriptDigests: { 'fams-lifecycle-coordination.mjs': '0'.repeat(63) + '1', 'fams-service-controller.mjs': 'b'.repeat(64) } }, /script digest/)
})

test('反例：隔离环境不成立即拒绝', async () => {
  const iso = (patch) => Object.assign({
    environment: { sandbox: 'platform-candidate-v1' },
    chroot: { hostPathsAbsent: true },
    network: { devices: ['lo'], defaultRoutes: 0 },
    syntheticDb: { absent: true, layoutAbsent: true },
  }, patch)
  await beginRefuses({ isolation: iso({ environment: { sandbox: 'other' } }) }, /sandbox/)
  await beginRefuses({ isolation: iso({ network: { devices: ['lo', 'eth0'], defaultRoutes: 0 } }) }, /devices/)
  await beginRefuses({ isolation: iso({ network: { devices: ['lo'], defaultRoutes: 1 } }) }, /routes/)
  await beginRefuses({ isolation: iso({ syntheticDb: { absent: false, layoutAbsent: true } }) }, /synthetic db/)
  await beginRefuses({ isolation: iso({ chroot: { hostPathsAbsent: false } }) }, /chroot/)
  await beginRefuses({ tree: { '/proc/self/mountinfo': file(MOUNTINFO.split('/usr ro').join('/usr rw')) } }, /usr not read-only/)
  await beginRefuses({ tree: { '/proc/self/mountinfo': file(MOUNTINFO.split('rw,relatime - ext4').join('rw,relatime shared:1 - ext4')) } }, /mount propagation/)
  await beginRefuses({ tree: { '/proc/1/ns/pid': linkN('pid:[4026532000]') } }, /proc namespace mismatch/)
  await beginRefuses({ tree: { '/usr/bin/python3': null } }, /python3 missing/)
})

test('反例：配置探针或账本形状不符即拒绝', async () => {
  await beginRefuses({ serviceEnv: () => ({ FAMS_BIND_HOST: '0.0.0.0', FAMS_SQLITE_BACKUP_ENABLED: 'false', FAMS_DAILY_REVIEW_LLM_ENABLED: 'false', FAMS_MCP_HTTP_ENABLED: 'false' }) }, /bind host probe/)
  await beginRefuses({ serviceEnv: () => ({ FAMS_BIND_HOST: '127.0.0.1', FAMS_SQLITE_BACKUP_ENABLED: 'true', FAMS_DAILY_REVIEW_LLM_ENABLED: 'false', FAMS_MCP_HTTP_ENABLED: 'false' }) }, /feature probe/)
  await beginRefuses({ tree: { [APP_DB]: null } }, /ledger base shape/)
  await beginRefuses({ tree: { [APP_DB]: file('x', { ino: 1234, nlink: 2 }) } }, /ledger base nlink/)
  await beginRefuses({ databaseMount: { dev: '2049', ino: '9999' } }, /ledger base mount/)
  await beginRefuses({ gatePath: () => APP_DB }, /gate overlaps ledger/)
  await beginRefuses({ nStop: Object.assign({}, NSTOP, { previousPid: 999 }) }, /nStop previous pid/)
  await beginRefuses({ nStart: Object.assign({}, NSTART, { status: 'failed' }) }, /nStart receipt/)
})

test('反例：观察期账本写、sidecar、替换、写者锁一律拒绝', async () => {
  await closeRefuses({ plan: { events: [[3, 0x2, 0, '']] } }, /ledger event/)
  await closeRefuses({ plan: { events: [[1, 0x100, 0, 'dev.db-wal']] } }, /ledger event/)
  await closeRefuses({ plan: { events: [[1, 0x80, 0, 'dev.db']] } }, /ledger event/)
  await closeRefuses({ plan: { events: [[1, 0x100, 0, 'dev.db.writer']] } }, /ledger event/)
  await closeRefuses({ plan: { events: [[1, 0x100, 0, 'dev.db.gate']] } }, /gate file replaced/)
  await closeRefuses({ plan: { events: [[1, 0x80, 0, 'dev.db.gate']] } }, /gate file replaced/)
  await closeRefuses({ plan: { events: new Array(4097).fill([1, 0x8, 0, 'dev.db.gate']) } }, /observer events/)
})

test('反例：溢出、丢观察、握手与退出异常一律拒绝', async () => {
  await closeRefuses({ plan: { overflow: true } }, /observer lost observation/)
  await closeRefuses({ plan: { lost: true } }, /observer lost observation/)
  await closeRefuses({ plan: { stopNonce: 'f'.repeat(64) } }, /observer report/)
  await closeRefuses({ plan: { stopWds: { 1: '/work/C' } } }, /observer watch drift/)
  await closeRefuses({ plan: { exitCode: 1 } }, /observer exit code/)
  await closeRefuses({ plan: { mode: 'no-stop' } }, /observer stop timeout/)
  await closeRefuses({ plan: { mode: 'close-before-ready' } }, /observer exited before ready/)
  await closeRefuses({ plan: { readyRaw: 'not-json' } }, /observer ready json/)
  await closeRefuses({ plan: { stopRaw: 'not-json' } }, /observer stop json/)
  await closeRefuses({ plan: { readyWds: { 1: '/work/C' } } }, /observer watch set/)
})

test('反例：前后元数据变化或收口判据失败即拒绝', async () => {
  await closeRefuses({ plan: { mutate: (w) => { w.tree[APP_DB].meta.mtimeNs = 999 } } }, /ledger metadata changed/)
  await closeRefuses({ stoppedLedger: () => { throw new Error('ledger not quiet') } }, /ledger not quiet/)
  await closeRefuses({ comparePrestart: () => { throw new Error('prestart mismatch') } }, /prestart mismatch/)
  await closeRefuses({ prior: { key: 'k', busyId: 'b', ledger: { dev: '2049', ino: '1234', digest: 'c'.repeat(64) } } }, /ledger anchor/)
  await closeRefuses({ plan: { mutate: (w) => { w.tree[GATE].meta.mtimeNs = 777 } } }, /ledger metadata changed/)
})

test('cancel 清退观察者且后续 close 拒绝；控制器消失即拒绝', async () => {
  const { close } = await open()
  assert.equal(await close.cancel(), true)
  await assert.rejects(async () => { await close(PRIOR, LOADED, COMMAND, DONE) },
    /window already finished/)
  await closeRefuses({ plan: { mutate: (w) => { w.alive.delete(CTRL) } } },
    /controller generation drift/)
})
