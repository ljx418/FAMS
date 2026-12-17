// 包 C（第 46 批）· 维护接管与运行集成
// 运行：bash control46-v3.sh node --import tsx tests/retire19/control/c46.mjs <refuse|fixture>
//
// 真实组件：fams-service-controller（独立进程）、fams-lifecycle-coordination（锁/PID 记录/启动/停止/fence/
// 准入门探测）、fams-writer-admission-gate、A 正式组合的后端进程。
// A 正式组合在本进程内由 F/rebuild 正式重编取得（pins 由 rebuild() 固定断言），十项 C 侧增量
// 只装入本次私有临时根 /work/C/app，不经 journal 转发、不落任何宿主路径。
// 正常接管一律经控制器 executeCommand → lifecycle.fence / drain / lifecycle.stop / launch。
// 直接发信号只用于 refuse 场景的紧急自有进程清场，不用于正常维护。
// 已结案前置状态只由隔离脚本在新根内创建 TEST_ONLY / SYNTHETIC / NOT_AN_APPROVAL 夹具表示；
// 源码该处只做 stat 存在性检查。宿主与任何真实目录均不创建、不复制批准标志。
// 本文件不含任何删除或放宽 ownsWriter 检查的变体。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { spawnSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { createServer, connect } from 'node:net'
import { once } from 'node:events'
import { pathToFileURL } from 'node:url'
import { setTimeout as sleep } from 'node:timers/promises'
import { db } from '../../r6switchServer.ts'
import { seed, identity, effects, drained, duplicate, changedPayload, submit, history } from '../../r6switchEvidence.ts'
import { pad } from '../../r6transactionDrain.ts'
import { createStopConfirmation, confirmPendingStop } from './stopConfirmation.mjs'
import { compare } from '../frontend/compare.mjs'
import { rebuild } from '../frontend/rebuild.mjs'

const APP = '/work/C/app'
const APP_BACKEND = APP + '/backend'
const APP_DB = APP_BACKEND + '/prisma/dev.db'
const APP_SCRIPTS = APP + '/scripts'
const APP_RUNTIME = APP + '/.runtime'
const APP_DIST = APP_BACKEND + '/dist'
const BACKUP_DIR = path.join(path.dirname(APP_DB), 'backups', 'automatic')
const ROWS = '/work/C/backend/tests/retire19/rows.json'
const MANIFEST = '/work/C/backend/tests/retire19/manifest.json'
const PORT = 4011
const BASE = 'http://127.0.0.1:' + PORT
const ORIGIN = 'http://localhost:3000'
const BACKEND = 'http://127.0.0.1:4000'
const CLOSED_CASE_MARKER = '/etc/fams/paused-batch1-approved.d/legacy-task-exit.json'
const TMPFS = 0x01021994
const FORMAL_ROWS = '8da8a3eb83fa30bbfedace1efc191a5a95134ef26191eb1806c424ce14f559d9'
const EXPECTED_C = [
  'normalServer.js', 'normalServer.js.map',
  'services/review/alipayResearchWorkflowScheduler.d.ts', 'services/review/alipayResearchWorkflowScheduler.d.ts.map',
  'services/review/alipayResearchWorkflowScheduler.js', 'services/review/alipayResearchWorkflowScheduler.js.map',
  'services/review/alipayResearchWorkflowService.d.ts', 'services/review/alipayResearchWorkflowService.d.ts.map',
  'services/review/alipayResearchWorkflowService.js', 'services/review/alipayResearchWorkflowService.js.map',
]
const EXPECTED_R = [
  'normalServer.js',
  'services/review/alipayResearchWorkflowScheduler.js',
  'services/review/alipayResearchWorkflowService.js',
]
const padding = 'r6-'.repeat(2 * 1024 * 1024)
const log = event => console.log(JSON.stringify(event))
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

const scenario = process.argv[2]
assert(['refuse', 'fixture', 'isolate'].includes(scenario), '用法：c46.mjs <refuse|fixture|isolate>')
assert.equal(process.cwd(), '/work/C/backend')

// 合成布局下同一个库必须同时以两种拼写被打开：
//   · 测试夹具与证据辅助硬编码 /work/C/test.db（server.fixture 的 db）
//   · 后端与 ownsWriter 库路径条件要求 <specs.backend.cwd>/prisma/dev.db
// 二者是同一 inode（bind-mount）。SQLite 的 WAL/SHM 侧车按“路径字符串”解析，
// 两种拼写会各自生成互不可见的 -wal/-shm，后端已提交的写入对另一拼写不可见。
// 因此本轮显式选用源码支持的回滚日志模式（FAMS_SQLITE_JOURNAL_MODE=DELETE，
// 见 src/db/databaseUrl.ts 的 resolveSqliteJournalMode）；不删除、不放宽任何门。
process.env.FAMS_SQLITE_JOURNAL_MODE = 'DELETE'

// ---------- 写入前独立核验：chroot / 私有 tmpfs / 无外部网络 / 独占合成库 / 隔离环境 ----------
function verifyIsolation() {
  const devices = fs.readFileSync('/proc/net/dev', 'utf8').trim().split('\n').slice(2).map(s => s.split(':')[0].trim())
  const routes = fs.readFileSync('/proc/net/route', 'utf8').trim().split('\n').slice(1).filter(Boolean)
  const checks = {
    chroot: { hostPathsAbsent: !fs.existsSync('/mnt') && !fs.existsSync('/home') && !fs.existsSync('/root') },
    tmpfs: { root: fs.statfsSync('/').type, workC: fs.statfsSync('/work/C').type, etc: fs.statfsSync('/etc').type },
    network: { devices, defaultRoutes: routes.filter(row => row.trim().split(/\s+/)[0] === '00000000').length },
    syntheticDb: { path: APP_DB, absent: !fs.existsSync(APP_DB), layoutAbsent: !fs.existsSync(APP) },
    environment: { cwd: process.cwd(), sandbox: process.env.FAMS_RESEARCH_SANDBOX },
  }
  assert.equal(checks.chroot.hostPathsAbsent, true, '宿主路径在新根内不可见')
  assert.equal(checks.tmpfs.root, TMPFS, '新根必须位于私有 tmpfs')
  assert.equal(checks.tmpfs.workC, TMPFS, '/work/C 必须位于私有 tmpfs')
  assert.equal(checks.tmpfs.etc, TMPFS, '/etc 必须位于私有 tmpfs（夹具不得落到宿主目录）')
  assert.deepEqual(checks.network.devices, ['lo'], '隔离内只允许回环网卡')
  assert.equal(checks.network.defaultRoutes, 0, '隔离内不得存在默认路由')
  assert.equal(checks.syntheticDb.absent, true, '合成库路径必须独占且尚不存在')
  assert.equal(checks.syntheticDb.layoutAbsent, true, '合成布局必须尚不存在')
  assert.equal(checks.environment.sandbox, 'platform-candidate-v1')
  return checks
}

// ---------- A 正式组合：本进程内 F/rebuild 正式重编 ----------
function formalArtifacts() {
  const started = Date.now()
  const formal = rebuild()
  const c = new Map()
  const r = new Map()
  for (const [key, bytes] of formal.files) {
    const parts = key.split('/')
    assert.deepEqual(parts.slice(1, 3), ['backend', 'dist'], '未知产物路径：' + key)
    const rel = parts.slice(3).join('/')
    const entry = { sha256: sha(bytes), bytes: bytes.length, data: bytes }
    if (parts[0] === 'C') c.set(rel, entry)
    else if (parts[0] === 'R') r.set(rel, { sha256: entry.sha256, bytes: entry.bytes })
    else assert.fail('未知版本：' + key)
  }
  assert.deepEqual([...c.keys()].sort(), [...EXPECTED_C].sort(), 'C 侧正式增量路径集合不符')
  assert.deepEqual([...r.keys()].sort(), [...EXPECTED_R].sort(), 'R 侧正式增量路径集合不符')
  assert.equal(formal.pins.rows, FORMAL_ROWS)
  return { c, r, pins: formal.pins, ms: Date.now() - started }
}

function verifyDist(dir, overrides = new Map()) {
  const rows = JSON.parse(fs.readFileSync(ROWS, 'utf8'))
  let checked = 0
  const absent = []
  for (const row of rows) {
    if (!row.C || !row.path.startsWith('backend/dist/')) continue
    const rel = row.path.slice('backend/dist/'.length)
    const expected = overrides.get(rel) ?? row.C
    const file = path.join(dir, rel)
    if (!fs.existsSync(file)) { absent.push({ rel, expected }); continue }
    const bytes = fs.readFileSync(file)
    assert.equal(sha(bytes), expected.sha256, 'dist 摘要不符：' + rel)
    assert.equal(bytes.length, expected.bytes, 'dist 字节数不符：' + rel)
    checked += 1
  }
  return { checked, absent }
}

function mount(args) {
  const result = spawnSync('/usr/bin/mount', args, { encoding: 'utf8' })
  if (result.status !== 0) throw new Error('MOUNT_REFUSED ' + args.join(' ') + ' :: ' + (result.stderr || '').trim())
}

function createDigest(file) {
  return spawnSync('/usr/bin/sha256sum', [file], { encoding: 'utf8' }).stdout.split(' ')[0]
}

// 等价临时合成布局：全部位于隔离树内，保留全部真实检查（真实脚本、真实构建、真实只读绑定）。
function buildLayout() {
  for (const dir of [APP, APP_BACKEND, APP_BACKEND + '/prisma', APP_DIST, APP_SCRIPTS, APP + '/logs', APP_RUNTIME, APP + '/frontend']) {
    fs.mkdirSync(dir, { recursive: true })
  }
  for (const name of fs.readdirSync('/work/C/scripts')) {
    if (name.endsWith('.mjs')) fs.copyFileSync('/work/C/scripts/' + name, APP_SCRIPTS + '/' + name)
  }
  fs.copyFileSync('/work/C/backend/package.json', APP_BACKEND + '/package.json')
  fs.copyFileSync('/work/C/backend/tsconfig.json', APP_BACKEND + '/tsconfig.json')
  fs.cpSync('/work/C/backend/config', APP_BACKEND + '/config', { recursive: true })
  fs.cpSync('/work/C/backend/prisma', APP_BACKEND + '/prisma', { recursive: true })
  fs.symlinkSync('/work/C/backend/node_modules', APP_BACKEND + '/node_modules')
  const digests = {}
  for (const name of fs.readdirSync(APP_SCRIPTS)) {
    digests[name] = createDigest(APP_SCRIPTS + '/' + name)
    assert.equal(digests[name], createDigest('/work/C/scripts/' + name), '隔离副本必须与仓库脚本逐字节一致：' + name)
  }
  return digests
}

// 加载的 dist = 基线只读构建 + 本进程正式重编的十项 C 侧增量；随后整体只读。
function buildFormalDist(formalC) {
  fs.cpSync('/work/C/backend/dist', APP_DIST, { recursive: true })
  for (const [rel, entry] of formalC) {
    const target = path.join(APP_DIST, rel)
    fs.mkdirSync(path.dirname(target), { recursive: true })
    fs.writeFileSync(target, entry.data)
  }
  const loaded = verifyDist(APP_DIST, formalC)
  assert.equal(loaded.absent.length, 1, '仅允许 phase-read-manifest.json 不落盘')
  assert.equal(loaded.absent[0].rel, 'phase-read-manifest.json')
  assert.equal(sha(fs.readFileSync(MANIFEST)), loaded.absent[0].expected.sha256, '未落盘项必须与 D/manifest.json 一致')
  mount(['--bind', APP_DIST, APP_DIST])
  mount(['-o', 'remount,bind,ro', APP_DIST])
  return loaded
}

// 组合证明：实际加载的 C 侧产物 + 正式 R 侧摘要 ⇒ rows 摘要必须等于 A 正式固定值。
function proveFormalCombination(formalC, formalR) {
  const original = JSON.parse(fs.readFileSync(ROWS, 'utf8'))
  const trees = { N: new Map(), C: new Map(), R: new Map() }
  for (const row of original) for (const version of ['N', 'C', 'R']) if (row[version]) trees[version].set(row.path, row[version])
  for (const [rel] of formalC) {
    const bytes = fs.readFileSync(path.join(APP_DIST, rel))
    trees.C.set('backend/dist/' + rel, { sha256: sha(bytes), bytes: bytes.length })
  }
  for (const [rel, entry] of formalR) trees.R.set('backend/dist/' + rel, entry)
  const rowsDigest = sha(Buffer.from(JSON.stringify(compare(trees))))
  assert.equal(rowsDigest, FORMAL_ROWS, '加载的产物必须构成 A 正式组合')
  return { rowsDigest, deltaC: [...formalC.keys()].sort(), deltaR: [...formalR.keys()].sort() }
}

// 合成库落在 specs.backend.cwd/prisma/dev.db（ownsWriter 库路径条件所需），
// 并 bind-mount 到测试夹具硬编码的 /work/C/test.db，二者同一 inode。
// 本进程保持隔离默认拼写（测试夹具断言所需）；控制器与后端进程另由 serviceEnv() 下发合成库路径。
function mountDatabase() {
  assert.equal(process.env.DATABASE_URL, 'file:' + db, '测试进程必须保持隔离库拼写')
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, db)
  fs.writeFileSync(APP_DB, '')
  fs.writeFileSync(db, '')
  mount(['--bind', APP_DB, db])
  const viaMount = fs.statSync(db, { bigint: true })
  const viaApp = fs.statSync(APP_DB, { bigint: true })
  assert.equal(viaMount.ino, viaApp.ino, '合成库与测试库必须同一 inode')
  assert.equal(viaMount.dev, viaApp.dev)
  return { ino: String(viaApp.ino), dev: String(viaApp.dev) }
}

function serviceEnv() {
  return {
    ...process.env,
    DATABASE_URL: 'file:' + APP_DB, FAMS_SQLITE_DATABASE_PATH: APP_DB,
    FAMS_SQLITE_JOURNAL_MODE: 'DELETE',
    FAMS_BIND_HOST: '127.0.0.1', PORT: '4000', FAMS_CONTROLLER_PORT: String(PORT),
    FAMS_FACTSET_SCHEDULER_ENABLED: 'false', FAMS_DAILY_REVIEW_SCHEDULER_ENABLED: 'false',
    FAMS_ALIPAY_RESEARCH_SCHEDULER_ENABLED: 'false', FAMS_BROKER_REVIEW_REMINDER_ENABLED: 'false',
    FAMS_INDUSTRY_CROWDING_BACKFILL_ENABLED: 'false', DLV3_GATE9B_SHADOW_SCHEDULER_ENABLED: 'false',
    FAMS_SQLITE_BACKUP_ENABLED: 'false', FAMS_DAILY_REVIEW_LLM_ENABLED: 'false', FAMS_MCP_HTTP_ENABLED: 'false',
  }
}

const isolation = verifyIsolation()
const formal = formalArtifacts()
const sourceDist = verifyDist('/work/C/backend/dist')
assert.equal(sourceDist.absent.length, 1)
assert.equal(sourceDist.absent[0].rel, 'phase-read-manifest.json')
const digests = buildLayout()
const loadedDist = buildFormalDist(formal.c)
const proof = proveFormalCombination(formal.c, formal.r)
const databaseMount = mountDatabase()
const { lockLifecycle, normalRuntime, maintenanceLease, portRows } = await import(pathToFileURL(APP_SCRIPTS + '/fams-lifecycle-coordination.mjs').href)
const { probeGate, acquireGate, gatePath } = await import(pathToFileURL(APP_SCRIPTS + '/fams-writer-admission-gate.mjs').href)
const { processIdentity, groupMembers } = await import(pathToFileURL(APP_SCRIPTS + '/mainline-publication-safety.mjs').href)
const LIFECYCLE = normalRuntime(APP, { port: PORT, runtime: APP_RUNTIME, lease: maintenanceLease, admissionDatabase: APP_DB, env: serviceEnv() })

// ---------- 真实证据 ----------
function writerRecord() {
  const file = APP_DB + '.writer.lock'
  try {
    const st = fs.lstatSync(file, { bigint: true })
    return { path: file, present: true, ino: String(st.ino), nlink: String(st.nlink), record: JSON.parse(fs.readFileSync(file, 'utf8')) }
  } catch (error) { if (error.code === 'ENOENT') return { path: file, present: false }; throw error }
}
function gateState() {
  const file = gatePath(APP_DB)
  let stat = null
  try { const st = fs.lstatSync(file, { bigint: true }); stat = { ino: String(st.ino), size: String(st.size), nlink: String(st.nlink) } }
  catch (error) { if (error.code !== 'ENOENT') throw error }
  let probe = null
  try { probe = probeGate(APP_DB) } catch (error) { probe = { error: error?.code ?? String(error?.message ?? error) } }
  return { gatePath: file, stat, probe }
}
function pidRecords() {
  const out = {}
  for (const side of ['controller', 'backend', 'frontend']) {
    const pid = APP_RUNTIME + '/fams-' + side + '.pid'
    const id = pid + '.identity.json'
    out[side] = { pid: fs.existsSync(pid) ? fs.readFileSync(pid, 'utf8').trim() : null, identity: fs.existsSync(id) ? JSON.parse(fs.readFileSync(id, 'utf8')) : null }
  }
  return out
}
function backendProcesses() {
  const found = []
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    const info = processIdentity(Number(name))
    if (info && info.cwd === APP_BACKEND && info.command.includes('dist/index.js')) found.push(info)
  }
  return found
}
function evidence(extra = {}) {
  return {
    ...extra,
    writerLock: writerRecord(),
    admissionGate: gateState(),
    pidRecords: pidRecords(),
    backendProcesses: backendProcesses().map(p => ({ pid: p.pid, pgid: p.pgid, startTime: p.startTime, command: p.command })),
    dbIdentity: identity(),
    effects: effects(),
  }
}
// ownsWriter 三个条件的真实取值（不伪造任何一项）
function ownsWriterDiagnosis(pid) {
  const info = pid ? processIdentity(Number(pid)) : null
  const stored = LIFECYCLE.records('backend')
  return {
    condition1_admissionPath: { actual: APP_DB, expected: path.join(APP_BACKEND, 'prisma/dev.db'), satisfied: APP_DB === path.join(APP_BACKEND, 'prisma/dev.db') },
    condition2_closedCaseMarker: { path: CLOSED_CASE_MARKER, present: fs.existsSync(CLOSED_CASE_MARKER),
      note: 'refuse 场景保持缺失；fixture 场景为隔离新根内 TEST_ONLY 合成夹具，宿主与真实目录未创建' },
    condition3_processIdentity: {
      pid: pid ?? null,
      matchesBackendSpec: Boolean(info && info.cwd === APP_BACKEND && info.exe === fs.realpathSync('/usr/bin/node') &&
        JSON.stringify(info.command.slice(1)) === JSON.stringify(['dist/index.js']) && info.pgid === info.pid),
      pidRecordPid: stored.pid ? Number(stored.pid.bytes) : null,
      identityRecordPresent: Boolean(stored.identity),
      bootMatches: stored.identity ? JSON.parse(stored.identity.bytes).boot?.bootId === LIFECYCLE.boot.bootId : null,
    },
  }
}

// 在途提交失败时的只读诊断（不写入、不改变任何状态）
async function inFlightRows(key) {
  const { DatabaseSync } = await import('node:sqlite')
  const s = new DatabaseSync(db, { readOnly: true })
  try {
    return {
      operations: s.prepare('SELECT id,status,userId,idempotencyKey,leaseToken,cancelRequested FROM Operation WHERE idempotencyKey=?').all(key),
      runs: s.prepare('SELECT id,status,userId,operationId,adviceId FROM DailyReviewRun ORDER BY id').all(),
      operationCount: s.prepare('SELECT COUNT(*) AS n FROM Operation').get(),
      adviceCount: s.prepare('SELECT COUNT(*) AS n FROM Advice').get(),
    }
  } catch (error) { return { error: String(error?.message ?? error).slice(0, 300) } } finally { s.close() }
}

// 两种拼写下的侧车文件与日志模式（只读诊断，不写入）
async function storageState() {
  const { DatabaseSync } = await import('node:sqlite')
  const out = { testPath: db, appPath: APP_DB, sidecars: {} }
  for (const [label, base] of [['test', db], ['app', APP_DB]]) {
    out.sidecars[label] = ['-wal', '-shm', '-journal'].map(s => base + s).filter(p => fs.existsSync(p))
  }
  try {
    const s = new DatabaseSync(APP_DB, { readOnly: true })
    try { out.journalMode = s.prepare('PRAGMA journal_mode').get()?.journal_mode ?? null } finally { s.close() }
  } catch (error) { out.journalModeError = String(error?.message ?? error).slice(0, 200) }
  return out
}

function liveFor(base = BACKEND, tree = 'C') {
  return {
    tree, base,
    async api(p, expected = 200, body) {
      const res = await fetch(base + p, {
        method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { connection: 'close', 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      const data = await res.text()
      assert.equal(res.status, expected, tree + ' ' + p + ' ' + res.status + ' ' + data.slice(0, 300))
      return JSON.parse(data)
    },
  }
}

// ---------- 控制器 HTTP ----------
async function openSession() {
  const res = await fetch(BASE + '/session', { headers: { origin: ORIGIN } })
  assert.equal(res.status, 200)
  const cookie = res.headers.get('set-cookie').split(';')[0]
  await res.arrayBuffer()
  return cookie
}
async function postCommand(cookie, target, action, requestId) {
  const res = await fetch(BASE + '/commands', {
    method: 'POST', headers: { origin: ORIGIN, cookie, 'content-type': 'application/json' },
    body: JSON.stringify({ target, action, requestId }),
  })
  return { status: res.status, body: await res.json() }
}
async function settle(cookie, commandId, timeoutMs = 240000) {
  const deadline = Date.now() + timeoutMs
  for (;;) {
    const res = await fetch(BASE + '/commands/' + commandId, { headers: { origin: ORIGIN, cookie } })
    const body = await res.json()
    if (['succeeded', 'failed', 'busy'].includes(body.status)) return body
    assert(Date.now() < deadline, 'command did not settle: ' + JSON.stringify(body))
    await sleep(200)
  }
}
async function controllerStatus() {
  const res = await fetch(BASE + '/status', { headers: { origin: ORIGIN } })
  return { status: res.status, body: await res.json() }
}

async function backupForBackend() {
  const { runVerifiedSqliteBackup } = await import('../../../src/services/runtime/sqliteBackupService.js')
  const { manifest: backup } = await runVerifiedSqliteBackup({ databasePath: APP_DB, backupDir: BACKUP_DIR, reason: 'c46-isolated' })
  assert.equal(backup.integrityCheck, 'ok')
  assert.equal(backup.foreignKeyViolationCount, 0)
  return { sha256: backup.sha256, backupPath: backup.backupPath }
}

async function boot() {
  const backupSha = await seed()
  await pad()
  const backendBackup = await backupForBackend()
  const lock = lockLifecycle(APP_RUNTIME)
  const launched = []
  await LIFECYCLE.launch('controller', { fence: () => LIFECYCLE.fence(lock), timeout: 30000, effect: v => launched.push(v) })
  lock.release()
  return { backupSha, backendBackup, launched }
}
// 紧急自有进程清场（仅 refuse 场景收尾，不用于正常维护）
async function reapBackends() {
  const reaped = []
  for (const info of backendProcesses()) {
    try { process.kill(-info.pgid, 'SIGTERM'); reaped.push(info.pid) } catch { /* 已退出 */ }
  }
  const deadline = Date.now() + 20000
  while (backendProcesses().length) { assert(Date.now() < deadline, '紧急清场未完成'); await sleep(100) }
  return reaped
}
// 控制器停止失败时的现场（只读，不改变任何状态）
function controllerState(pid) {
  const stored = LIFECYCLE.records('controller')
  const parse = entry => { try { return entry ? JSON.parse(entry.bytes) : null } catch { return String(entry?.bytes ?? '').slice(0, 200) } }
  const identity = parse(stored.identity)
  const stopping = parse(stored.stopping)
  const processes = []
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    let info = null
    try { info = processIdentity(Number(name)) } catch { continue }
    if (!info) continue
    if (info.cwd === APP || info.command.some(arg => arg.includes('fams-service-controller'))) {
      processes.push({ pid: info.pid, ppid: info.ppid, pgid: info.pgid, cwd: info.cwd, command: info.command })
    }
  }
  const all = []
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    let info = null
    try { info = processIdentity(Number(name)) }
    catch (error) { all.push({ pid: Number(name), unreadable: String(error?.code ?? error?.message ?? error).slice(0, 80) }); continue }
    if (!info) { all.push({ pid: Number(name), zombie: true }); continue }
    all.push({ pid: info.pid, ppid: info.ppid, pgid: info.pgid, cwd: info.cwd, command: info.command })
  }
  const listening = ['/proc/net/tcp', '/proc/net/tcp6'].flatMap(table =>
    fs.readFileSync(table, 'utf8').trim().split('\n').slice(1).map(line => line.trim().split(/\s+/))
      .filter(row => row[3] === '0A').map(row => ({ table, local: row[1], port: parseInt(row[1].split(':')[1], 16), inode: row[9] })))
  const inodes = new Set(listening.map(row => row.inode))
  const owners = []
  for (const name of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(name)) continue
    let fds = []
    try { fds = fs.readdirSync('/proc/' + name + '/fd') } catch { continue }
    for (const fd of fds) {
      let link = null
      try { link = fs.readlinkSync('/proc/' + name + '/fd/' + fd) } catch { continue }
      const match = /^socket:\[(\d+)\]$/.exec(link)
      if (match && inodes.has(match[1])) owners.push({ pid: Number(name), fd, inode: match[1] })
    }
  }
  return {
    pidRecord: stored.pid ? stored.pid.bytes.trim() : null,
    identityProcess: identity?.process ?? null,
    stoppingProcess: stopping?.process ?? null,
    sameProcess: Boolean(identity && stopping) && JSON.stringify(identity.process) === JSON.stringify(stopping.process),
    listeners: portRows(PORT).map(row => ({ local: row[1], inode: row[9] })),
    listening, owners, processes, all,
    pidAlive: Boolean(processIdentity(Number(pid))),
    groupMembers: groupMembers(Number(pid)).map(m => m.pid),
  }
}

async function stopController() {
  const lock = lockLifecycle(APP_RUNTIME)
  try {
    const observed = LIFECYCLE.observe('controller')
    if (!observed) return { stopped: false, reason: 'not-observed' }
    const pid = observed.info.pid
    const recordsBefore = LIFECYCLE.records('controller')
    const timeoutMs = 20000
    const startedAt = Date.now()
    try {
      await LIFECYCLE.stop('controller', observed, () => LIFECYCLE.fence(lock), timeoutMs)
      return { stopped: true, pid, verifiedBy: 'lifecycle.stop', mode: 'first-attempt', lifecycleStopError: null, confirmation: null }
    } catch (error) {
      // 受限确认（与后续 E/F 共用同一实现）：仅同一已发 SIGTERM 的 SERVICE_STOP_PENDING、
      // 且原代际预期 / 停止记录 / 所有权与锁仍一致时，在原总时限内继续观察；不再发任何信号。
      // 任何其他错误、未知成员、身份变化、失锁、记录漂移、超时一律抛出，并保留原错。
      const probe = createStopConfirmation({
        portRows, processIdentity, groupMembers,
        records: side => LIFECYCLE.records(side),
        observe: side => LIFECYCLE.observe(side),
        fence: () => LIFECYCLE.fence(lock),
        boot: () => LIFECYCLE.boot,
      })
      try {
        const confirmation = await confirmPendingStop({
          error, side: 'controller', port: PORT, expected: observed, recordsBefore,
          budget: { timeoutMs, startedAt }, probe,
        })
        log({ phase: 'controller-stop-restricted', originalError: confirmation.originalError, confirmation })
        return { stopped: true, pid, verifiedBy: 'restricted-confirmation', mode: 'restricted-confirmation',
          lifecycleStopError: confirmation.originalError, confirmation }
      } catch (refusal) {
        console.error(JSON.stringify({ phase: 'controller-stop-refused', code: refusal?.code ?? null,
          reason: refusal?.reason ?? null, message: String(refusal?.message ?? refusal).slice(0, 300),
          originalError: { code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 300) },
          state: controllerState(pid) }))
        throw refusal
      }
    }
  } finally { lock.release() }
}

// 故障诱因（不是正常维护）：让受控后端进程组可控地正常退场，不制造崩溃
async function offlineBackend(pid) {
  const info = processIdentity(Number(pid))
  assert(info, '受控后端必须仍在运')
  assert.equal(info.pgid, info.pid, '受控后端必须自有进程组')
  process.kill(-info.pgid, 'SIGTERM')
  const deadline = Date.now() + 30000
  while (backendProcesses().length) { assert(Date.now() < deadline, '受控后端未在限额内退场'); await sleep(50) }
  return { pid: info.pid, pgid: info.pgid, signal: 'SIGTERM', reason: 'fault-inducer: 受控后端进程组可控正常退场（非崩溃、非正常维护）' }
}

// ---------- 真实在途 + 控制器发起排空 ----------
const hex = port => port.toString(16).toUpperCase().padStart(4, '0')
function listenerRows(port) {
  return fs.readFileSync('/proc/net/tcp', 'utf8').trim().split('\n').slice(1)
    .map(line => line.trim().split(/\s+/)).filter(row => row[1] === '0100007F:' + hex(port))
}
const stateNames = { '01': 'ESTABLISHED', '04': 'FIN_WAIT1', '05': 'FIN_WAIT2', '06': 'TIME_WAIT',
  '07': 'CLOSE', '08': 'CLOSE_WAIT', '09': 'LAST_ACK', '0A': 'LISTEN', '0B': 'CLOSING' }
function describeRow(row) {
  if (!row) return { state: 'absent', tx: 0, rx: 0 }
  const [tx, rx] = row[4].split(':').map(x => parseInt(x, 16))
  return { state: stateNames[row[3]] ?? row[3], tx, rx, inode: row[9] }
}
async function controllerDrain(cookie, previousPid) {
  const resource = '/api/v1/daily-reviews/buy?userId=default'
  const probe = await fetch(BACKEND + resource, { headers: { connection: 'close' }, signal: AbortSignal.timeout(15000) })
  assert.equal(probe.status, 200)
  const wire = Buffer.from(await probe.arrayBuffer())
  const checkHistory = bytes => {
    const record = JSON.parse(bytes.toString())
    assert.equal(record.id, 'buy')
    assert.equal(record.operationId, 'op-buy')
    assert(record.dataQuality?.padding === padding, 'padding missing or truncated')
  }
  checkHistory(wire)

  const socket = connect({ host: '127.0.0.1', port: 4000 })
  socket.setTimeout(25000, () => socket.destroy(Error('drain socket timeout')))
  let fault
  socket.on('error', e => { fault = e })
  await once(socket, 'connect', { signal: AbortSignal.timeout(3000) })
  const clientPort = socket.localPort
  const peer = '0100007F:' + hex(clientPort)
  const host = 'Host: 127.0.0.1:4000'
  const denied = JSON.stringify({ userId: 'foreign', brokerWorkflow: false, idempotencyKey: 'c46-drain-denied' })
  const first = new Promise((resolve, reject) => {
    socket.once('error', reject)
    socket.once('data', chunk => { socket.pause(); resolve(chunk) })
  })
  socket.write(['GET ' + resource + ' HTTP/1.1', host, 'Connection: keep-alive', '',
    'POST /api/v1/daily-reviews/run HTTP/1.1', host, 'Content-Type: application/json',
    'Content-Length: ' + Buffer.byteLength(denied), 'Connection: close', '', denied.slice(0, -1)].join('\r\n'))
  const head = await first
  assert.match(head.toString('latin1', 0, 32), /^HTTP\/1\.1 200 /)
  await sleep(150)
  const sample = () => {
    const rows = listenerRows(4000)
    return {
      server: describeRow(rows.find(row => row[2] === peer)),
      client: describeRow(listenerRows(clientPort).find(row => row[2] === '0100007F:' + hex(4000))),
      listening: rows.some(row => row[3] === '0A'),
    }
  }
  const before = sample()
  assert(before.listening && before.server.state === 'ESTABLISHED' && before.server.tx > 0)
  assert(socket.bytesRead < wire.length, 'history already delivered')
  const ownerBefore = writerRecord()
  assert.equal(ownerBefore.present, true)
  assert.equal(ownerBefore.record.pid, previousPid)

  const command = await postCommand(cookie, 'backend', 'restart', randomUUID())
  assert.equal(command.status, 202, JSON.stringify(command.body))
  const settled = settle(cookie, command.body.commandId)
  settled.catch(() => {})
  const deadline = Date.now() + 20000
  while (listenerRows(4000).some(row => row[3] === '0A')) {
    assert(Date.now() < deadline, 'listener did not close')
    await sleep(20)
  }
  const overlap = sample()
  assert(!overlap.listening && overlap.server.state === 'ESTABLISHED' && overlap.server.tx > 0 &&
    socket.bytesRead < wire.length && !socket.destroyed && !socket.readableEnded, 'in-flight overlap not demonstrated')
  const ownerOverlap = writerRecord()
  assert.equal(ownerOverlap.present, true)
  assert.equal(ownerOverlap.record.pid, previousPid, '排空期间写者归属不得提前更换')
  socket.write(denied.slice(-1))
  const chunks = [head]
  for await (const chunk of socket) chunks.push(chunk)
  const bytes = Buffer.concat(chunks)
  let offset = 0
  const response = status => {
    const end = bytes.indexOf('\r\n\r\n', offset)
    assert(end > offset, 'missing response headers')
    const header = bytes.toString('latin1', offset, end)
    assert(header.startsWith('HTTP/1.1 ' + status + ' '), header.slice(0, 80))
    const length = Number(/^content-length:\s*(\d+)$/im.exec(header)?.[1])
    assert(Number.isSafeInteger(length) && length > 0)
    offset = end + 4 + length
    assert(offset <= bytes.length, 'truncated HTTP body')
    return bytes.subarray(end + 4, offset)
  }
  const body = response(200)
  assert.equal(body.length, wire.length)
  checkHistory(body)
  assert.equal(JSON.parse(response(403).toString()).code, 'ACCOUNT_MISMATCH')
  assert.equal(offset, bytes.length)
  const done = await settled
  return { command: done, before, overlap, drainedBytes: bytes.length, pendingBytes: overlap.server.tx,
    paddingBytes: Buffer.byteLength(padding), fault: fault?.message ?? null }
}

// ---------- 场景：标志缺失负例（未打补丁的仓库脚本） ----------
async function refuse() {
  assert.equal(fs.existsSync(CLOSED_CASE_MARKER), false, 'refuse 场景必须保持已结案标志缺失')
  const { backupSha, backendBackup, launched } = await boot()
  log({ phase: 'boot', scenario, isolation, formal: { pins: formal.pins, ms: formal.ms }, scriptDigests: digests, loadedDist, proof, databaseMount, backupSha, backendBackup, controllerLaunch: launched })
  const cookie = await openSession()
  const results = {}

  const held = lockLifecycle(APP_RUNTIME)
  try {
    const r = await postCommand(cookie, 'backend', 'restart', randomUUID())
    results.lifecycleLockBusy = { http: r.status, error: r.body.error, retryable: r.body.retryable }
    assert.equal(r.status, 409)
    assert.equal(r.body.error, 'lifecycle_busy')
  } finally { held.release() }

  fs.mkdirSync(path.dirname(maintenanceLease), { recursive: true })
  fs.writeFileSync(maintenanceLease, 'c46-lease', { mode: 0o600 })
  const leaseRequest = randomUUID()
  const leaseFirst = await postCommand(cookie, 'backend', 'restart', leaseRequest)
  const leaseAgain = await postCommand(cookie, 'backend', 'restart', leaseRequest)
  results.maintenanceLease = { http: leaseFirst.status, error: leaseFirst.body.error, sameCommandId: leaseAgain.body.commandId === leaseFirst.body.commandId }
  assert.equal(leaseFirst.status, 409)
  assert.equal(leaseFirst.body.error, 'maintenance_lease_present_or_pending_recovery')
  assert.equal(leaseAgain.body.commandId, leaseFirst.body.commandId)
  fs.unlinkSync(maintenanceLease)

  const gate = acquireGate(APP_DB)
  try {
    const r = await postCommand(cookie, 'backend', 'restart', randomUUID())
    results.externalGateHolder = { http: r.status, error: r.body.error, gateHeldBy: process.pid }
    assert.equal(r.status, 409)
    assert.equal(r.body.error, 'writer_admission_busy')
  } finally { gate.release() }

  const foreign = createServer(socket => socket.destroy())
  foreign.listen(4000, '127.0.0.1')
  await once(foreign, 'listening')
  try {
    const r = await postCommand(cookie, 'backend', 'restart', randomUUID())
    const settled = await settle(cookie, r.body.commandId, 60000)
    results.unknownIdentity = { http: r.status, status: settled.status, error: settled.error, retryable: settled.retryable }
    assert.equal(settled.status, 'busy')
    assert.equal(settled.error, 'service_health_or_identity_unknown')
  } finally { await new Promise(resolve => foreign.close(resolve)) }

  const start = await postCommand(cookie, 'backend', 'restart', randomUUID())
  assert.equal(start.status, 202, JSON.stringify(start.body))
  const started = await settle(cookie, start.body.commandId)
  results.controllerStart = { http: start.status, status: started.status, error: started.error, effects: started.effects ?? null, cleanupPending: started.cleanupPending ?? false }
  assert.equal(started.status, 'failed', JSON.stringify(started))
  assert.equal(started.error, 'writer_admission_busy')
  assert.equal(started.cleanupPending, true)
  assert(Number.isSafeInteger(started.effects?.backend?.pid), '必须留下真实启动过的后端进程')
  const diagnosis = ownsWriterDiagnosis(started.effects.backend.pid)
  assert.equal(diagnosis.condition1_admissionPath.satisfied, true, '合成布局必须使库路径条件真实成立')
  assert.equal(diagnosis.condition2_closedCaseMarker.present, false, '不得伪造已结案批准标志')
  assert.equal(diagnosis.condition3_processIdentity.matchesBackendSpec, true, '在运写者必须真实匹配后端规格')
  const gateNow = gateState()
  assert.equal(gateNow.probe.busy, true, '标志缺失时准入门必须判忙')
  results.ownsWriterDiagnosis = diagnosis
  log({ phase: 'gap', ...results.controllerStart, diagnosis, gate: gateNow })
  log({ phase: 'gap-evidence', ...evidence({ scenario }) })
  const reaped = await reapBackends()
  const controller = await stopController()
  log({ phase: 'refuse-summary', results, reaped, controller })
  drained()
  log({ phase: 'done', scenario, finalEffects: effects(), writerLock: writerRecord(), controller })
}

// ---------- 场景：TEST_ONLY 夹具下的真实接管（executeCommand 全链路） ----------
async function fixture() {
  assert.equal(fs.existsSync(CLOSED_CASE_MARKER), true, 'fixture 场景必须存在隔离内合成夹具')
  const marker = JSON.parse(fs.readFileSync(CLOSED_CASE_MARKER, 'utf8'))
  assert.equal(marker.fixture, 'TEST_ONLY')
  assert.equal(marker.synthetic, true)
  assert.equal(marker.approval, 'NOT_AN_APPROVAL')
  assert.equal(fs.statfsSync('/etc').type, TMPFS, '夹具必须位于隔离新根的私有 tmpfs')
  const quarantineTarget = APP_DB === '/mnt/c/workSpace/financial-asset-manager/backend/prisma/dev.db' ||
    new URL('../', pathToFileURL(path.join(APP_DIST, 'index.js')).href).pathname === '/repo/backend/'
  assert.equal(quarantineTarget, false, '夹具不得解锁后端隔离区路线')
  assert.equal(fs.existsSync(path.join(APP, '.runtime/fams-sb-platform-launch.json')), false, '开发入口不得携带生产启动档案')

  const storage = await storageState()
  const { backupSha, backendBackup, launched } = await boot()
  log({ phase: 'boot', scenario, isolation, marker, storage, formal: { pins: formal.pins, ms: formal.ms }, scriptDigests: digests, loadedDist, proof, databaseMount, backupSha, backendBackup, controllerLaunch: launched })
  const cookie = await openSession()

  const first = await postCommand(cookie, 'backend', 'restart', randomUUID())
  assert.equal(first.status, 202, JSON.stringify(first.body))
  const done1 = await settle(cookie, first.body.commandId)
  log({ phase: 'controller-start', status: done1.status, error: done1.error ?? null, effects: done1.effects ?? null })
  assert.equal(done1.status, 'succeeded', JSON.stringify(done1))
  const before = LIFECYCLE.observe('backend')
  const running = evidence({ phase: 'backend-running', pid: before.info.pid, status: await controllerStatus() })
  log(running)
  assert.equal(running.writerLock.present, true)
  assert.equal(running.writerLock.record.pid, before.info.pid)
  assert.equal(running.admissionGate.probe.busy, true)

  const live = liveFor()
  let receipt
  try {
    // 真实在途提交：服务端落库后丢弃响应体（回执不确认），随后按业务键读回唯一完成回执
    receipt = await submit(live, 'c46-in-flight', true)
  } catch (error) {
    console.error(JSON.stringify({ phase: 'in-flight-failed', message: String(error?.message ?? error).slice(0, 400),
      rows: await inFlightRows('c46-in-flight'), storage: await storageState(),
      backendLog: tail(APP + '/logs/fams-backend.log') }))
    throw error
  }
  const afterReceipt = effects()
  drained()
  log({ phase: 'in-flight-committed', receipt, effects: afterReceipt })

  const drain = await controllerDrain(cookie, before.info.pid)
  log({ phase: 'controller-drain', status: drain.command.status, error: drain.command.error ?? null,
    overlap: drain.overlap, pendingBytes: drain.pendingBytes, drainedBytes: drain.drainedBytes, paddingBytes: drain.paddingBytes })
  assert.equal(drain.command.status, 'succeeded', JSON.stringify(drain.command))
  const afterDrain = LIFECYCLE.observe('backend')
  assert.notEqual(afterDrain.info.pid, before.info.pid, '必须由新进程接管')
  const handover = evidence({ phase: 'handover', previousPid: before.info.pid, pid: afterDrain.info.pid, status: await controllerStatus() })
  log(handover)
  assert.equal(handover.writerLock.record.pid, afterDrain.info.pid, '写锁记录必须唯一归属新进程')
  assert.notEqual(handover.writerLock.record.nonce, running.writerLock.record.nonce, '写锁 nonce 必须更换')
  assert.equal(effects(), afterReceipt, '排空与接管不得改变业务效果')
  drained()
  const diagnosis = ownsWriterDiagnosis(afterDrain.info.pid)
  assert.equal(diagnosis.condition1_admissionPath.satisfied, true)
  assert.equal(diagnosis.condition2_closedCaseMarker.present, true)
  assert.equal(diagnosis.condition3_processIdentity.matchesBackendSpec, true)
  assert.equal(diagnosis.condition3_processIdentity.pidRecordPid, afterDrain.info.pid)
  assert.equal(diagnosis.condition3_processIdentity.identityRecordPresent, true)
  assert.equal(diagnosis.condition3_processIdentity.bootMatches, true)
  log({ phase: 'ownsWriter-diagnosis', ...diagnosis })

  await duplicate(live, receipt)
  const conflict = await changedPayload(live, receipt)
  assert.equal(conflict.blocked, true)
  assert.equal(effects(), afterReceipt, '回执复用与冲突均不得改变业务效果')
  log({ phase: 'receipt-reuse', reused: true, conflict })

  // 重复恢复：再次经控制器重启，必须同样无副作用
  const again = await postCommand(cookie, 'backend', 'restart', randomUUID())
  assert.equal(again.status, 202, JSON.stringify(again.body))
  const done2 = await settle(cookie, again.body.commandId)
  log({ phase: 'repeated-recovery', status: done2.status, error: done2.error ?? null, effects: done2.effects ?? null })
  assert.equal(done2.status, 'succeeded', JSON.stringify(done2))
  const afterRepeat = LIFECYCLE.observe('backend')
  assert.notEqual(afterRepeat.info.pid, afterDrain.info.pid, '重复恢复必须由新进程接管')
  const repeatEvidence = evidence({ phase: 'repeated-handover', previousPid: afterDrain.info.pid, pid: afterRepeat.info.pid })
  log(repeatEvidence)
  assert.equal(repeatEvidence.writerLock.record.pid, afterRepeat.info.pid)
  assert.notEqual(repeatEvidence.writerLock.record.nonce, handover.writerLock.record.nonce)
  assert.equal(effects(), afterReceipt, '重复恢复不得改变业务效果')
  drained()

  const same = await postCommand(cookie, 'backend', 'restart', again.body.requestId)
  assert.equal(same.status, 202)
  assert.equal(same.body.commandId, again.body.commandId)
  const mismatch = await postCommand(cookie, 'backend', 'stop', again.body.requestId)
  assert.equal(mismatch.status, 409)
  assert.equal(mismatch.body.error, 'request_id_conflict')
  log({ phase: 'controller-idempotency', sameCommandId: same.body.commandId, conflict: mismatch.body.error })

  const stopCommand = await postCommand(cookie, 'backend', 'stop', randomUUID())
  assert.equal(stopCommand.status, 202, JSON.stringify(stopCommand.body))
  const stopped = await settle(cookie, stopCommand.body.commandId)
  log({ phase: 'controller-stop', status: stopped.status, error: stopped.error ?? null, effects: stopped.effects ?? null })
  assert.equal(stopped.status, 'succeeded', JSON.stringify(stopped))
  assert.equal(LIFECYCLE.observe('backend'), null)
  const afterStop = evidence({ phase: 'after-stop' })
  log(afterStop)
  assert.equal(afterStop.writerLock.present, false, '写锁记录必须随正常停止清除')
  assert.equal(afterStop.admissionGate.probe.busy, false, '准入门必须随正常停止释放')
  assert.equal(afterStop.backendProcesses.length, 0)
  assert.equal(afterStop.effects, afterReceipt, '正常停止不得改变业务效果')

  const controller = await stopController()
  drained()
  log({ phase: 'done', scenario, finalEffects: effects(), writerLock: writerRecord(), controller })
}

// ---------- 场景：明确无在途后受控进程意外离线 → 原控制器识别失败、无重放 → 同控制链恢复 ----------
async function isolate() {
  assert.equal(fs.existsSync(CLOSED_CASE_MARKER), true, 'isolate 场景必须存在隔离内合成夹具')
  const marker = JSON.parse(fs.readFileSync(CLOSED_CASE_MARKER, 'utf8'))
  assert.equal(marker.fixture, 'TEST_ONLY')
  assert.equal(marker.synthetic, true)
  assert.equal(marker.approval, 'NOT_AN_APPROVAL')
  assert.equal(fs.statfsSync('/etc').type, TMPFS, '夹具必须位于隔离新根的私有 tmpfs')
  const quarantineTarget = APP_DB === '/mnt/c/workSpace/financial-asset-manager/backend/prisma/dev.db' ||
    new URL('../', pathToFileURL(path.join(APP_DIST, 'index.js')).href).pathname === '/repo/backend/'
  assert.equal(quarantineTarget, false, '夹具不得解锁后端隔离区路线')

  const storage = await storageState()
  const { backupSha, backendBackup, launched } = await boot()
  log({ phase: 'boot', scenario, isolation, marker, storage, formal: { pins: formal.pins, ms: formal.ms }, scriptDigests: digests, loadedDist, proof, databaseMount, backupSha, backendBackup, controllerLaunch: launched })
  const cookie = await openSession()

  const first = await postCommand(cookie, 'backend', 'restart', randomUUID())
  assert.equal(first.status, 202, JSON.stringify(first.body))
  const done1 = await settle(cookie, first.body.commandId)
  log({ phase: 'controller-start', status: done1.status, error: done1.error ?? null, effects: done1.effects ?? null })
  assert.equal(done1.status, 'succeeded', JSON.stringify(done1))
  const before = LIFECYCLE.observe('backend')
  const live = liveFor()
  const receipt = await submit(live, 'c46-isolate', false)
  const beforeEffects = effects()
  drained()
  const quiescent = evidence({ phase: 'quiescent', pid: before.info.pid, receipt })
  log(quiescent)
  assert.equal(quiescent.writerLock.record.pid, before.info.pid, '离线前写锁必须唯一归属在运进程')
  assert.equal(quiescent.backendProcesses.length, 1, '离线前必须只有唯一持锁者')
  assert.equal(quiescent.admissionGate.probe.busy, true)

  // —— 故障诱因（不是正常维护）：自有隔离进程让受控后端可控地正常退场，不制造崩溃 ——
  const offline = await offlineBackend(before.info.pid)
  const afterOffline = await controllerStatus()
  log({ phase: 'offline-observed', offline, status: afterOffline, writerLock: writerRecord(), gate: gateState(), backendProcesses: backendProcesses().length, effects: effects() })
  assert.equal(backendProcesses().length, 0, '受控后端必须已退场')
  assert.notEqual(afterOffline.body?.backend?.running, true, '原控制器不得继续报告后端在运')
  assert.notEqual(afterOffline.body?.backend?.healthy, true, '原控制器不得继续报告后端健康')
  assert.equal(afterOffline.body?.latestCommand?.commandId, first.body.commandId, '原控制器不得产生新命令（无重放）')
  assert.equal(effects(), beforeEffects, '离线不得改变业务效果')

  // 观察窗口：原控制器不得自行重放或自行拉起
  await sleep(2000)
  const stillOffline = await controllerStatus()
  log({ phase: 'offline-window', status: stillOffline, backendProcesses: backendProcesses().length })
  assert.equal(backendProcesses().length, 0, '控制器不得自行重启后端')
  assert.equal(stillOffline.body?.latestCommand?.commandId, first.body.commandId, '观察窗口内不得产生新命令')

  // —— 同控制链恢复原单写者 ——
  const recovery = await postCommand(cookie, 'backend', 'restart', randomUUID())
  assert.equal(recovery.status, 202, JSON.stringify(recovery.body))
  const recovered = await settle(cookie, recovery.body.commandId)
  log({ phase: 'isolate-recovery', status: recovered.status, error: recovered.error ?? null, effects: recovered.effects ?? null })
  assert.equal(recovered.status, 'succeeded', JSON.stringify(recovered))
  const after = LIFECYCLE.observe('backend')
  assert.notEqual(after.info.pid, before.info.pid, '必须由新进程接管')
  const handover = evidence({ phase: 'isolate-handover', previousPid: before.info.pid, pid: after.info.pid, status: await controllerStatus() })
  log(handover)
  assert.equal(handover.writerLock.record.pid, after.info.pid, '写锁记录必须唯一归属恢复后的进程')
  assert.notEqual(handover.writerLock.record.nonce, quiescent.writerLock.record.nonce, '写锁 nonce 必须更换')
  assert.equal(handover.backendProcesses.length, 1, '恢复后必须只有唯一持锁者')
  assert.equal(handover.admissionGate.probe.busy, true)
  assert.equal(effects(), beforeEffects, '恢复不得改变业务效果')
  const readback = await history(live, receipt.id)
  assert.equal(readback.operationId, receipt.operationId, '必须读回同一业务 ID')
  assert.equal(readback.operation.status, 'completed')
  drained()
  log({ phase: 'isolate-readback', receipt, readbackId: readback.id, operationId: readback.operationId, effects: effects() })

  // —— 重复恢复请求：同一 requestId 不得产生新命令/新进程/新写入 ——
  const same = await postCommand(cookie, 'backend', 'restart', recovery.body.requestId)
  assert.equal(same.status, 202)
  assert.equal(same.body.commandId, recovery.body.commandId, '同一 requestId 不得产生新命令')
  await sleep(500)
  assert.equal(LIFECYCLE.observe('backend').info.pid, after.info.pid, '重复恢复请求不得新增进程')
  assert.equal(backendProcesses().length, 1, '重复恢复请求后仍必须只有唯一持锁者')
  assert.equal(effects(), beforeEffects, '重复恢复请求不得新增写入')

  const again = await postCommand(cookie, 'backend', 'restart', randomUUID())
  assert.equal(again.status, 202, JSON.stringify(again.body))
  const done2 = await settle(cookie, again.body.commandId)
  log({ phase: 'isolate-repeat', status: done2.status, error: done2.error ?? null, effects: done2.effects ?? null })
  assert.equal(done2.status, 'succeeded', JSON.stringify(done2))
  const afterRepeat = LIFECYCLE.observe('backend')
  assert.notEqual(afterRepeat.info.pid, after.info.pid, '再次恢复必须由新进程接管')
  const repeatEvidence = evidence({ phase: 'isolate-repeat-handover', previousPid: after.info.pid, pid: afterRepeat.info.pid })
  log(repeatEvidence)
  assert.equal(repeatEvidence.writerLock.record.pid, afterRepeat.info.pid)
  assert.equal(repeatEvidence.backendProcesses.length, 1, '重复恢复后仍必须只有唯一持锁者')
  assert.equal(effects(), beforeEffects, '重复恢复不得改变业务效果')
  const readback2 = await history(live, receipt.id)
  assert.equal(readback2.operationId, receipt.operationId, '重复恢复后必须仍读回同一业务 ID')
  drained()

  const stopCommand = await postCommand(cookie, 'backend', 'stop', randomUUID())
  assert.equal(stopCommand.status, 202, JSON.stringify(stopCommand.body))
  const stopped = await settle(cookie, stopCommand.body.commandId)
  log({ phase: 'controller-stop', status: stopped.status, error: stopped.error ?? null, effects: stopped.effects ?? null })
  assert.equal(stopped.status, 'succeeded', JSON.stringify(stopped))
  assert.equal(LIFECYCLE.observe('backend'), null)
  const afterStop = evidence({ phase: 'after-stop' })
  log(afterStop)
  assert.equal(afterStop.writerLock.present, false, '写锁记录必须随正常停止清除')
  assert.equal(afterStop.admissionGate.probe.busy, false, '准入门必须随正常停止释放')
  assert.equal(afterStop.backendProcesses.length, 0)
  assert.equal(afterStop.effects, beforeEffects, '正常停止不得改变业务效果')

  const controller = await stopController()
  drained()
  log({ phase: 'done', scenario, finalEffects: effects(), writerLock: writerRecord(), controller })
}

const tail = file => {
  try { return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-30).map(line => line.slice(0, 300)) }
  catch { return null }
}
try { await ({ refuse, fixture, isolate })[scenario]() } catch (error) {
  console.error(JSON.stringify({ phase: 'failed', code: error?.code ?? null, message: String(error?.message ?? error).slice(0, 1200),
    stack: String(error?.stack ?? '').split('\n').slice(0, 12),
    backendLog: tail(APP + '/logs/fams-backend.log'), controllerLog: tail(APP + '/logs/fams-controller.log') }))
  process.exitCode = 1
}
