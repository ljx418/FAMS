// 实退驱动生成器定向自测：直接调用正式 withReturnDriver，不改 pin、不写替身、不起服务。
// 本机无 ../integration/plan.mjs 与已审补丁时整文件无法加载，只能过语法检查；
// 真实核查在 L0 隔离环境用已审补丁执行（../controller/... 两侧路径一致）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, readFileSync, rmSync, rmdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { withReturnDriver, e48DbWindows } from '../controller/return-driver.mjs'

const NL = String.fromCharCode(10)
const BUDGET = { kib: 62264, consolidated: 575, retained: 43, moves: [575, 652, 618] }

// 仅驱动的最小合成锚点夹具：每个替换/插入锚点恰好一次；旧 R / C2 拼装段夹在
// cStart 与 receipt.timings 之间，用于核查整段移除；need 两行与末尾 console 保持原缩进。
const DRIVER = [
  'let wrote = false, mounted = null',
  'let earlyPrior = null',
  'function mountDist(version) {',
  '  const want = DIST[version]',
  '  const dir = attachSlot(version, wrote)',
  '  mounted = owner(dir)',
  '  return { version: version, digest: want.digest, files: want.files, bytes: want.bytes }',
  '}',
  'async function startVersion(cookie, version, leg) {',
  '  const loaded = mountDist(version)',
  '  const command = await restartOnce(cookie, version)',
  '  const done = await settle(cookie, command.body.commandId)',
  "  if (version === 'C' && leg === 'N-before-C' && done.body.status === 'failed') {",
  '    const prior = earlyPrior',
  '    earlyPrior = null',
  '    const report = comparePrestart(prior, loaded, command, done.body, stoppedLedger())',
  "    console.log('E48_PRESTART ' + JSON.stringify(report))",
  '  }',
  '  return { version: version, loaded: loaded, pid: command.body.pid, commandId: command.body.commandId }',
  '}',
  'async function diagnose() {',
  "  const receipt = { lifecycle: [], phase: 'e48-b107-control-ncrc', startedAt: mark(), checks: [], findings: [], segments: [] }",
  '  let backendUp = true',
  '  let cookie = null',
  '  try {',
  "    const nStart = await startVersion(cookie, 'N', 'initial')",
  '    receipt.lifecycle.push(nStart)',
  '    const nBefore = effects()',
  '    const history = []',
  "    for (const id of ['buy', 'vol']) history.push(await readReview(BACKEND, id))",
  "    await web.online('N')",
  "    const nStop = await stopVersion(cookie, 'N-before-C')",
  '    backendUp = false',
  '    receipt.lifecycle.push(nStop)',
  '    earlyPrior = { nStart: nStart, nStop: nStop }',
  '    const t0 = mark()',
  '    await web.offline()',
  "    const cStart = await startVersion(cookie, 'C', 'N-before-C')",
  '    receipt.lifecycle.push(cStart)',
  "    const rStart = await startVersion(cookie, 'R', 'C-before-R')",
  "    const cStop = await stopVersion(cookie, 'C-before-R')",
  "    const cStart2 = await startVersion(cookie, 'C', 'R-before-C')",
  '    receipt.timings = { startC: cStart.transitions, stopC: cStop.transitions, startR: rStart.transitions, stopR: rStop.transitions, startC2: cStart2.transitions }',
  '  } finally {',
  '    if (backendUp && cookie) {',
  "      const finalStop = await stopVersion(cookie, 'C-final')",
  '      receipt.lifecycle.push(finalStop)',
  '    }',
  '  }',
  "  need('N/C/R/C handoffs', receipt.lifecycle.map(s => s.version ?? s.label).join(',') ===",
  "    'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final')",
  "  console.log('E48_B107_CONTROL ' + JSON.stringify(receipt))",
  '}',
  '',
].join(NL)

const ANCHORS = [
  'let earlyPrior = null',
  'async function diagnose() {',
  'function mountDist(version) {',
  'const dir = attachSlot(version, wrote)',
  'async function startVersion(cookie, version, leg) {',
  'const loaded = mountDist(version)',
  "const receipt = { lifecycle: [], phase: 'e48-b107-control-ncrc', startedAt: mark(), checks: [], findings: [], segments: [] }",
  "await web.online('N')",
  "    const nStop = await stopVersion(cookie, 'N-before-C')",
  'earlyPrior = { nStart: nStart, nStop: nStop }',
  "console.log('E48_PRESTART ' + JSON.stringify(report))",
  "const cStart = await startVersion(cookie, 'C', 'N-before-C')",
  'receipt.timings = { startC: cStart.transitions',
  '  } finally {',
  '    if (backendUp && cookie) {',
  "const finalStop = await stopVersion(cookie, 'C-final')",
  "console.log('E48_B107_CONTROL ' + JSON.stringify(receipt))",
]

const count = (text, marker) => text.split(marker).length - 1
const syntaxError = (text) => {
  try {
    execFileSync(process.execPath, ['--input-type=module', '--check'],
      { input: text, stdio: ['pipe', 'pipe', 'pipe'] })
    return null
  } catch (e) {
    return String((e && e.stderr) || (e && e.message) || e)
  }
}
const generate = (text = DRIVER, budget = BUDGET) => withReturnDriver(text, budget)
const without = (line) => DRIVER.split(NL).filter((l) => l !== line).join(NL)

test('夹具自检：每个替换/插入锚点在夹具中恰好一次', () => {
  for (const anchor of ANCHORS) assert.equal(count(DRIVER, anchor), 1, 'FIXTURE_ANCHOR: ' + anchor)
  assert.equal(count(DRIVER, "'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final'"), 1)
})

test('生成模块通过模块语法检查', () => {
  const out = generate()
  assert.equal(syntaxError(out), null)
  assert.ok(out.length > DRIVER.length, 'GENERATED_EMPTY')
})

test('新顺序：旧 R / C2 拼装整段移除，生命周期与票据顺序正确', () => {
  const out = generate()
  const order = [
    'const returnT0 = mark()',
    "const nStop = await stopVersion(cookie, 'N-before-C')",
    'earlyPrior = { nStart: nStart, nStop: nStop }',
    'returnWindowClose = await beginReturnWindow(',
    "const cStart = await startVersion(cookie, 'C', 'N-before-C')",
    'receipt.lifecycle.push(cStart)',
    'const first = returnToN(',
    'const again = returnToN(',
    "const nAgain = await startVersion(cookie, 'N', 'C-failed-return-N'",
    'const returnAfter = {',
    'receipt.returnN = {',
  ]
  let at = -1
  for (const marker of order) {
    assert.equal(count(out, marker), 1, 'ORDER_MARKER: ' + marker)
    const i = out.indexOf(marker)
    assert.ok(i > at, 'ORDER_BROKEN: ' + marker)
    at = i
  }
  assert.equal(count(out, "const rStart = await startVersion(cookie, 'R', 'C-before-R')"), 0)
  assert.equal(count(out, "const cStop = await stopVersion(cookie, 'C-before-R')"), 0)
  assert.equal(count(out, 'const cStart2 = '), 0)
  assert.equal(count(out, 'receipt.timings = '), 0)
  assert.equal(count(out, "'N,N-before-C,C,N,N-final'"), 1)
  assert.equal(count(out, "'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final'"), 0)
  assert.equal(count(out, "need('return-n unique ids'"), 1)
  assert.equal(count(out, "need('return-n failed position'"), 1)
  assert.equal(count(out, 'receipt.lifecycle[2].failed === true'), 1)
  assert.equal(count(out, 'receipt.lifecycle.length === 5'), 1)
})

test('startVersion 内部：E48_PRESTART 唯一，且先于 close 调用、umount 与 failed 返回对象', () => {
  const out = generate()
  const from = out.indexOf('async function startVersion(cookie, version, leg, restored = null) {')
  const to = out.indexOf('async function diagnose() {')
  assert.ok(from >= 0 && to > from, 'START_VERSION_REGION')
  const region = out.slice(from, to)
  const marker = "console.log('E48_PRESTART ' + JSON.stringify(report))"
  assert.equal(count(region, marker), 1, 'PRESTART_UNIQUE')
  const at = region.indexOf(marker)
  for (const later of ['await returnWindowClose(', 'umount(APP_DIST)',
    "return { version: 'C', loaded: loaded, failed: true"]) {
    assert.equal(count(region, later), 1, 'PRESTART_ANCHOR: ' + later)
    assert.ok(at < region.indexOf(later), 'PRESTART_ORDER: ' + later)
  }
})

test('独立标签：无原 NCRC 成功标签、无 returnNPath 三目', () => {
  const out = generate()
  assert.equal(count(out, 'E48_B107_CONTROL'), 0)
  assert.equal(count(out, 'e48-b107-control-ncrc'), 0)
  assert.equal(count(out, 'returnNPath'), 0)
  assert.equal(count(out, "phase: 'e48-return-n'"), 1)
  assert.equal(count(out, "console.log('E48_RETURN_N ' + JSON.stringify(receipt))"), 1)
  assert.equal(count(out, "stopVersion(cookie, 'N-final')"), 1)
  assert.equal(count(out, "stopVersion(cookie, 'C-final')"), 0)
  assert.equal(count(out, "need('N/C-failed/N handoffs'"), 1)
  assert.equal(count(out, "need('N/C/R/C handoffs'"), 0)
})

test('探针路径取顶层 evidence.probes，错误的 observer 路径不得出现', () => {
  const out = generate()
  assert.equal(count(out, 'evidence.observer.probes'), 0)
  assert.ok(count(out, 'evidence.probes') >= 1, 'NO_PROBES')
  assert.equal(count(out, 'evidence.probes.writers'), 1)
  assert.equal(count(out, 'const peak = 1 + evidence.probes.writers'), 1)
  assert.equal(count(out, 'externalEffects: effects'), 1)
  assert.equal(count(out, 'externalEffects: evidence.observer.ledgerEvents'), 0)
  assert.ok(!/1\s*\+\s*evidence\.observer\.ledgerEvents/.test(out), 'PEAK_FROM_LEDGER_EVENTS')
  assert.equal(count(out, 'digestOf([evidence.probes, evidence.observer.beforeDigest,'), 1)
})

test('真实还原与复起核验、cancel 位置、计时起点与 receipt.returnN 字段', () => {
  const out = generate()
  assert.equal(count(out, 'function mountDist(version, restored = null) {'), 1)
  assert.equal(count(out, 'async function startVersion(cookie, version, leg, restored = null) {'), 1)
  assert.equal(count(out, 'const loaded = mountDist(version, restored)'), 1)
  assert.equal(count(out, "'RESTORED_ONLY_N'"), 1)
  assert.equal(count(out, "'RESTORED_NO_WRITE'"), 1)
  assert.equal(count(out, "'RESTORED_ROOT'"), 1)
  assert.equal(count(out, "'RESTORED_UNMOUNTED'"), 1)
  assert.equal(count(out, "assert.equal(restoredConsumed, 1, 'RESTORED_ONCE')"), 1)
  assert.equal(count(out, "assert.equal(first.moved, 575, 'MOVED')"), 1)
  assert.equal(count(out, "assert.equal(first.preimage, first.postimage, 'PREIMAGE')"), 1)
  assert.equal(count(out, "assert.equal(first.restored, true, 'FIRST_RESTORED')"), 1)
  assert.equal(count(out, "assert.equal(again.moved, 0, 'NOT_IDEMPOTENT')"), 1)
  assert.equal(count(out, "assert.equal(again.restored, first.restored, 'RESTORED')"), 1)
  assert.equal(count(out, "assert.deepEqual(stoppedLedger(), evidence.ledger, 'LEDGER_BEFORE_N')"), 1)
  assert.equal(count(out, "'N_PID'"), 1)
  assert.equal(count(out, "'N_NONCE'"), 1)
  assert.equal(count(out, "'N_WRITER_PID'"), 1)
  assert.equal(count(out, "'N_GATE'"), 1)
  assert.equal(count(out, "assert.deepEqual(returnAfter, returnBefore, 'REVIEW_DRIFT')"), 1)
  assert.equal(count(out, "assert.ok(returnElapsed <= 300000, 'ELAPSED')"), 1)
  assert.equal(count(out, '  } finally {' + NL +
    '    if (returnWindowClose) await returnWindowClose.cancel()' + NL +
    '    if (backendUp && cookie) {'), 1)
  assert.ok(out.indexOf('const returnT0 = mark()') <
    out.indexOf("const nStop = await stopVersion(cookie, 'N-before-C')"), 'ELAPSED_ORIGIN')
  for (const field of ['moved: first.moved', 'batch: first.batch', 'preimage: first.preimage',
    'postimage: first.postimage', 'restored: first.restored', 'againRestored: again.restored',
    'againMoved: again.moved', 'before: returnBefore', 'after: returnAfter',
    'elapsed: returnElapsed']) {
    assert.equal(count(out, field), 1, 'RETURN_N_FIELD: ' + field)
  }
  const tail = out.slice(out.indexOf('receipt.returnN = {'), out.indexOf('elapsed: returnElapsed }'))
  assert.ok(!tail.includes('cookie'), 'COOKIE_IN_RETURN_N')
  assert.ok(out.includes('const manifest = { budget: {'), 'MANIFEST_NOT_CONSTANT')
  assert.ok(out.includes('\"consolidated\":575'), 'MANIFEST_BUDGET')
  assert.equal(count(out, 'target.budget'), 0)
})

test('锚点丢失严格拒绝', () => {
  assert.throws(() => generate(without('let earlyPrior = null')),
    /ANCHOR_NOT_UNIQUE: let earlyPrior = null/)
  assert.throws(() => generate(DRIVER.replace('function mountDist(version) {', 'function mountDist(v) {')),
    /ANCHOR_NOT_UNIQUE: function mountDist\(version\) \{/)
  assert.throws(() => generate(DRIVER.replace('const dir = attachSlot(version, wrote)', 'const dir = attachSlot(version)')),
    /ANCHOR_NOT_UNIQUE: const dir = attachSlot\(version, wrote\)/)
  assert.throws(() => generate(without("    const cStart = await startVersion(cookie, 'C', 'N-before-C')")),
    /C_START_ANCHOR/)
})

test('锚点重复严格拒绝', () => {
  assert.throws(() => generate(DRIVER + NL + 'let earlyPrior = null'),
    /ANCHOR_NOT_UNIQUE: let earlyPrior = null/)
  assert.throws(() => generate(DRIVER + NL + "    const cStart = await startVersion(cookie, 'C', 'N-before-C')"),
    /C_START_ANCHOR/)
  assert.throws(() => generate(DRIVER + NL + '  } finally {' + NL + '    if (backendUp && cookie) {'),
    /ANCHOR_NOT_UNIQUE/)
})

test('预算错误严格拒绝（且先于补丁读取与锚点）', () => {
  assert.throws(() => generate(DRIVER, { kib: 1 }), /RETURN_BUDGET/)
  assert.throws(() => generate(DRIVER, { ...BUDGET, moves: [575] }), /RETURN_BUDGET/)
  assert.throws(() => withReturnDriver(DRIVER, undefined), /RETURN_BUDGET/)
  assert.throws(() => generate('// 无锚点', { kib: 1 }), /RETURN_BUDGET/)
})

const T0 = Date.parse('2026-02-01T00:00:00.000Z') + 500
const T1 = T0 + 5000
const iso = (ms) => new Date(ms).toISOString()
// 合成库落真实文件：每次 capture 独立只读短事务（与注入代码同路径）；AUTOINCREMENT 带出 sqlite_sequence
const SCHEMA = [
  'CREATE TABLE AnalysisWorkflowProfile (id TEXT, userId TEXT, workflowKey TEXT, profileVersion TEXT, isActive INTEGER, updatedAt, amount INTEGER, note TEXT)',
  "INSERT INTO AnalysisWorkflowProfile VALUES ('p1','default','alipay_complete_research','1.6.0',1,'2026-01-01T00:00:00.000Z',100,'keep')",
  "INSERT INTO AnalysisWorkflowProfile VALUES ('p2','other','other_profile','1.0.0',1,'2026-01-01T00:00:00.000Z',5,'other')",
  'CREATE TABLE Trade (id TEXT PRIMARY KEY, amount INTEGER, updatedAt TEXT)',
  "INSERT INTO Trade VALUES ('t1',42,'2026-01-01T00:00:00.000Z')",
  'CREATE INDEX Trade_amount ON Trade (amount)',
  'CREATE TABLE Log (id INTEGER PRIMARY KEY AUTOINCREMENT, msg TEXT)',
  "INSERT INTO Log (msg) VALUES ('boot')",
]
const mkDb = () => {
  const dir = mkdtempSync(join(tmpdir(), 'e48-dbwin-'))
  const path = join(dir, 'test.db')
  const db = new DatabaseSync(path)
  for (const sql of SCHEMA) db.exec(sql)
  return { dir: dir, path: path, db: db }
}
const closeDb = (h) => {
  h.db.close()
  rmSync(h.path)
  rmdirSync(h.dir)
}
const mkWin = (path) => e48DbWindows({ DatabaseSync: DatabaseSync, APP_DB: path, createHash: createHash })
const withLog = (fn) => {
  const orig = console.log
  const lines = []
  console.log = (...args) => { lines.push(args.join(' ')) }
  try {
    return { ok: true, value: fn(), lines: lines }
  } catch (e) {
    return { ok: false, error: e, lines: lines }
  } finally {
    console.log = orig
  }
}
const runWin = (mutate, mode, window, setup) => {
  const h = mkDb()
  try {
    if (setup) setup(h.db)
    const w = mkWin(h.path)
    w.capture('a')
    mutate(h.db)
    w.capture('b')
    return withLog(() => w.verify('seg', mode, 'a', 'b', window))
  } finally {
    closeDb(h)
  }
}

test('分段核对：跨启动 effects 误断言已移除，DB 只读窗口与独立回执就位', () => {
  const out = generate()
  assert.equal(count(out, 'EFFECTS_BEFORE_TICKET'), 0)
  assert.equal(count(out, "assert.equal(effectsTicket, e48EffectsAfterStop, 'EFFECTS_C_WINDOW')"), 1)
  assert.equal(count(out, "assert.equal(effects(), effectsTicket, 'EFFECTS_BEFORE_RETURN')"), 1)
  assert.equal(count(out, "assert.equal(effects(), e48EffectsAfterRestart, 'EFFECTS_AFTER_RESTART_READS')"), 1)
  assert.equal(count(out, "assert.equal(effects(), nBefore, 'EFFECTS_BEFORE_STOP')"), 1)
  for (const label of ['n-before-stop', 'n-after-stop', 'c-decision', 'before-return',
    'n-before-restart', 'n-after-restart', 'after-reads']) {
    assert.equal(count(out, "e48DbWin.capture('" + label + "')"), 1, 'CAPTURE: ' + label)
  }
  for (const seg of ["e48DbWin.verify('n-stop', 'maintenance'",
    "e48DbWin.verify('n-restart', 'maintenance'",
    "e48DbWin.verify('c-window-stop-to-decision', 'strict'",
    "e48DbWin.verify('c-window-decision-to-return', 'strict'",
    "e48DbWin.verify('c-window-return-to-restart', 'strict'",
    "e48DbWin.verify('n-readback', 'strict'"]) {
    assert.equal(count(out, seg), 1, 'VERIFY: ' + seg)
  }
  assert.equal(count(out, 'function e48DbWindows(deps)'), 1)
  assert.equal(count(out, 'E48_DB_WINDOW_DIAG'), 1)
  assert.equal(count(out, 'SELECT * FROM '), 1)
  assert.equal(count(out, "'(table-set)'"), 1)
  assert.equal(count(out, "'self-compare'"), 1)
  assert.equal(count(out, 'effects: nBefore'), 0)
  assert.equal(count(out, 'effects: effects()'), 0)
  assert.equal(count(out, 'digestOf([nBefore, effectsTicket])'), 0)
  assert.equal(count(out, 'digestOf([e48EffectsAfterStop, effectsTicket])'), 1)
  assert.equal(count(out, 'dbWindows: e48DbWindowsLog'), 1)
  assert.equal(count(out, 'e48DbWindowsLog.push('), 6)
  assert.equal(count(out, 'e48DbWindows({ DatabaseSync: DatabaseSync, APP_DB: APP_DB, createHash: createHash })'), 1)
  assert.equal(count(out, 'e48DbWindows({ db: db'), 0)
  assert.equal(count(out, 'const conn = new DatabaseSync(APP_DB, { readOnly: true })'), 1)
  assert.equal(count(out, 'conn.close()'), 1)
  assert.equal(count(out, "assert.equal(effects(), effectsTicket, 'EFFECTS_BEFORE_RESTART')"), 1)
  assert.equal(count(out, 'Math.floor(t0 / 1000)'), 0)
})

test('助手：严格模式无差异接受，回执只含段名/表数/差异表列/摘要（含 sqlite_ 内部表）', () => {
  const h = mkDb()
  try {
    const w = mkWin(h.path)
    w.capture('a')
    w.capture('b')
    const r = w.verify('c-window', 'strict', 'a', 'b')
    assert.equal(r.segment, 'c-window')
    assert.equal(r.mode, 'strict')
    assert.equal(r.tables, 4)
    assert.equal(r.changed, false)
    assert.deepEqual(r.diffTables, [])
    assert.equal(r.allowed, true)
    assert.equal(r.digests.before, r.digests.after)
    assert.match(r.digests.before, /^[0-9a-f]{64}$/)
    const s = JSON.stringify(r)
    for (const v of ['default', 'alipay_complete_research', '1.6.0', 'keep', 'p1', 't1', 'boot']) {
      assert.ok(!s.includes(v), 'ROW_VALUE_IN_RECEIPT: ' + v)
    }
  } finally {
    closeDb(h)
  }
})

test('助手：N 维护窗口只接受固定行 updatedAt 同单位严格递增且落在 [t0,t1]（含精确边界，不整秒放宽）', () => {
  const win = { t0: T0, t1: T1 }
  const setTs = (v) => (db) => db.prepare('UPDATE AnalysisWorkflowProfile SET updatedAt = ? WHERE id = ?').run(v, 'p1')
  const mid = runWin(setTs(iso(T0 + 1000)), 'maintenance', win)
  assert.equal(mid.ok, true)
  assert.equal(mid.value.changed, true)
  assert.deepEqual(mid.value.diffTables, [{ table: 'AnalysisWorkflowProfile', columns: ['updatedAt'] }])
  assert.equal(mid.value.allowed, true)
  assert.equal(runWin(setTs(iso(T0)), 'maintenance', win).ok, true)
  assert.equal(runWin(setTs(iso(T1)), 'maintenance', win).ok, true)
  // 前后都是整数毫秒（Prisma 整数毫秒形态）时，向前且落窗内才接受
  const msSetup = (db) => db.exec('UPDATE AnalysisWorkflowProfile SET updatedAt = ' + (T0 - 1000) + " WHERE id = 'p1'")
  assert.equal(runWin(setTs(T0 + 1000), 'maintenance', win, msSetup).ok, true)
  // 原值原样写回＝本段零差异，按设计接受
  const same = runWin(setTs('2026-01-01T00:00:00.000Z'), 'maintenance', win)
  assert.equal(same.ok, true)
  assert.equal(same.value.changed, false)
  assert.deepEqual(same.value.diffTables, [])
  const secSetup = (db) => db.exec("UPDATE AnalysisWorkflowProfile SET updatedAt = 1767225600 WHERE id = 'p1'")
  const lateSetup = (db) => db.exec("UPDATE AnalysisWorkflowProfile SET updatedAt = '" + iso(T1 + 1000) + "' WHERE id = 'p1'")
  const cases = [
    ['window', setTs(iso(T0 - 1)), undefined],
    ['window', setTs(iso(T0 - 500)), undefined],
    ['window', setTs(iso(T1 + 1)), undefined],
    ['unit', setTs(T0 + 1000), undefined],
    ['unit', setTs(1767225600000), undefined],
    ['timestamp', setTs('2026-02-01 00:00:01'), undefined],
    ['timestamp', setTs(T0 + 0.5), undefined],
    ['timestamp', setTs(1767225599000), secSetup],
    ['order', setTs(iso(T0 + 1000)), lateSetup],
  ]
  for (const [stage, mutate, setup] of cases) {
    const r = runWin(mutate, 'maintenance', win, setup)
    assert.equal(r.ok, false, 'SHOULD_REFUSE: ' + stage)
    assert.equal(String(r.error.message),
      'E48_DB_WINDOW_REFUSED: seg:' + stage + ':AnalysisWorkflowProfile.updatedAt')
  }
})

test('助手：同键异参、固定行身份（前后歧义/缺失/串换/非激活/空 id/重复 id）与多单元差异一律拒绝', () => {
  const win = { t0: T0, t1: T1 }
  const bump = (id) => (db) => db.prepare('UPDATE AnalysisWorkflowProfile SET updatedAt = ? WHERE id = ?').run(iso(T0 + 1000), id)
  const addDup = (db) => db.exec("INSERT INTO AnalysisWorkflowProfile VALUES ('p3','default','alipay_complete_research','1.6.0',1,'2026-01-01T00:00:00.000Z',1,'dup')")
  const expect = (r, msg) => {
    assert.equal(r.ok, false, 'SHOULD_REFUSE: ' + msg)
    assert.equal(String(r.error.message), msg)
  }
  // 同键异参：固定行上改非 updatedAt 列
  expect(runWin((db) => db.prepare('UPDATE AnalysisWorkflowProfile SET note = ? WHERE id = ?').run('changed', 'p1'), 'maintenance', win),
    'E48_DB_WINDOW_REFUSED: seg:maintenance:AnalysisWorkflowProfile.note')
  // 固定行上同时改两列
  expect(runWin((db) => db.prepare('UPDATE AnalysisWorkflowProfile SET updatedAt = ?, note = ? WHERE id = ?').run(iso(T0 + 1000), 'x', 'p1'), 'maintenance', win),
    'E48_DB_WINDOW_REFUSED: seg:maintenance:AnalysisWorkflowProfile.note')
  // 其它行的同名列
  expect(runWin(bump('p2'), 'maintenance', win),
    'E48_DB_WINDOW_REFUSED: seg:maintenance:AnalysisWorkflowProfile.updatedAt')
  // 同列两行
  expect(runWin((db) => { bump('p1')(db); bump('p2')(db) }, 'maintenance', win),
    'E48_DB_WINDOW_REFUSED: seg:maintenance:multi-cell')
  // 段内新增同身份行：前后均核身份 → 歧义（不再按 rowcount 放行到别处）
  expect(runWin(addDup, 'maintenance', win), 'E48_DB_WINDOW_REFUSED: seg:fixed-row:ambiguous')
  // 段内把固定行停用：后快照身份缺失
  expect(runWin((db) => db.exec("UPDATE AnalysisWorkflowProfile SET isActive = 0 WHERE id = 'p1'"), 'maintenance', win),
    'E48_DB_WINDOW_REFUSED: seg:fixed-row:missing')
  // 段前已存在同身份行：改与不改都拒绝
  expect(runWin(bump('p1'), 'maintenance', win, addDup), 'E48_DB_WINDOW_REFUSED: seg:fixed-row:ambiguous')
  expect(runWin(() => {}, 'maintenance', win, addDup), 'E48_DB_WINDOW_REFUSED: seg:fixed-row:ambiguous')
  // 段前串换 userId / profileVersion（跨字段字符串匹配会误放行）
  expect(runWin(bump('p1'), 'maintenance', win, (db) => db.exec("UPDATE AnalysisWorkflowProfile SET userId = '1.6.0', profileVersion = 'default' WHERE id = 'p1'")),
    'E48_DB_WINDOW_REFUSED: seg:fixed-row:missing')
  // 段前非激活
  expect(runWin(bump('p1'), 'maintenance', win, (db) => db.exec("UPDATE AnalysisWorkflowProfile SET isActive = 0 WHERE id = 'p1'")),
    'E48_DB_WINDOW_REFUSED: seg:fixed-row:missing')
  // 段前 id 为空
  expect(runWin(bump('p1'), 'maintenance', win, (db) => db.exec("UPDATE AnalysisWorkflowProfile SET id = '' WHERE id = 'p1'")),
    'E48_DB_WINDOW_REFUSED: seg:fixed-row:id-empty')
  // 段前 id 重复
  expect(runWin(bump('p1'), 'maintenance', win, (db) => db.exec("INSERT INTO AnalysisWorkflowProfile VALUES ('p1','other','other_profile','1.0.0',1,'2026-01-01T00:00:00.000Z',7,'dup')")),
    'E48_DB_WINDOW_REFUSED: seg:fixed-row:id-duplicate')
  // 段前就没有固定行
  expect(runWin(() => {}, 'maintenance', win, (db) => db.exec("DELETE FROM AnalysisWorkflowProfile WHERE id = 'p1'")),
    'E48_DB_WINDOW_REFUSED: seg:fixed-row:missing')
})

test('助手：行数、金额、其它字段、结构与表集合变化一律拒绝', () => {
  const cases = [
    ['rowcount', (db) => db.exec("INSERT INTO Trade VALUES ('t2',7,'2026-01-01T00:00:00.000Z')")],
    ['amount', (db) => db.exec("UPDATE Trade SET amount = 43 WHERE id = 't1'")],
    ['structure', (db) => db.exec('ALTER TABLE Trade ADD COLUMN extra TEXT')],
    ['table-set', (db) => db.exec('CREATE TABLE Extra (id TEXT PRIMARY KEY)')],
    ['sqlite-sequence', (db) => db.exec("UPDATE sqlite_sequence SET seq = seq + 1 WHERE name = 'Log'")],
  ]
  for (const [name, mutate] of cases) {
    for (const mode of ['strict', 'maintenance']) {
      const r = runWin(mutate, mode, { t0: T0, t1: T1 })
      assert.equal(r.ok, false, name + ':' + mode)
      assert.match(String(r.error.message), /E48_DB_WINDOW_REFUSED/)
    }
  }
})

test('助手：C 窗口严格模式连允许的维护单元也拒绝', () => {
  const r = runWin((db) => db.prepare('UPDATE AnalysisWorkflowProfile SET updatedAt = ? WHERE id = ?').run(iso(T0 + 1000), 'p1'), 'strict', undefined)
  assert.equal(r.ok, false)
  assert.match(String(r.error.message), /E48_DB_WINDOW_REFUSED: seg:strict:AnalysisWorkflowProfile.updatedAt/)
})

test('助手：自比、重复标签、缺快照与未知模式拒绝', () => {
  const h = mkDb()
  try {
    const w = mkWin(h.path)
    w.capture('a')
    assert.throws(() => w.verify('seg', 'strict', 'a', 'a'), /self-compare/)
    assert.throws(() => w.capture('a'), /duplicate/)
    assert.throws(() => w.verify('seg', 'strict', 'a', 'nope'), /after-missing/)
    assert.throws(() => w.verify('seg', 'weird', 'a', 'a'), /verify:mode/)
  } finally {
    closeDb(h)
  }
})

test('助手：拒绝先打仅字段与阶段诊断且不吞错', () => {
  const r = runWin((db) => db.exec("INSERT INTO Trade VALUES ('t2',7,'2026-01-01T00:00:00.000Z')"), 'strict', undefined)
  assert.equal(r.ok, false)
  assert.equal(r.lines.length, 1)
  const diag = JSON.parse(r.lines[0].slice('E48_DB_WINDOW_DIAG '.length))
  assert.deepEqual(Object.keys(diag).sort(), ['field', 'segment', 'stage'])
  assert.equal(diag.segment, 'seg')
  assert.equal(diag.stage, 'strict')
  assert.equal(diag.field, 'Trade.(rowcount)')
  assert.ok(!r.lines[0].includes('t2'))
  assert.ok(!r.lines[0].includes('alipay_complete_research'))
})

test('助手：依赖必须齐全，路径字符串不得当连接传入（每条拒绝先打仅字段与阶段诊断）', () => {
  const h = mkDb()
  try {
    const cases = [
      [{ db: h.path, createHash: createHash }, 'E48_DB_WINDOW_REFUSED: init:deps:DatabaseSync'],
      [{ DatabaseSync: DatabaseSync, createHash: createHash }, 'E48_DB_WINDOW_REFUSED: init:deps:APP_DB'],
      [{ DatabaseSync: DatabaseSync, APP_DB: h.path }, 'E48_DB_WINDOW_REFUSED: init:deps:createHash'],
      [{ DatabaseSync: DatabaseSync, APP_DB: '', createHash: createHash }, 'E48_DB_WINDOW_REFUSED: init:deps:APP_DB'],
    ]
    for (const [deps, msg] of cases) {
      const got = withLog(() => e48DbWindows(deps))
      assert.equal(got.ok, false, 'SHOULD_REFUSE: ' + msg)
      assert.equal(String(got.error.message), msg)
      assert.equal(got.lines.length, 1)
      const diag = JSON.parse(got.lines[0].slice('E48_DB_WINDOW_DIAG '.length))
      assert.deepEqual(Object.keys(diag).sort(), ['field', 'segment', 'stage'])
      assert.equal(diag.segment, 'init')
      assert.equal(diag.stage, 'deps')
    }
  } finally {
    closeDb(h)
  }
})

// —— 历史修订版失败退 N 驱动（新增；原测试一字未改）——
const HIST_DRIVER = DRIVER
  .split("phase: 'e48-b107-control-ncrc'").join("phase: 'e48-hist-control-ncrc'")
  .split("console.log('E48_B107_CONTROL ' + JSON.stringify(receipt))")
  .join("console.log('E48_HIST_CONTROL ' + JSON.stringify(receipt))")
const HIST_WORK = process.env.E48_HIST_WORK
const HIST_SKIP = HIST_WORK ? false : '真实装配提供 E48_HIST_WORK 后实跑'
const NOWHERE = '/nonexistent-history-return-work'
const HIST_OLD_MARKERS = ['e48-b107-control-ncrc', 'E48_B107_CONTROL', "phase: 'e48-return-n'", 'E48_RETURN_N']
const histDriver = () => import('../controller/return-driver.mjs').then((m) => m.withHistoryReturnDriver)

test('历史夹具自检：HIST 身份恰好一次，旧 B107 标记一次不留，其余锚点不变', () => {
  assert.equal(count(HIST_DRIVER, 'e48-hist-control-ncrc'), 1)
  assert.equal(count(HIST_DRIVER, 'E48_HIST_CONTROL'), 1)
  for (const marker of HIST_OLD_MARKERS) assert.equal(count(HIST_DRIVER, marker), 0, marker)
  for (const anchor of ANCHORS) {
    if (anchor.includes('e48-b107-control-ncrc') || anchor.includes('E48_B107_CONTROL')) continue
    assert.equal(count(HIST_DRIVER, anchor), 1, 'HIST_FIXTURE_ANCHOR: ' + anchor)
  }
})

test('历史闸门：只接受三参，缺参、多参、注入函数与非 JSON 清单一律先于复算拒绝', async () => {
  const withHistoryReturnDriver = await histDriver()
  const manifest = { kib: 1 }
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE), /HISTORY_ARGS/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER), /HISTORY_ARGS/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, manifest, { kib: 1 }), /HISTORY_ARGS/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, manifest, undefined), /HISTORY_ARGS/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, () => ({})), /INJECTED_FUNCTION/)
  await assert.rejects(() => withHistoryReturnDriver(() => HIST_DRIVER, NOWHERE, manifest), /INJECTED_FUNCTION/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, () => NOWHERE, manifest), /INJECTED_FUNCTION/)
  await assert.rejects(() => withHistoryReturnDriver(42, NOWHERE, manifest), /HISTORY_TEXT/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, '', manifest), /HISTORY_WORK/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, 42, manifest), /HISTORY_WORK/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, null), /HISTORY_MANIFEST/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, [manifest]), /HISTORY_MANIFEST/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, { ...manifest, inject: () => 1 }), /MANIFEST_NOT_JSON/)
})

test('历史身份隔离：只认 HIST 输入，旧 B107、旧 return-n 与已生成的 HIST 输出一律拒绝，新旧不得混用', async () => {
  const withHistoryReturnDriver = await histDriver()
  const manifest = { kib: 1 }
  await assert.rejects(() => withHistoryReturnDriver(DRIVER, NOWHERE, manifest), /IDENTITY_MIXED/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER + NL + "phase: 'e48-b107-control-ncrc'", NOWHERE, manifest), /IDENTITY_MIXED/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER + NL + "console.log('E48_B107_CONTROL ' + JSON.stringify(receipt))", NOWHERE, manifest), /IDENTITY_MIXED/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER.replace("phase: 'e48-hist-control-ncrc'", "phase: 'e48-return-n'"), NOWHERE, manifest), /IDENTITY_MIXED/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER.replace("phase: 'e48-hist-control-ncrc'", "phase: 'e48-hist-return-n'"), NOWHERE, manifest), /IDENTITY_MIXED/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER.replace("phase: 'e48-hist-control-ncrc'", "phase: 'x'"), NOWHERE, manifest), /HIST_IDENTITY/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER.replace("console.log('E48_HIST_CONTROL ' + JSON.stringify(receipt))", "console.log('E48_X ' + JSON.stringify(receipt))"), NOWHERE, manifest), /HIST_IDENTITY/)
})

test('可行：真实重算清单驱动生成，签名与旧版隔离，预算与首段移动数来自重算', { skip: HIST_SKIP }, async () => {
  const withHistoryReturnDriver = await histDriver()
  const { buildHistoryPlan } = await import('../release/bplus/candidate-plan.mjs')
  const plan = await buildHistoryPlan(HIST_WORK)
  const out = await withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, plan.manifest)
  assert.equal(syntaxError(out), null)
  assert.ok(out.length > HIST_DRIVER.length, 'GENERATED_EMPTY')
  assert.equal(count(out, "phase: 'e48-hist-return-n'"), 1)
  assert.equal(count(out, "console.log('E48_HIST_RETURN_N ' + JSON.stringify(receipt))"), 1)
  for (const marker of HIST_OLD_MARKERS) assert.equal(count(out, marker), 0, 'OLD_MARKER: ' + marker)
  assert.equal(count(out, 'e48-hist-control-ncrc'), 0)
  assert.equal(count(out, 'E48_HIST_CONTROL'), 0)
  const line = out.split(NL).map((l) => l.trim()).find((l) => l.startsWith('const manifest = { budget: '))
  assert.ok(line, 'MANIFEST_LINE')
  const matched = line.match(/^const manifest = \{ budget: (\{.*\}), kib: (\d+) \}$/)
  assert.ok(matched, 'MANIFEST_SHAPE')
  assert.deepEqual(JSON.parse(matched[1]), plan.budget)
  assert.equal(Number(matched[2]), plan.budget.kib)
  assert.equal(count(out, "assert.equal(first.moved, " + plan.budget.moves[0] + ", 'MOVED')"), 1)
  if (plan.budget.moves[0] !== 575) assert.equal(count(out, "assert.equal(first.moved, 575, 'MOVED')"), 0, 'FIXED_575')
  if (plan.budget.moves[0] !== 574) assert.equal(count(out, "assert.equal(first.moved, 574, 'MOVED')"), 0, 'GUESSED_574')
})

test('清单不符严格拒绝：整体深比，浅层相同而深层改动也必须拒绝', { skip: HIST_SKIP }, async () => {
  const withHistoryReturnDriver = await histDriver()
  const { buildHistoryPlan } = await import('../release/bplus/candidate-plan.mjs')
  const plan = await buildHistoryPlan(HIST_WORK)
  const shallow = JSON.parse(JSON.stringify(plan.manifest))
  shallow.budget.kib += 1
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, shallow), /HISTORY_MANIFEST/)
  const deep = JSON.parse(JSON.stringify(plan.manifest))
  deep.contract.rows.sha256 = '0'.repeat(64)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, deep), /HISTORY_MANIFEST/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, {}), /HISTORY_MANIFEST/)
})

// —— HIST 写门准入定位快照（新增；原测试一字未改）——
const ADMISSION_LABEL = 'E48_HIST_ADMISSION'
const ADMISSION_ANCHOR_START = 'const command = await restartOnce(cookie, version)'
const ADMISSION_ANCHOR_SETTLE = 'const done = await settle(cookie, command.body.commandId)'
const ADMISSION_START_VARIANTS = [ADMISSION_ANCHOR_START, 'const command = await restartOnce(cookie,version)']
const ADMISSION_SETTLE_VARIANTS = [ADMISSION_ANCHOR_SETTLE, 'const done = await settle(cookie,command.body.commandId)']
const ADMISSION_EMIT = 'console.log("' + ADMISSION_LABEL + ' " + JSON.stringify(e48Adm))'
const MODULE_URL = new URL('../controller/return-driver.mjs', import.meta.url)
const moduleSource = () => readFileSync(MODULE_URL, 'utf8')

test('原 B107 产物逐字节不变：准入快照只走 HIST', () => {
  const out = generate()
  assert.equal(createHash('sha256').update(out).digest('hex'),
    '2e1e417e1e6968f312189496d6964b9759815bdd8e7dc3c63ceab3ab2fb1beee', 'B107_BYTES')
  for (const trace of ['E48_HIST_ADMISSION', 'e48Adm', 'ADMISSION_']) {
    assert.equal(count(out, trace), 0, 'B107_TOUCHED: ' + trace)
  }
})

test('HIST、CAP137、CAP144、CAP151、CAP175、CAP185、CAP242 仅有具名入口，共用准入注入且限定 startVersion 体内', async () => {
  const src = moduleSource()
  assert.deepEqual(Object.keys(await import('./return-driver.mjs')).sort(), [
    'e48DbWindows', 'withCaptureReturnDriver', 'withCaptureRowReturnDriver', 'withChannelReturnDriver', 'withHistoryReturnDriver', 'withReanchorReturnDriver', 'withReturnDriver', 'withSleeveReturnDriver', 'withTransitionReturnDriver',
  ])
  assert.ok(src.includes('export function withReturnDriver(text, budget)'))
  assert.ok(src.includes('export async function withHistoryReturnDriver(text, work, expectedManifest, custodyId)'))
  assert.ok(src.includes('export async function withCaptureReturnDriver(text, work, expectedManifest, custodyId)'))
  assert.ok(src.includes('export async function withCaptureRowReturnDriver(text, work, expectedManifest, custodyId)'))
  assert.ok(src.includes('export async function withChannelReturnDriver(text, work, expectedManifest, custodyId)'))
  assert.ok(src.includes('export async function withSleeveReturnDriver(text, work, expectedManifest, custodyId)'))
  assert.ok(src.includes('export async function withReanchorReturnDriver(text, work, expectedManifest, custodyId)'))
  assert.ok(src.includes('export async function withTransitionReturnDriver(text, work, expectedManifest, custodyId)'))
  assert.ok(src.includes('export { e48DbWindows }'))
  assert.equal(count(src, 'admission: true'), 1, 'ADMISSION_ONLY_VERIFIED')
  const b107 = src.slice(src.indexOf('export function withReturnDriver'),
    src.indexOf('export async function withHistoryReturnDriver'))
  assert.equal(count(b107, 'admission'), 0, 'B107_MUST_NOT_PASS_ADMISSION')
  assert.ok(src.includes('if (admission === true)'))
  for (const token of ['ADMISSION_REGION_SIG', 'ADMISSION_START_VARIANTS', 'ADMISSION_SETTLE_VARIANTS',
    'ADMISSION_ORDER', 'ADMISSION_OUTSIDE_START_VERSION']) {
    assert.ok(src.includes(token), 'STATIC_TOKEN: ' + token)
  }
})

const histPlan = async () => {
  const { buildHistoryPlan } = await import('../release/bplus/candidate-plan.mjs')
  return buildHistoryPlan(HIST_WORK)
}
const histOut = async (text = HIST_DRIVER) => {
  const withHistoryReturnDriver = await histDriver()
  const plan = await histPlan()
  return withHistoryReturnDriver(text, HIST_WORK, plan.manifest)
}
// 从成品里按阶段取出注入块：外层 try 到外层 catch，锚点与缩进均不参与定位。
const blockOf = (out, stage) => {
  const lines = out.split(NL)
  const at = lines.findIndex((l) => l.trim() === 'const e48AdmStage = "' + stage + '"')
  assert.ok(at >= 0, 'STAGE_NOT_FOUND: ' + stage)
  let from = at
  while (from >= 0 && lines[from].trim() !== 'try {') from -= 1
  assert.ok(from >= 0, 'OUTER_TRY_NOT_FOUND: ' + stage)
  const emit = lines.findIndex((l, i) => i > at && l.trim() === ADMISSION_EMIT)
  assert.ok(emit > at, 'EMIT_NOT_FOUND: ' + stage)
  assert.equal(lines[emit + 1].trim(), '}', 'BLOCK_CLOSE: ' + stage)
  assert.equal(lines[emit + 2].trim(), '} catch (e) {}', 'OUTER_CATCH: ' + stage)
  return lines.slice(from, emit + 3).join(NL)
}
const runBlock = (block, env) => {
  const names = Object.keys(env)
  const logs = []
  const fake = { log: (...args) => { logs.push(args.join(' ')) } }
  const fn = new Function(...names, 'console', block)
  let threw = null
  try { fn(...names.map((n) => env[n]), fake) } catch (e) { threw = e }
  return { logs: logs, threw: threw }
}

const svRegion = (out, nextSig) => {
  const from = out.indexOf('async function startVersion(cookie, version, leg, restored = null) {')
  const to = out.indexOf(nextSig)
  assert.ok(from >= 0 && to > from, 'SV_REGION: ' + nextSig)
  return out.slice(from, to)
}
const REAL_TAIL = [
  'async function stopVersion(cookie, label) {',
  '  const command = await restartOnce(cookie, label)',
  '  const done = await settle(cookie, command.body.commandId)',
  '  return { label: label, commandId: done.body.commandId }',
  '}',
].join(NL)
const realDriver = () => HIST_DRIVER
  .split('  ' + ADMISSION_ANCHOR_START)
  .join('  const command = await restartOnce(cookie,version)' + NL +
    '  assert.equal(command.status, 202, JSON.stringify(command.body))') + NL + REAL_TAIL

test('历史准入注入：两锚点各一次、前置先于 restartOnce、后置后于 settle，且只读、只在 N 上发', { skip: HIST_SKIP }, async () => {
  const out = await histOut()
  assert.equal(syntaxError(out), null)
  assert.equal(count(out, ADMISSION_ANCHOR_START), 1)
  assert.equal(count(out, ADMISSION_ANCHOR_SETTLE), 1)
  assert.equal(count(out, ADMISSION_EMIT), 2)
  assert.equal(count(out, 'const e48AdmStage = "pre"'), 1)
  assert.equal(count(out, 'const e48AdmStage = "post"'), 1)
  assert.ok(out.indexOf('const e48AdmStage = "pre"') < out.indexOf(ADMISSION_ANCHOR_START), 'PRE_BEFORE_RESTART')
  assert.ok(out.indexOf(ADMISSION_ANCHOR_SETTLE) < out.indexOf('const e48AdmStage = "post"'), 'POST_AFTER_SETTLE')
  assert.equal(count(out, 'if (version === "N") {'), 1)
  assert.equal(count(out, 'if (version === "N" && !e48AdmOk) {'), 1)
  assert.equal(count(out, '  ' + ADMISSION_ANCHOR_START), 1, 'START_INDENT_KEPT')
  assert.equal(count(out, '  ' + ADMISSION_ANCHOR_SETTLE), 1, 'SETTLE_INDENT_KEPT')
  assert.equal(count(svRegion(out, 'async function diagnose() {'), ADMISSION_EMIT), 2, 'EMIT_IN_START_VERSION')
  assert.equal(count(out.slice(out.indexOf('async function diagnose() {')), ADMISSION_EMIT), 0, 'EMIT_OUTSIDE')
  for (const block of [blockOf(out, 'pre'), blockOf(out, 'post')]) {
    for (const forbidden of ['await', 'setTimeout', 'setInterval', 'unlink', 'writeFile', 'mkdir',
      'rmSync', 'chmod', 'rename', 'exec', 'spawn', 'kill', 'release', 'acquire', 'retry',
      'while (', 'process.exit']) {
      assert.equal(count(block, forbidden), 0, 'NOT_READ_ONLY: ' + forbidden)
    }
    for (const helper of ['typeof gateState === "function"', 'typeof writerRecord === "function"',
      'typeof backendProcesses === "function"', 'typeof backendPort === "function"',
      'typeof pidRecords === "function"',
      'fs.existsSync("/etc/fams/paused-batch1-approved.d/legacy-task-exit.json")',
      'APP_BACKEND + "/prisma/dev.db"']) {
      assert.equal(count(block, helper), 1, 'PROBE_MISSING: ' + helper)
    }
    for (const marker of [...HIST_OLD_MARKERS, 'E48_HIST_CONTROL', 'e48-hist-control-ncrc',
      "phase: 'e48-hist-return-n'", 'E48_HIST_RETURN_N', 'E48_PRESTART', 'returnNPath',
      'target.budget', 'evidence.observer.probes', 'const manifest = { budget: ',
      ADMISSION_ANCHOR_START, ADMISSION_ANCHOR_SETTLE]) {
      assert.equal(count(block, marker), 0, 'MARKER_POLLUTION: ' + marker)
    }
  }
})

test('历史准入降级：夹具无助手、助手全抛错都不得抛出也不得掩盖主错，仍只打一行', { skip: HIST_SKIP }, async () => {
  const out = await histOut()
  const blocks = [['pre', blockOf(out, 'pre')], ['post', blockOf(out, 'post')]]
  const bare = { version: 'N', leg: 'initial', restored: null,
    done: { body: { status: 'failed' } }, command: { body: { pid: 4242 } } }
  const boom = () => { throw new Error('boom') }
  const hostile = { ...bare, gateState: boom, backendProcesses: boom, writerRecord: boom,
    pidRecords: boom, backendPort: boom, fs: { existsSync: boom },
    APP_DB: '/srv/x/prisma/dev.db', APP_BACKEND: '/srv/x' }
  for (const [name, env] of [['BARE', bare], ['HOSTILE', hostile]]) {
    for (const [stage, block] of blocks) {
      const r = runBlock(block, env)
      assert.equal(r.threw, null, name + ':' + stage + ':MUST_NOT_THROW')
      assert.equal(r.logs.length, 1, name + ':' + stage + ':SINGLE_LINE')
      assert.ok(r.logs[0].startsWith(ADMISSION_LABEL + ' '), name + ':' + stage + ':LABEL')
      assert.equal(r.logs[0].split(NL).length, 1, name + ':' + stage + ':ONE_LINE')
      JSON.parse(r.logs[0].slice(ADMISSION_LABEL.length + 1))
    }
  }
  const okEnv = { ...bare, done: { body: { status: 'succeeded', effects: { backend: { pid: 4242 } } } } }
  assert.equal(runBlock(blocks[1][1], okEnv).logs.length, 0, 'SUCCESS_N_MUST_BE_SILENT')
  // 成功只看 status：非 succeeded 时即便已有后端 pid 也照采
  const pidOnly = { ...bare, done: { body: { status: 'failed', effects: { backend: { pid: 4242 } } } } }
  assert.equal(runBlock(blocks[1][1], pidOnly).logs.length, 1, 'PID_IS_NOT_SUCCESS')
  // 探针失败：未核实存活一律 null，不得假装不存活
  const unprobed = runBlock(blocks[1][1], { ...hostile,
    writerRecord: () => ({ present: true, record: { pid: 4242 } }),
    pidRecords: () => ({ backend: { pid: '4242' } }),
    command: { body: { pid: 4242 } },
    done: { body: { status: 'failed', effects: { backend: { pid: 4242 } } } } })
  assert.equal(unprobed.logs.length, 1, 'UNPROBED_SINGLE_LINE')
  const unprobedSnap = JSON.parse(unprobed.logs[0].slice(ADMISSION_LABEL.length + 1))
  assert.equal(unprobedSnap.procCount, null, 'PROBE_FAILED_COUNT')
  for (const key of ['lockPidLive', 'regPidLive', 'cmdPidLive', 'effPidLive']) {
    assert.equal(unprobedSnap[key], null, 'UNVERIFIED_ALIVE_MUST_BE_NULL: ' + key)
  }
  for (const [stage, block] of blocks) {
    assert.equal(runBlock(block, { ...hostile, version: 'C' }).logs.length, 0, 'NON_N_MUST_BE_SILENT: ' + stage)
  }
})

test('历史准入防泄露：叶值只有布尔/数字/固定枚举/null，路径、nonce、账户与自由错误一律不落', { skip: HIST_SKIP }, async () => {
  const out = await histOut()
  const enums = new Set(['pre', 'post', 'other'])
  for (const name of ['e48AdmErr', 'e48AdmLegs', 'e48AdmStats']) {
    const raw = out.split('const ' + name + ' = ')[1].split(']')[0] + ']'
    for (const v of JSON.parse(raw)) enums.add(v)
  }
  const secrets = ['/srv/secret', 'acc-12345', 'NONCE-9f8e', 'alice@bank', 'permission denied', 'cmd-9f8e']
  const env = {
    version: 'N',
    leg: 'initial',
    restored: '/srv/secret/acc-12345/backend/dist',
    fs: { existsSync: () => true },
    APP_DB: '/srv/secret/acc-12345/prisma/dev.db',
    APP_BACKEND: '/srv/secret/acc-12345',
    gateState: () => ({ stat: { size: '4096', nlink: '2', ino: '987654' }, probe: { busy: true, known: true } }),
    backendProcesses: () => [{ pid: 4242, pgid: 4240, startTime: 1798454626427 },
      { pid: 5151, pgid: 5150, startTime: 1798454626428 }],
    writerRecord: () => ({ present: true, record: { pid: 4242, nonce: 'NONCE-9f8e' } }),
    pidRecords: () => ({ backend: { pid: '4242', identity: 'alice@bank' } }),
    backendPort: () => [{ port: 4000 }, { port: 4001 }],
    command: { body: { pid: 4242, commandId: 'cmd-9f8e' } },
    done: { body: { status: 'failed', error: 'writer_admission_busy',
      reason: { message: 'permission denied for alice@bank at /srv/secret' },
      effects: { backend: { pid: 5151 } } } },
  }
  const snaps = {}
  for (const stage of ['pre', 'post']) {
    const r = runBlock(blockOf(out, stage), env)
    assert.equal(r.threw, null, 'MUST_NOT_THROW: ' + stage)
    assert.equal(r.logs.length, 1, 'SINGLE_LINE: ' + stage)
    const line = r.logs[0]
    assert.equal(line.split(NL).length, 1, 'ONE_LINE: ' + stage)
    for (const s of secrets) assert.ok(!line.includes(s), 'LEAK: ' + stage + ':' + s)
    const snap = JSON.parse(line.slice(ADMISSION_LABEL.length + 1))
    assert.equal(snap.stage, stage)
    snaps[stage] = snap
    for (const [key, value] of Object.entries(snap)) {
      if (value === null) continue
      const t = typeof value
      if (t === 'boolean') continue
      if (t === 'number') { assert.ok(Number.isFinite(value), 'NON_FINITE: ' + key); continue }
      assert.equal(t, 'string', 'LEAF_TYPE: ' + key)
      assert.ok(enums.has(value), 'FREE_TEXT: ' + key + '=' + value)
    }
  }
  const post = snaps.post
  assert.equal(post.gatePresent, true)
  assert.equal(post.gateSize, 4096)
  assert.equal(post.gateNlink, 2)
  assert.equal(post.gateBusy, true)
  assert.equal(post.gateKnown, true)
  assert.equal(post.gateError, null)
  assert.equal(post.closed, true)
  assert.equal(post.dbMatches, true)
  assert.equal(post.procCount, 2)
  assert.equal(post.ports, 2)
  assert.equal(post.portsError, null)
  assert.equal(post.lockPresent, true)
  assert.equal(post.lockPid, 4242)
  assert.equal(post.lockPidLive, true)
  assert.equal(post.regPresent, true)
  assert.equal(post.regPid, 4242)
  assert.equal(post.regPidLive, true)
  assert.equal(post.regMatchesLock, true)
  assert.equal(post.cmdPid, 4242)
  assert.equal(post.cmdPidLive, true)
  assert.equal(post.effPid, 5151)
  assert.equal(post.effPidLive, true)
  assert.equal(post.regMatchesCmd, true)
  assert.equal(post.status, 'failed')
  assert.equal(post.code, 'writer_admission_busy')
  assert.equal(post.codeHits, 1)
  assert.equal(post.restored, true)
  assert.equal(post.leg, 'initial')
  assert.equal(snaps.pre.cmdPid, undefined)
  assert.equal(snaps.pre.status, undefined)
  // 门探测异常白名单：三个写者准入码原样保留，未知归 other，自由文本不落
  const preBlock = blockOf(out, 'pre')
  for (const code of ['WRITER_ADMISSION_UNSAFE', 'WRITER_ADMISSION_CONFLICT', 'WRITER_ADMISSION_UNKNOWN']) {
    const s = JSON.parse(runBlock(preBlock, { ...env, gateState: () => ({ stat: null, probe: { error: code } }) })
      .logs[0].slice(ADMISSION_LABEL.length + 1))
    assert.equal(s.gateError, code, 'WHITELIST: ' + code)
    assert.equal(s.gatePresent, false)
    assert.equal(s.gateBusy, null)
    assert.equal(s.gateKnown, null)
  }
  const unknown = runBlock(preBlock, { ...env, gateState: () => ({ stat: null, probe: { error: 'SOMETHING_ELSE' } }) })
  assert.equal(JSON.parse(unknown.logs[0].slice(ADMISSION_LABEL.length + 1)).gateError, 'other')
  assert.ok(!unknown.logs[0].includes('SOMETHING_ELSE'), 'UNKNOWN_CODE_LEAK')
})

test('历史准入锚点：只在 startVersion 体内认唯一一对，缺/重严格拒绝，函数体外同形行不计数', { skip: HIST_SKIP }, async () => {
  const withHistoryReturnDriver = await histDriver()
  const plan = await histPlan()
  const real = realDriver()
  const dropFirst = (text, needle, to) => {
    const i = text.indexOf(needle)
    return text.slice(0, i) + to + text.slice(i + needle.length)
  }
  const dupFirst = (text, needle) => {
    const i = text.indexOf(needle)
    return text.slice(0, i) + needle + NL + '  ' + needle + text.slice(i + needle.length)
  }
  const cases = [
    [HIST_DRIVER.split(ADMISSION_ANCHOR_START).join('const command = await restartOnce(cookie)'), 'restartOnce'],
    [HIST_DRIVER.split(ADMISSION_ANCHOR_SETTLE).join('const done = await settle(cookie, command.body.id)'), 'settle'],
    [dupFirst(HIST_DRIVER, ADMISSION_ANCHOR_START), 'restartOnce'],
    [dupFirst(HIST_DRIVER, ADMISSION_ANCHOR_SETTLE), 'settle'],
    [dropFirst(real, ADMISSION_ANCHOR_SETTLE, 'const done = await settle(cookie, command.body.id)'), 'settle'],
    [dupFirst(real, 'const command = await restartOnce(cookie,version)'), 'restartOnce'],
  ]
  for (const [text, token] of cases) {
    await assert.rejects(() => withHistoryReturnDriver(text, HIST_WORK, plan.manifest), (e) => {
      const m = String(e && e.message)
      return m.startsWith('ANCHOR_NOT_UNIQUE: ') && m.includes(token)
    })
  }
})

test('夹具与真实脚本差异：锚点按精确子串定位，改缩进后注入仍各一次且整块跟随缩进', { skip: HIST_SKIP }, async () => {
  const reindented = HIST_DRIVER
    .split('  ' + ADMISSION_ANCHOR_START).join('      ' + ADMISSION_ANCHOR_START)
    .split('  ' + ADMISSION_ANCHOR_SETTLE).join('      ' + ADMISSION_ANCHOR_SETTLE)
  assert.equal(count(reindented, ADMISSION_ANCHOR_START), 1)
  assert.equal(count(reindented, ADMISSION_ANCHOR_SETTLE), 1)
  const out = await histOut(reindented)
  assert.equal(syntaxError(out), null)
  assert.equal(count(out, ADMISSION_EMIT), 2)
  assert.equal(count(out, '      ' + ADMISSION_ANCHOR_START), 1, 'REINDENT_START')
  assert.equal(count(out, '      ' + ADMISSION_ANCHOR_SETTLE), 1, 'REINDENT_SETTLE')
  assert.equal(count(out, '      const e48AdmStage = "pre"'), 1, 'BLOCK_FOLLOWS_INDENT_PRE')
  assert.equal(count(out, '      const e48AdmStage = "post"'), 1, 'BLOCK_FOLLOWS_INDENT_POST')
})

test('真实形状对照：restartOnce 无空格、settle 前有断言行、stopVersion 内另有同形 settle 行', { skip: HIST_SKIP }, async () => {
  const real = realDriver()
  assert.equal(count(real, 'const command = await restartOnce(cookie,version)'), 1)
  assert.equal(count(real, ADMISSION_ANCHOR_START), 0)
  assert.equal(count(real, ADMISSION_ANCHOR_SETTLE), 2)
  const out = await histOut(real)
  assert.equal(syntaxError(out), null)
  assert.equal(count(out, ADMISSION_EMIT), 2)
  assert.equal(count(out, ADMISSION_ANCHOR_SETTLE), 2, 'STOPVERSION_SETTLE_KEPT')
  assert.equal(count(out, 'const command = await restartOnce(cookie,version)'), 1, 'NOSPACE_ANCHOR_KEPT')
  assert.equal(count(svRegion(out, 'async function stopVersion(cookie, label) {'), ADMISSION_EMIT), 2, 'EMIT_IN_START_VERSION')
  const rest = out.slice(out.indexOf('async function stopVersion(cookie, label) {'))
  assert.equal(count(rest, ADMISSION_EMIT), 0, 'STOPVERSION_UNTOUCHED')
  assert.equal(count(rest, 'e48Adm'), 0, 'STOPVERSION_NO_INJECT')
  assert.ok(out.indexOf('const e48AdmStage = "pre"') <
    out.indexOf('const command = await restartOnce(cookie,version)'), 'PRE_BEFORE_RESTART')
  assert.ok(out.indexOf(ADMISSION_ANCHOR_SETTLE) < out.indexOf('const e48AdmStage = "post"'), 'POST_AFTER_SETTLE')
})

// —— HIST 实际移动前的独占交锁（新增；原测试只把签名断言补上第四参）——
const BS = String.fromCharCode(92)
const CUSTODY_GATE = '/work/app/prisma/dev.db.gate'
const CUSTODY_CTIME = '1730000000000000000'
const CUSTODY_BOOT = { bootId: 'boot-2026-12-28', network: 'e48-net' }
const CUSTODY_BACKEND_PORT = 4000
const CUSTODY_CONTROLLER_PORT = 4011
const CUSTODY_SCHEMA = 'fams.lifecycle.coordination.v1'
const custodyProcess = () => ({ pid: 4242, startedAt: '2026-12-28T00:00:00.000Z' })
const custodyLiveRecs = () => ({
  backend: {
    pid: '4242',
    identity: {
      schemaVersion: CUSTODY_SCHEMA,
      side: 'backend',
      boot: { bootId: CUSTODY_BOOT.bootId, network: CUSTODY_BOOT.network },
      port: CUSTODY_BACKEND_PORT,
      process: custodyProcess(),
    },
  },
})
const custodyAlive = () => ({ info: custodyProcess(), members: [], listeners: [] })
const custodyLine = (src, name) => {
  const hits = src.split(NL).filter((l) => l.startsWith('const ' + name + ' = '))
  assert.equal(hits.length, 1, 'CUSTODY_CONST: ' + name)
  return hits[0].slice(('const ' + name + ' = ').length)
}
const custodyUnquote = (raw, why) => {
  let body = raw.trim()
  if (body.endsWith(',')) body = body.slice(0, -1)
  const q = body[0]
  assert.ok(q === "'" || q === '"', 'CUSTODY_QUOTE: ' + why + ' ' + raw)
  assert.equal(body[body.length - 1], q, 'CUSTODY_CLOSE: ' + why + ' ' + raw)
  const inner = body.slice(1, -1)
  assert.equal(inner.indexOf(q), -1, 'CUSTODY_INNER_QUOTE: ' + why)
  assert.equal(inner.indexOf(BS), -1, 'CUSTODY_ESCAPE: ' + why)
  return inner
}
const custodyConcat = (rhs, label) => {
  const parts = []
  let cur = ''
  let q = null
  for (let i = 0; i < rhs.length; i += 1) {
    const c = rhs[i]
    if (q !== null) {
      cur += c
      if (c === q) q = null
      continue
    }
    if (c === '"' || c === "'") {
      q = c
      cur += c
      continue
    }
    if (c === '+') {
      parts.push(cur.trim())
      cur = ''
      continue
    }
    cur += c
  }
  if (cur.trim().length > 0) parts.push(cur.trim())
  return parts.map((p) => (p === 'CUSTODY_LABEL' ? label : custodyUnquote(p, 'emit'))).join('')
}
const custodyArray = (src, name, emit) => {
  const lines = src.split(NL)
  const at = lines.indexOf('const ' + name + ' = [')
  assert.ok(at >= 0, 'CUSTODY_ARRAY: ' + name)
  const out = []
  let end = -1
  for (let i = at + 1; i < lines.length; i += 1) {
    if (lines[i] === ']') {
      end = i
      break
    }
    const body = lines[i].trim()
    if (body.length === 0) continue
    if (body.endsWith(' + CUSTODY_EMIT,')) {
      out.push(custodyUnquote(body.slice(0, body.length - ' + CUSTODY_EMIT,'.length), name) + emit)
      continue
    }
    out.push(custodyUnquote(body, name))
  }
  assert.ok(end > at, 'CUSTODY_ARRAY_END: ' + name)
  return out
}
const custodyParts = () => {
  const src = moduleSource()
  const label = custodyUnquote(custodyLine(src, 'CUSTODY_LABEL'), 'label')
  const emit = custodyConcat(custodyLine(src, 'CUSTODY_EMIT'), label)
  return {
    label: label,
    emit: emit,
    minBatch: custodyLine(src, 'CUSTODY_MIN_BATCH').trim(),
    state: custodyArray(src, 'CUSTODY_STATE', emit),
    setup: custodyArray(src, 'CUSTODY_SETUP', emit),
    early: custodyUnquote(custodyLine(src, 'CUSTODY_ANCHOR_EARLY'), 'early'),
    diagnose: custodyUnquote(custodyLine(src, 'CUSTODY_ANCHOR_DIAGNOSE'), 'diagnose'),
    anchors: ['CUSTODY_ANCHOR_MOUNT', 'CUSTODY_ANCHOR_FIRST', 'CUSTODY_ANCHOR_AGAIN']
      .map((n) => custodyUnquote(custodyLine(src, n), n)),
    wraps: ['CUSTODY_WRAP_MOUNT', 'CUSTODY_WRAP_FIRST', 'CUSTODY_WRAP_AGAIN']
      .map((n) => custodyUnquote(custodyLine(src, n), n)),
  }
}
const custodyEnv = (over) => {
  const cfg = Object.assign({
    pid: 4242,
    gate: CUSTODY_GATE,
    handle: { gatePath: CUSTODY_GATE, fd: 7, device: '2049', inode: '77123', ctimeNs: CUSTODY_CTIME },
    patch: null,
    nullHandle: false,
    stat: { dev: '2049', ino: '77123', nlink: '1', ctimeNs: CUSTODY_CTIME, file: true, link: false },
    held: { busy: true, known: true },
    own: { busy: false, known: true },
    seen: [4242],
    observe: null,
    boot: CUSTODY_BOOT,
    port: CUSTODY_BACKEND_PORT,
    procs: [],
    ports: [],
    writer: { present: false },
    recs: { backend: { pid: null, identity: null } },
    identity: null,
    lifecycle: [{ pid: 4242 }],
    verifyError: null,
    releaseError: null,
    acquireError: null,
  }, over || {})
  const calls = { acquire: 0, verify: 0, release: 0, lstat: 0, probe: 0, observe: 0 }
  const logs = []
  const env = {
    APP_DB: '/work/app/prisma/dev.db',
    BACKEND_PORT: cfg.port,
    receipt: { lifecycle: cfg.lifecycle },
    process: { pid: cfg.pid },
    gatePath: () => cfg.gate,
    fs: {
      lstatSync: (path, options) => {
        calls.lstat += 1
        if (cfg.stat === null) {
          if (options && options.throwIfNoEntry === false) return undefined
          throw new Error('ENOENT: ' + path)
        }
        return {
          dev: BigInt(cfg.stat.dev),
          ino: BigInt(cfg.stat.ino),
          nlink: BigInt(cfg.stat.nlink),
          ctimeNs: BigInt(cfg.stat.ctimeNs),
          isFile: () => cfg.stat.file,
          isSymbolicLink: () => cfg.stat.link,
        }
      },
    },
    probeGate: (db, cb) => {
      calls.probe += 1
      if (typeof cb === 'function') {
        for (const pid of cfg.seen) cb(pid)
        return cfg.own
      }
      return cfg.held
    },
    LIFECYCLE: { get boot() { return cfg.boot }, observe: () => { calls.observe += 1; return cfg.observe } },
    backendProcesses: () => cfg.procs,
    backendPort: () => cfg.ports,
    writerRecord: () => cfg.writer,
    pidRecords: () => cfg.recs,
    processIdentity: () => cfg.identity,
    acquireGate: () => {
      calls.acquire += 1
      if (cfg.acquireError !== null) throw cfg.acquireError
      if (cfg.nullHandle) return null
      return Object.assign({
        gatePath: cfg.handle.gatePath,
        fd: cfg.handle.fd,
        device: cfg.handle.device,
        inode: cfg.handle.inode,
        ctimeNs: cfg.handle.ctimeNs,
        verify: () => { calls.verify += 1; if (cfg.verifyError !== null) throw cfg.verifyError },
        release: () => { calls.release += 1; if (cfg.releaseError !== null) throw cfg.releaseError },
      }, cfg.patch || {})
    },
  }
  return { cfg: cfg, calls: calls, logs: logs, env: env }
}
const custodyBox = (parts, over) => {
  const box = custodyEnv(over)
  const names = Object.keys(box.env)
  const fake = { log: (...args) => { box.logs.push(args.join(' ')) } }
  const body = parts.state.join(NL) + NL + parts.setup.join(NL) + NL +
    'return { hold: e48Custody, bind: e48CustodyBind, state: () => ({ ref: e48CustodyRef, reg: e48CustodyReg, holds: e48CustodyHolds, first: e48CustodyFirst }) }'
  const api = new Function(...names, 'console', body)(...names.map((n) => box.env[n]), fake)
  return { cfg: box.cfg, calls: box.calls, logs: box.logs, hold: api.hold, bind: api.bind, state: api.state }
}
const custodyRefused = (site, stage, field) => (e) =>
  String(e && e.message) === 'E48_HIST_CUSTODY_REFUSED: ' + site + ':' + stage + ':' + field

test('原 B107 产物逐字节不变：交锁只走 HIST 规范批号', () => {
  const out = generate()
  assert.equal(createHash('sha256').update(out).digest('hex'),
    '2e1e417e1e6968f312189496d6964b9759815bdd8e7dc3c63ceab3ab2fb1beee', 'B107_BYTES')
  for (const trace of ['E48_HIST_CUSTODY', 'e48Custody', 'CUSTODY_']) {
    assert.equal(count(out, trace), 0, 'B107_TOUCHED: ' + trace)
  }
})

test('模块静态：交锁常量、三站点包裹与同步 helper 形状，B107 段零交锁字样', () => {
  const p = custodyParts()
  const src = moduleSource()
  assert.equal(p.label, 'E48_HIST_CUSTODY')
  assert.equal(p.minBatch, '136')
  assert.equal(p.emit, "console.log('E48_HIST_CUSTODY ' + JSON.stringify({ site: e48Site, hold: e48CustodyHolds }))")
  assert.deepEqual(p.state, ['let e48Custody = null', 'let e48CustodyBind = null', 'let e48CustodyRef = null',
    'let e48CustodyReg = null', 'let e48CustodyHolds = 0', 'let e48CustodyFirst = true'])
  assert.equal(p.early, 'let e48DbWindowsLog = []')
  assert.equal(p.diagnose, 'async function diagnose() {')
  assert.deepEqual(p.anchors, [
    'const loaded = mountDist(version, restored)',
    'const first = returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket })',
    'const again = returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket })',
  ])
  assert.deepEqual(p.wraps, [
    'const loaded = e48Custody("mount", leg, version, () => mountDist(version, restored))',
    'const first = e48Custody("return", null, null, () => returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket }))',
    'const again = e48Custody("return", null, null, () => returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket }))',
  ])
  const setup = p.setup.join(NL)
  for (const forbidden of ['await', 'setTimeout', 'setInterval', 'unlink', 'writeFile', 'rename',
    'chmod', 'exec', 'spawn', 'kill', 'process.exit', 'restartOnce', 'beginReturnWindow', 'while (']) {
    assert.equal(count(setup, forbidden), 0, 'NOT_SYNC_OR_NOT_READ_ONLY: ' + forbidden)
  }
  for (const token of ['acquireGate(APP_DB)', 'e48Pre()', 'e48H.verify()', 'e48H.release()',
    'fs.lstatSync(gatePath(APP_DB), { bigint: true, throwIfNoEntry: false })',
    'fs.lstatSync(e48H.gatePath, { bigint: true, throwIfNoEntry: false })',
    'probeGate(APP_DB)', 'backendProcesses()', 'backendPort()',
    'writerRecord()', 'processIdentity(e48First)', 'receipt.lifecycle[0].pid',
    'e48H.gatePath !== gatePath(APP_DB)',
    'String(e48St.ctimeNs) !== e48CustodyRef.ctimeNs', 'String(e48St.ctimeNs) !== e48H.ctimeNs',
    'e48Same(e48Reg, e48CustodyReg)', 'e48Same(e48Id.process, e48O.info)',
    'e48CustodyFirst = false', 'e48CustodyReg = e48Snap',
    'e48Id.schemaVersion !== "fams.lifecycle.coordination.v1"', 'e48Id.side !== "backend"',
    'e48Same(e48Id.boot, e48Boot)', 'e48Id.port !== BACKEND_PORT', 'JSON.parse(JSON.stringify(e48Reg))',
    'e48Id.process.pid !== e48N.pid', 'e48O.info.pid !== e48N.pid',
    'e48CustodyReg.pid !== String(e48First)',
    'e48CustodyHolds += 1', "e48Check(e48H, 'entry')", "e48Check(e48H, 'exit')"]) {
    assert.equal(count(setup, token), 1, 'CUSTODY_TOKEN: ' + token)
  }
  for (const token of ['pidRecords()', 'LIFECYCLE.observe("backend")',
    'Object.prototype.hasOwnProperty.call(e48Recs, "backend")',
    'Object.prototype.hasOwnProperty.call(e48Reg, "pid")',
    'Object.prototype.hasOwnProperty.call(e48Reg, "identity")']) {
    assert.equal(count(setup, token), 2, 'CUSTODY_TOKEN_TWICE: ' + token)
  }
  assert.equal(count(setup, 'e48RegId'), 0, 'OLD_ALIVE_MISJUDGE_REMOVED')
  assert.equal(count(setup, 'e48Custody('), 0, 'SETUP_MUST_NOT_CALL_ITSELF')
  const b107 = src.slice(src.indexOf('export function withReturnDriver'),
    src.indexOf('export async function withHistoryReturnDriver'))
  assert.equal(count(b107, 'custody'), 0, 'B107_MUST_NOT_PASS_CUSTODY')
  assert.ok(src.includes('if (custody === true) out = custodyInject(out)'))
  assert.ok(src.includes('const arity = arguments.length'))
  assert.ok(src.includes("arity === 3 || (arity === 4 && typeof custodyId === 'string')"))
  assert.ok(src.includes("'HISTORY_CUSTODY_ID: ' + custodyId"))
  assert.equal(count(src, 'CUSTODY_SITES'), 1)
  assert.equal(count(src, 'CUSTODY_OFF'), 1)
})

test('交锁闸门：第四参只认字符串规范批号，非字符串、越界与前导零一律先于一切复算拒绝', async () => {
  const withHistoryReturnDriver = await histDriver()
  const manifest = { kib: 1 }
  for (const bad of [136, 0, true, null, undefined, {}, [], ['136'], () => '136', NaN]) {
    await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, manifest, bad), (e) => {
      assert.equal(String(e && e.message), 'HISTORY_ARGS')
      return true
    })
  }
  for (const bad of ['', '133', '127', '100', '13', '012', '0136', '1000', '1340', 'abc', '13a', ' 136',
    '136 ', '136.0', '-136', '+136', '1e3', '136' + NL]) {
    await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, manifest, bad), (e) => {
      assert.ok(String(e && e.message).startsWith('HISTORY_CUSTODY_ID: '), 'GATE: ' + bad)
      return true
    })
  }
  await assert.rejects(() => withHistoryReturnDriver(42, NOWHERE, manifest, '133'), /HISTORY_CUSTODY_ID/)
  await assert.rejects(() => withHistoryReturnDriver(DRIVER, NOWHERE, manifest, '133'), /HISTORY_CUSTODY_ID/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, NOWHERE, () => ({}), '133'), /HISTORY_CUSTODY_ID/)
  await assert.rejects(() => withHistoryReturnDriver(HIST_DRIVER, '', manifest, '133'), /HISTORY_CUSTODY_ID/)
  for (const id of ['134', '135', '136', '999']) {
    let message = null
    try {
      await withHistoryReturnDriver(HIST_DRIVER, NOWHERE, manifest, id)
    } catch (e) {
      message = String(e && e.message)
    }
    assert.ok(message === null || (!message.startsWith('HISTORY_ARGS') && !message.startsWith('HISTORY_CUSTODY_ID')),
      'GATE_MUST_PASS: ' + id + ' ' + message)
  }
})

test('交锁：五个站点各核一次、出入各核、持有覆盖文件操作，每次持锁只打一行', () => {
  const p = custodyParts()
  const box = custodyBox(p)
  const plan = [['mount', 'initial', 'N'], ['mount', 'N-before-C', 'C'], ['mount', 'C-failed-return-N', 'N'],
    ['return', null, null], ['return', null, null]]
  let inside = 0
  plan.forEach((row, index) => {
    if (index === 1) {
      box.cfg.recs = custodyLiveRecs()
      box.cfg.observe = custodyAlive()
      box.bind({ pid: 4242 })
      box.cfg.observe = null
    }
    const value = box.hold(row[0], row[1], row[2], () => {
      assert.equal(box.calls.release, index, 'RELEASED_TOO_EARLY')
      inside += 1
      return row[0] + ':' + (index + 1)
    })
    assert.equal(value, row[0] + ':' + (index + 1), 'RUN_VALUE_LOST')
    assert.equal(box.calls.release, index + 1, 'RELEASE_PER_HOLD')
  })
  assert.equal(inside, 5)
  assert.equal(box.logs.length, 5, 'ONE_LINE_PER_HOLD')
  box.logs.forEach((line, index) => {
    assert.equal(line, 'E48_HIST_CUSTODY ' + JSON.stringify({ site: plan[index][0], hold: index + 1 }))
  })
  assert.deepEqual(box.state(), {
    ref: { device: '2049', inode: '77123', ctimeNs: CUSTODY_CTIME },
    reg: custodyLiveRecs().backend,
    holds: 5,
    first: false,
  })
  assert.equal(box.calls.acquire, 5)
  assert.equal(box.calls.verify, 10)
  assert.equal(box.calls.lstat, 14)
  assert.equal(box.calls.probe, 20)
  assert.equal(box.calls.observe, 11)
})

test('交锁拒绝：锁失败、非己、未知、门文件被换、登记与存活 PID 一律拒绝，且释放且不打事件', () => {
  const p = custodyParts()
  const gate = CUSTODY_GATE
  const cases = [
    ['handle', { nullHandle: true }, 'handle'],
    ['methods', { patch: { verify: 1 } }, 'methods'],
    ['gate-path', { handle: { gatePath: '', fd: 7, device: '2049', inode: '77123', ctimeNs: CUSTODY_CTIME } }, 'gate-path'],
    ['path-mismatch', { handle: { gatePath: '/other', fd: 7, device: '2049', inode: '77123', ctimeNs: CUSTODY_CTIME } }, 'path-mismatch'],
    ['fd', { handle: { gatePath: gate, fd: -1, device: '2049', inode: '77123', ctimeNs: CUSTODY_CTIME } }, 'fd'],
    ['device', { handle: { gatePath: gate, fd: 7, device: 'x', inode: '77123', ctimeNs: CUSTODY_CTIME } }, 'device'],
    ['inode', { handle: { gatePath: gate, fd: 7, device: '2049', inode: '', ctimeNs: CUSTODY_CTIME } }, 'inode'],
    ['ctime-text', { handle: { gatePath: gate, fd: 7, device: '2049', inode: '77123', ctimeNs: 'x' } }, 'ctime'],
    ['ctime-number', { handle: { gatePath: gate, fd: 7, device: '2049', inode: '77123', ctimeNs: 1730000000000000000 } }, 'ctime'],
    ['gate-missing', { stat: null }, 'gate-missing'],
    ['nlink', { stat: { dev: '2049', ino: '77123', nlink: '2', ctimeNs: CUSTODY_CTIME, file: true, link: false } }, 'gate-file'],
    ['symlink', { stat: { dev: '2049', ino: '77123', nlink: '1', ctimeNs: CUSTODY_CTIME, file: true, link: true } }, 'gate-file'],
    ['not-file', { stat: { dev: '2049', ino: '77123', nlink: '1', ctimeNs: CUSTODY_CTIME, file: false, link: false } }, 'gate-file'],
    ['replaced-ino', { stat: { dev: '2049', ino: '999', nlink: '1', ctimeNs: CUSTODY_CTIME, file: true, link: false } }, 'gate-replaced'],
    ['replaced-ctime', { stat: { dev: '2049', ino: '77123', nlink: '1', ctimeNs: '1730000000000000001', file: true, link: false } }, 'gate-replaced'],
    ['big-inode-neighbour', { handle: { gatePath: gate, fd: 7, device: '2049', inode: '9007199254740993', ctimeNs: CUSTODY_CTIME }, stat: { dev: '2049', ino: '9007199254740992', nlink: '1', ctimeNs: CUSTODY_CTIME, file: true, link: false } }, 'gate-replaced'],
    ['probe', { held: null }, 'probe'],
    ['probe-busy', { held: { busy: false, known: true } }, 'probe-busy'],
    ['probe-known', { held: { busy: true, known: false } }, 'probe-known'],
    ['own-probe', { own: null }, 'own-probe'],
    ['own-known', { own: { busy: false, known: false } }, 'own-known'],
    ['own-busy', { own: { busy: true, known: true } }, 'own-busy'],
    ['self-not-seen', { seen: [999] }, 'self-not-seen'],
    ['lifecycle', { observe: { pid: 1 } }, 'lifecycle'],
    ['backend-processes', { procs: [{ pid: 1 }] }, 'backend-processes'],
    ['backend-port', { ports: [{ port: 4000 }] }, 'backend-port'],
    ['writer-record', { writer: { present: true } }, 'writer-record'],
    ['reg-shape', { recs: null }, 'reg-shape'],
    ['reg-backend-missing', { recs: {} }, 'reg-backend'],
    ['reg-backend-null', { recs: { backend: null } }, 'reg-backend'],
    ['reg-backend-array', { recs: { backend: [] } }, 'reg-backend'],
    ['reg-pid-missing', { recs: { backend: { identity: null } } }, 'reg-pid-missing'],
    ['reg-identity-missing', { recs: { backend: { pid: null } } }, 'reg-identity-missing'],
    ['reg-pid-not-null', { recs: { backend: { pid: '4242', identity: null } } }, 'reg-pid-not-null'],
    ['reg-identity-not-null', { recs: { backend: { pid: null, identity: {} } } }, 'reg-identity-not-null'],
    ['reg-live-retained', { recs: custodyLiveRecs() }, 'reg-pid-not-null'],
  ]
  for (const row of cases) {
    const box = custodyBox(p, row[1])
    assert.throws(() => box.hold('mount', 'initial', 'N', () => 'v'),
      custodyRefused('mount', 'entry', row[2]), 'CASE: ' + row[0])
    assert.equal(box.logs.length, 0, 'NO_EVENT_ON_REFUSAL: ' + row[0])
    assert.equal(box.state().holds, 0, 'NO_HOLD_ON_REFUSAL: ' + row[0])
    assert.equal(box.calls.release, row[0] === 'handle' ? 0 : 1, 'RELEASE_ON_REFUSAL: ' + row[0])
  }
  const first = custodyBox(p)
  assert.throws(() => first.hold('return', null, null, () => 'v'),
    custodyRefused('return', 'pre', 'first-not-initial-n'))
  assert.equal(first.state().ref, null, 'REF_NOT_RECORDED_ON_FIRST_REFUSAL')
  assert.equal(first.logs.length, 0)
  assert.equal(first.calls.acquire, 0, 'NO_ACQUIRE_ON_PRE_REFUSAL')
  assert.equal(first.calls.release, 0, 'NO_RELEASE_ON_PRE_REFUSAL')
  const broken = custodyBox(p, { verifyError: new Error('VERIFY_BOOM') })
  assert.throws(() => broken.hold('mount', 'initial', 'N', () => 'v'), /VERIFY_BOOM/)
  assert.equal(broken.logs.length, 0)
  assert.equal(broken.calls.release, 1, 'RELEASE_AFTER_VERIFY_ERROR')
})

test('交锁：取门之前先验门身份——缺失与漂移在 acquireGate 之前拒绝；出场核同样拒绝', () => {
  const p = custodyParts()
  const base = { gatePath: CUSTODY_GATE, fd: 7, device: '2049', inode: '77123', ctimeNs: CUSTODY_CTIME }
  const statOf = (over) => Object.assign({ dev: '2049', ino: '77123', nlink: '1', ctimeNs: CUSTODY_CTIME, file: true, link: false }, over || {})
  const ok = custodyBox(p)
  assert.equal(ok.hold('mount', 'initial', 'N', () => 'first'), 'first')
  assert.equal(ok.calls.acquire, 1)
  ok.cfg.recs = custodyLiveRecs()
  ok.cfg.observe = custodyAlive()
  ok.bind({ pid: 4242 })
  ok.cfg.observe = null
  ok.cfg.stat = null
  assert.throws(() => ok.hold('mount', 'N-before-C', 'C', () => 'second'),
    custodyRefused('mount', 'pre', 'gate-missing'))
  assert.equal(ok.calls.acquire, 1, 'NO_ACQUIRE_AFTER_FILE_GONE')
  ok.cfg.stat = statOf({ dev: '3000' })
  assert.throws(() => ok.hold('mount', 'N-before-C', 'C', () => 'second'),
    custodyRefused('mount', 'pre', 'device-drift'))
  ok.cfg.stat = statOf({ ino: '99999' })
  assert.throws(() => ok.hold('mount', 'N-before-C', 'C', () => 'second'),
    custodyRefused('mount', 'pre', 'inode-drift'))
  ok.cfg.stat = statOf({ ctimeNs: '1730000000000000001' })
  assert.throws(() => ok.hold('mount', 'N-before-C', 'C', () => 'second'),
    custodyRefused('mount', 'pre', 'ctime-drift'))
  ok.cfg.stat = statOf({ nlink: '2' })
  assert.throws(() => ok.hold('mount', 'N-before-C', 'C', () => 'second'),
    custodyRefused('mount', 'pre', 'gate-file'))
  assert.equal(ok.calls.acquire, 1, 'NO_ACQUIRE_ON_ANY_PRE_REFUSAL')
  assert.equal(ok.calls.release, 1, 'NO_RELEASE_ON_PRE_REFUSAL')
  assert.equal(ok.state().holds, 1)
  assert.equal(ok.logs.length, 1)
  ok.cfg.stat = statOf()
  ok.cfg.handle = Object.assign({}, base, { fd: 8 })
  assert.equal(ok.hold('mount', 'N-before-C', 'C', () => 'second'), 'second')
  assert.equal(ok.calls.acquire, 2, 'ACQUIRE_AFTER_PRE_OK')
  assert.equal(ok.state().holds, 2)
  const exit = custodyBox(p)
  assert.throws(() => exit.hold('mount', 'initial', 'N', () => {
    exit.cfg.stat = statOf({ ino: '4242' })
    return 'v'
  }), custodyRefused('mount', 'exit', 'gate-replaced'))
  assert.equal(exit.logs.length, 1, 'EVENT_ALREADY_EMITTED')
  assert.equal(exit.calls.release, 1, 'RELEASED_AFTER_EXIT_REFUSAL')
  assert.equal(exit.state().holds, 1)
})

test('交锁门身份：大 inode 按 bigint 字符串比对，同 inode 改代际也拒绝', () => {
  const p = custodyParts()
  const big = '9007199254740993'
  const same = custodyBox(p, {
    handle: { gatePath: CUSTODY_GATE, fd: 7, device: '2049', inode: big, ctimeNs: CUSTODY_CTIME },
    stat: { dev: '2049', ino: big, nlink: '1', ctimeNs: CUSTODY_CTIME, file: true, link: false },
  })
  assert.equal(same.hold('mount', 'initial', 'N', () => 'v'), 'v')
  assert.deepEqual(same.state().ref, { device: '2049', inode: big, ctimeNs: CUSTODY_CTIME })
  const generation = custodyBox(p, {
    handle: { gatePath: CUSTODY_GATE, fd: 7, device: '2049', inode: big, ctimeNs: CUSTODY_CTIME },
    stat: { dev: '2049', ino: big, nlink: '1', ctimeNs: '1730000000000000001', file: true, link: false },
  })
  assert.throws(() => generation.hold('mount', 'initial', 'N', () => 'v'),
    custodyRefused('mount', 'entry', 'gate-replaced'))
  assert.equal(generation.logs.length, 0)
})

test('交锁：文件操作抛错仍释放并保留首错；释放错不覆盖首错；取锁抛错不释放不打事件', () => {
  const p = custodyParts()
  const run = custodyBox(p, { releaseError: new Error('RELEASE_BOOM') })
  assert.throws(() => run.hold('mount', 'initial', 'N', () => { throw new Error('RUN_BOOM') }),
    (e) => String(e && e.message) === 'RUN_BOOM')
  assert.equal(run.calls.release, 1)
  assert.equal(run.logs.length, 1)
  const only = custodyBox(p, { releaseError: new Error('RELEASE_BOOM') })
  assert.throws(() => only.hold('mount', 'initial', 'N', () => 'v'),
    (e) => String(e && e.message) === 'RELEASE_BOOM')
  assert.equal(only.logs.length, 1)
  const lock = custodyBox(p, { acquireError: new Error('ACQUIRE_BOOM') })
  assert.throws(() => lock.hold('mount', 'initial', 'N', () => 'v'),
    (e) => String(e && e.message) === 'ACQUIRE_BOOM')
  assert.equal(lock.calls.release, 0)
  assert.equal(lock.logs.length, 0)
  assert.equal(lock.state().holds, 0)
  assert.equal(lock.state().ref, null)
})

const CAP_DRIVER = HIST_DRIVER.replace('e48-hist-control-ncrc', 'e48-cap137-control-ncrc')
  .replace('E48_HIST_CONTROL', 'E48_CAP137_CONTROL')

const CAP_ROW_DRIVER = CAP_DRIVER.replaceAll('cap137', 'cap144').replaceAll('CAP137', 'CAP144')

test('CAP144 binds the updated return to a fresh custody batch before any input read', async () => {
  const { withCaptureRowReturnDriver: make, withCaptureReturnDriver: prior } = await import('./return-driver.mjs')
  const { joinCaptureRowReturnNHandoff, returnDriverKind } = await import('./bplus-handoff.mjs')
  assert.equal(returnDriverKind({ identity: 'CAP144' }, true), 'capture')
  for (const id of [null, undefined, 146, '0146', '145', '146 ', '1000']) {
    await assert.rejects(make(CAP_ROW_DRIVER, NOWHERE, {}, id), /CAPTURE_ROW_CUSTODY_ID/)
    await assert.rejects(joinCaptureRowReturnNHandoff('', '', {}, id), /CAPTURE_ROW_CUSTODY_ID/)
  }
  await assert.rejects(make(CAP_ROW_DRIVER, NOWHERE, {}, '146', false), /CAPTURE_ROW_CUSTODY_ID/)
  await assert.rejects(prior(CAP_ROW_DRIVER, NOWHERE, {}, '146'), /IDENTITY_MIXED/)
  for (const src of [HIST_DRIVER, CAP_DRIVER, CHANNEL_DRIVER, CAP_ROW_DRIVER + ' E48_CAP137_RETURN_N', CAP_ROW_DRIVER + ' E48_CAP144_RETURN_N']) {
    await assert.rejects(make(src, NOWHERE, {}, '146'), /IDENTITY_MIXED/)
  }
})

const CHANNEL_DRIVER = CAP_ROW_DRIVER.replaceAll('cap144', 'cap151').replaceAll('CAP144', 'CAP151')
const SLEEVE_DRIVER = CHANNEL_DRIVER.replaceAll('cap151', 'cap175').replaceAll('CAP151', 'CAP175')

test('CAP151 rejects older custody and all foreign return markers before reading source', async () => {
  const { withChannelReturnDriver: make } = await import('./return-driver.mjs')
  const { joinChannelReturnNHandoff, returnDriverKind } = await import('./bplus-handoff.mjs')
  assert.equal(returnDriverKind({ identity: 'CAP151' }, true), 'capture')
  for (const id of [null, 153, '0153', '152', '153 ', '1000']) {
    await assert.rejects(make(CHANNEL_DRIVER, NOWHERE, {}, id), /CHANNEL_CUSTODY_ID/)
    await assert.rejects(joinChannelReturnNHandoff('', '', {}, id), /CHANNEL_CUSTODY_ID/)
  }
  for (const src of [HIST_DRIVER, CAP_DRIVER, CAP_ROW_DRIVER, SLEEVE_DRIVER, CHANNEL_DRIVER + ' E48_CAP144_RETURN_N',
    CHANNEL_DRIVER + ' E48_CAP151_RETURN_N']) {
    await assert.rejects(make(src, NOWHERE, {}, '153'), /IDENTITY_MIXED/)
  }
})

test('CAP175 rejects older custody and all foreign return markers before reading source', async () => {
  const { withSleeveReturnDriver: make } = await import('./return-driver.mjs')
  const { joinSleeveReturnNHandoff, returnDriverKind } = await import('./bplus-handoff.mjs')
  assert.equal(returnDriverKind({ identity: 'CAP175' }, true), 'capture')
  for (const id of [null, 177, '0177', '176', '153', '177 ', '1000']) {
    await assert.rejects(make(SLEEVE_DRIVER, NOWHERE, {}, id), /SLEEVE_CUSTODY_ID/)
    await assert.rejects(joinSleeveReturnNHandoff('', '', {}, id), /SLEEVE_CUSTODY_ID/)
  }
  for (const src of [HIST_DRIVER, CAP_DRIVER, CAP_ROW_DRIVER, CHANNEL_DRIVER, SLEEVE_DRIVER + ' E48_CAP144_RETURN_N',
    SLEEVE_DRIVER + ' E48_CAP175_RETURN_N']) {
    await assert.rejects(make(src, NOWHERE, {}, '177'), /IDENTITY_MIXED/)
  }
})

test('CAP185 never accepts a CAP175 driver or an older custody id', async () => {
  const { withReanchorReturnDriver: make } = await import('./return-driver.mjs')
  const { joinReanchorReturnNHandoff, returnDriverKind } = await import('./bplus-handoff.mjs')
  assert.equal(returnDriverKind({ identity:'CAP185' }, true), 'capture')
  const driver = SLEEVE_DRIVER.replaceAll('cap175', 'cap185').replaceAll('CAP175', 'CAP185')
  for (const id of [null, 188, '0188', '187', '177', '188 ', '1000']) {
    await assert.rejects(make(driver, NOWHERE, {}, id), /REANCHOR_CUSTODY_ID/)
    await assert.rejects(joinReanchorReturnNHandoff('', '', {}, id), /REANCHOR_CUSTODY_ID/)
  }
  for (const mixed of [SLEEVE_DRIVER, driver + ' E48_CAP175_RETURN_N', driver + ' E48_CAP185_RETURN_N']) {
    await assert.rejects(make(mixed, NOWHERE, {}, '188'), /IDENTITY_MIXED/)
  }
})

test('CAP242 never accepts a CAP175 or CAP185 driver or an older custody id', async () => {
  const { withTransitionReturnDriver: make } = await import('./return-driver.mjs')
  const { joinTransitionReturnNHandoff, returnDriverKind } = await import('./bplus-handoff.mjs')
  assert.equal(returnDriverKind({ identity:'CAP242' }, true), 'capture')
  const driver = SLEEVE_DRIVER.replaceAll('cap175', 'cap242').replaceAll('CAP175', 'CAP242')
  for (const id of [null, 244, '0244', '243', '177', '244 ', '1000']) {
    await assert.rejects(make(driver, NOWHERE, {}, id), /TRANSITION_CUSTODY_ID/)
    await assert.rejects(joinTransitionReturnNHandoff('', '', {}, id), /TRANSITION_CUSTODY_ID/)
  }
  for (const mixed of [SLEEVE_DRIVER, SLEEVE_DRIVER.replaceAll('cap175','cap185').replaceAll('CAP175','CAP185'), driver + ' E48_CAP185_RETURN_N', driver + ' E48_CAP242_RETURN_N']) {
    await assert.rejects(make(mixed, NOWHERE, {}, '244'), /IDENTITY_MIXED/)
  }
})

test('CAP144 validates the rebuilt ledger rather than the unchanged rollback binary alone', { skip: HIST_SKIP }, async () => {
  const { withCaptureRowReturnDriver: make } = await import('./return-driver.mjs')
  const { captureReceipt } = await import('./history-target.mjs')
  await assert.rejects(make(CAP_ROW_DRIVER, HIST_WORK, captureReceipt().plan, '146'), /HISTORY_MANIFEST/)
  const manifest = captureReceipt('CAP144').plan
  const out = await make(CAP_ROW_DRIVER, HIST_WORK, manifest, '146')
  assert.equal(syntaxError(out), null)
  assert.equal(count(out, "phase: 'e48-cap144-return-n'"), 1)
  assert.equal(count(out, "console.log('E48_CAP144_RETURN_N '"), 1)
  assert.equal(count(out, 'e48Custody('), 3)
  assert.equal(count(out, ADMISSION_EMIT), 2)
  assert.ok(out.includes('const manifest = { budget: ' + JSON.stringify(manifest.budget) + ','))
})

test('CAP137 交锁批号和身份必须在读取材料前确认', async () => {
  const { withCaptureReturnDriver: make, withHistoryReturnDriver: old } = await import('./return-driver.mjs')
  for (const id of [undefined, null, 139, '0139', '138', '1000', '139 ']) {
    await assert.rejects(make(CAP_DRIVER, NOWHERE, {}, id), /CAPTURE_CUSTODY_ID/)
  }
  await assert.rejects(make(CAP_DRIVER, NOWHERE, {}, '139', {}), /CAPTURE_CUSTODY_ID/)
  await assert.rejects(old(CAP_DRIVER, NOWHERE, {}, '139'), /IDENTITY_MIXED/)
  for (const src of [HIST_DRIVER, DRIVER, CAP_DRIVER + ' E48_HIST_CONTROL', CAP_DRIVER + ' E48_CAP137_RETURN_N']) {
    await assert.rejects(make(src, NOWHERE, {}, '139'), /IDENTITY_MIXED/)
  }
})

test('CAP137 只取修订版真实预算、隔离旧清单并强制交锁', { skip: HIST_SKIP }, async () => {
  const { withCaptureReturnDriver: make, withHistoryReturnDriver: old } = await import('./return-driver.mjs')
  const { buildCapturePlan } = await import('../release/bplus/candidate-plan.mjs')
  const { manifest } = await buildCapturePlan(HIST_WORK)
  await assert.rejects(make(CAP_DRIVER, HIST_WORK, (await histPlan()).manifest, '139'), /HISTORY_MANIFEST/)
  await assert.rejects(old(HIST_DRIVER, HIST_WORK, manifest, '139'), /HISTORY_MANIFEST/)
  const out = await make(CAP_DRIVER, HIST_WORK, manifest, '139')
  assert.equal(syntaxError(out), null)
  assert.equal(count(out, "phase: 'e48-cap137-return-n'"), 1)
  assert.equal(count(out, "console.log('E48_CAP137_RETURN_N '"), 1)
  assert.equal(count(out, 'e48Custody('), 3)
  assert.equal(count(out, ADMISSION_EMIT), 2)
  assert.ok(out.includes('const manifest = { budget: ' + JSON.stringify(manifest.budget) + ','))
  assert.equal(count(out, 'E48_HIST_RETURN_N'), 0)
})

test('交锁旧路径：批号 135 与 134 的产物和不传 id 逐字相同，且零交锁痕迹', { skip: HIST_SKIP }, async () => {
  const withHistoryReturnDriver = await histDriver()
  const plan = await histPlan()
  const plain = await withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, plan.manifest)
  for (const id of ['134', '135']) {
    const out = await withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, plan.manifest, id)
    assert.equal(out, plain, 'OLD_PATH_MUST_BE_BYTE_IDENTICAL: ' + id)
  }
  for (const trace of ['e48Custody', 'E48_HIST_CUSTODY', 'CUSTODY_']) {
    assert.equal(count(plain, trace), 0, 'OLD_PATH_TRACE: ' + trace)
  }
  assert.equal(count(plain, 'let e48DbWindowsLog = []'), 1)
  assert.equal(count(plain, 'const loaded = mountDist(version, restored)'), 1)
})

test('交锁注入：三站点各一次、缩进保持、helper 只在 diagnose 体内，准入与其它分支不变', { skip: HIST_SKIP }, async () => {
  const p = custodyParts()
  const withHistoryReturnDriver = await histDriver()
  const plan = await histPlan()
  const plain = await withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, plan.manifest)
  const out = await withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, plan.manifest, '136')
  assert.equal(syntaxError(out), null)
  assert.equal(count(out, 'e48Custody('), 3, 'CUSTODY_SITES')
  assert.equal(count(out, p.emit), 1, 'CUSTODY_EMIT')
  assert.equal(count(out, 'await e48Custody'), 0, 'CUSTODY_NO_AWAIT')
  for (const anchor of p.anchors) assert.equal(count(out, anchor), 0, 'ANCHOR_LEFT: ' + anchor)
  for (const wrap of p.wraps) assert.equal(count(out, wrap), 1, 'WRAP_ONCE: ' + wrap)
  assert.equal(count(out, '  ' + p.wraps[0]), 1, 'MOUNT_INDENT_KEPT')
  assert.equal(count(out, '    ' + p.wraps[1]), 1, 'FIRST_INDENT_KEPT')
  assert.equal(count(out, '    ' + p.wraps[2]), 1, 'AGAIN_INDENT_KEPT')
  const from = out.indexOf(p.diagnose) + p.diagnose.length + 1
  const to = out.indexOf("const here = (await import('node:url'))")
  assert.ok(from > 0 && to > from, 'SETUP_REGION')
  assert.equal(out.slice(from, to), p.setup.join(NL) + NL, 'SETUP_TEXT')
  assert.equal(count(out, 'e48Custody = (e48Site'), 1, 'SETUP_ONCE')
  assert.ok(out.indexOf(p.diagnose) < out.indexOf('e48Custody = (e48Site'), 'SETUP_AFTER_DIAGNOSE')
  assert.ok(out.indexOf('e48Custody = (e48Site') < to, 'SETUP_BEFORE_BLOCK')
  const earlyAt = out.indexOf(p.early)
  assert.ok(earlyAt >= 0, 'EARLY_ANCHOR')
  const stateText = p.state.join(NL)
  assert.equal(out.slice(earlyAt + p.early.length, earlyAt + p.early.length + 1 + stateText.length),
    NL + stateText, 'STATE_TEXT')
  assert.ok(out.indexOf(p.wraps[0]) < out.indexOf(ADMISSION_ANCHOR_START), 'MOUNT_BEFORE_RESTART')
  assert.ok(out.indexOf('const world = stagedWorld()') < out.indexOf(p.wraps[1]), 'RETURN_AFTER_WORLD')
  assert.ok(out.indexOf(p.wraps[1]) < out.indexOf(p.wraps[2]), 'FIRST_BEFORE_AGAIN')
  assert.equal(count(svRegion(out, 'async function diagnose() {'), 'e48Custody('), 1, 'MOUNT_IN_START_VERSION')
  assert.equal(count(out.slice(out.indexOf(p.diagnose)), 'e48Custody('), 2, 'RETURNS_IN_DIAGNOSE')
  for (const token of ['restartOnce', 'beginReturnWindow', 'e48DbWindowsLog.push', 'returnToN',
    'stopVersion', 'settle(']) {
    assert.equal(count(out, token), count(plain, token), 'OTHER_BRANCH_CHANGED: ' + token)
  }
  assert.equal(count(out, ADMISSION_EMIT), 2, 'ADMISSION_UNCHANGED')
  assert.equal(count(out, ADMISSION_ANCHOR_START), 1)
  assert.equal(count(out, ADMISSION_ANCHOR_SETTLE), 1)
})
test('交锁绑定：初始 N 活登记按实物形态原样深快照，且只绑定一次', () => {
  const p = custodyParts()
  const stub = custodyLiveRecs()
  assert.notEqual(stub.backend.identity.boot, CUSTODY_BOOT, 'BOOT_STUB_MUST_BE_DISTINCT')
  assert.deepEqual(stub.backend.identity.boot, CUSTODY_BOOT, 'BOOT_STUB_SAME_CONTENT')
  assert.notEqual(stub.backend.identity.process, custodyAlive().info, 'PROCESS_STUB_MUST_BE_DISTINCT')
  const box = custodyBox(p)
  assert.equal(box.hold('mount', 'initial', 'N', () => 'v1'), 'v1')
  assert.equal(box.state().reg, null, 'NOT_BOUND_BEFORE')
  box.cfg.recs = custodyLiveRecs()
  box.cfg.observe = custodyAlive()
  box.bind({ pid: 4242 })
  assert.deepEqual(box.state().reg, custodyLiveRecs().backend, 'SNAPSHOT_AS_IS')
  assert.equal(box.state().first, false, 'FIRST_FLAG_CLEARED')
  box.cfg.observe = null
  assert.equal(box.hold('mount', 'N-before-C', 'C', () => 'v2'), 'v2', 'LATER_ACCEPTS_RETAINED')
  assert.throws(() => box.bind({ pid: 4242 }), (e) =>
    String(e && e.message) === 'E48_HIST_CUSTODY_REFUSED: bind:rebind')
  assert.equal(count(p.setup.join(NL), 'console.log'), 1, 'ONLY_EMIT_LOGS')
})

test('交锁绑定反例：与 nStart、observe、side、boot、port、schema 任一不符即拒绝且不留快照', () => {
  const p = custodyParts()
  const cases = [
    ['observe-null', { observe: null }, 'observe'],
    ['observe-no-info', { observe: { members: [], listeners: [] } }, 'observe-info'],
    ['recs-null', { recs: null }, 'reg-shape'],
    ['recs-empty', { recs: {} }, 'reg-backend'],
    ['backend-null', { recs: { backend: null } }, 'reg-backend'],
    ['pid-missing', { recs: { backend: { identity: {} } } }, 'reg-pid-missing'],
    ['identity-missing', { recs: { backend: { pid: '4242' } } }, 'reg-identity-missing'],
    ['identity-null', { recs: { backend: { pid: '4242', identity: null } } }, 'reg-identity'],
    ['pid-number', { recs: { backend: { pid: 4242, identity: {} } } }, 'reg-pid-type'],
    ['n-start-null', { nStart: null }, 'n-start'],
    ['n-pid-zero', { nStart: { pid: 0 } }, 'n-pid'],
    ['pid-mismatch', { nStart: { pid: 9999 } }, 'reg-pid-mismatch'],
    ['schema', { id: { schemaVersion: 'other' } }, 'schema'],
    ['side', { id: { side: 'frontend' } }, 'side'],
    ['boot-missing', { drop: 'boot' }, 'boot-missing'],
    ['boot-drift', { id: { boot: { bootId: 'other', network: 'e48-net' } } }, 'boot'],
    ['bootId-empty', { boot: { bootId: '', network: 'e48-net' } }, 'bootId'],
    ['network-empty', { boot: { bootId: 'boot-2026-12-28', network: '' } }, 'network'],
    ['controller-port', { id: { port: CUSTODY_CONTROLLER_PORT } }, 'port'],
    ['port', { id: { port: 4001 } }, 'port'],
    ['process-missing', { drop: 'process' }, 'process-missing'],
    ['process-pid', { id: { process: { pid: 9999, startedAt: '2026-12-28T00:00:00.000Z' } } }, 'process-pid'],
    ['info-pid', { info: { pid: 9999, startedAt: '2026-12-28T00:00:00.000Z' } }, 'info-pid'],
    ['process-info', { id: { process: { pid: 4242, startedAt: 'other' } } }, 'process-info'],
  ]
  for (const row of cases) {
    const over = row[1]
    const box = custodyBox(p, { recs: custodyLiveRecs(), observe: custodyAlive() })
    if (over.recs !== undefined) box.cfg.recs = over.recs
    if (over.observe !== undefined) box.cfg.observe = over.observe
    if (over.boot !== undefined) box.cfg.boot = over.boot
    if (over.info !== undefined) box.cfg.observe = { info: over.info, members: [], listeners: [] }
    if (over.id !== undefined) box.cfg.recs.backend.identity = Object.assign({}, box.cfg.recs.backend.identity, over.id)
    if (over.drop !== undefined) delete box.cfg.recs.backend.identity[over.drop]
    const nStart = over.nStart === undefined ? { pid: 4242 } : over.nStart
    assert.throws(() => box.bind(nStart), (e) =>
      String(e && e.message) === 'E48_HIST_CUSTODY_REFUSED: bind:' + row[2], 'BIND: ' + row[0])
    assert.equal(box.state().reg, null, 'NO_SNAPSHOT_ON_REFUSAL: ' + row[0])
  }
})

test('交锁后四点：只接受与绑定快照整对原样匹配的登记，漂移、残缺、消失、复用、未绑定一律拒绝', () => {
  const p = custodyParts()
  const cases = [
    ['unbound', { bind: false }, 'reg-unbound'],
    ['drift-port', { mutate: (r) => { r.backend.identity.port = 4001 } }, 'reg-drift'],
    ['drift-boot', { mutate: (r) => { r.backend.identity.boot = { bootId: 'other', network: 'e48-net' } } }, 'reg-drift'],
    ['incomplete', { mutate: (r) => { delete r.backend.identity.process } }, 'reg-drift'],
    ['reuse-pid', { mutate: (r) => { r.backend.pid = '9999' } }, 'reg-drift'],
    ['gone-backend', { recs: { backend: null } }, 'reg-backend'],
    ['gone-shape', { recs: null }, 'reg-shape'],
    ['no-lifecycle', { lifecycle: [] }, 'reg-no-lifecycle'],
    ['first-pid', { lifecycle: [{ pid: 0 }] }, 'reg-first-pid'],
    ['lifecycle-mismatch', { lifecycle: [{ pid: 9999 }] }, 'reg-pid-mismatch'],
    ['pid-alive', { identity: { pid: 4242 } }, 'reg-pid-alive'],
  ]
  for (const row of cases) {
    const over = row[1]
    const box = custodyBox(p, over.lifecycle === undefined ? {} : { lifecycle: over.lifecycle })
    assert.equal(box.hold('mount', 'initial', 'N', () => 'v1'), 'v1', 'FIRST_HOLD: ' + row[0])
    if (over.bind !== false) {
      box.cfg.recs = custodyLiveRecs()
      box.cfg.observe = custodyAlive()
      box.bind({ pid: 4242 })
      box.cfg.observe = null
    }
    if (over.mutate !== undefined) over.mutate(box.cfg.recs)
    if (over.recs !== undefined) box.cfg.recs = over.recs
    if (over.identity !== undefined) box.cfg.identity = over.identity
    assert.throws(() => box.hold('mount', 'N-before-C', 'C', () => 'v2'),
      custodyRefused('mount', 'entry', row[2]), 'LATER: ' + row[0])
    assert.equal(box.state().holds, 1, 'NO_HOLD_ON_REFUSAL: ' + row[0])
  }
})

test('交锁绑定注入：唯一锚点后恰一次调用，旧路径零绑定字样', { skip: HIST_SKIP }, async () => {
  const withHistoryReturnDriver = await histDriver()
  const plan = await histPlan()
  const plain = await withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, plan.manifest)
  const out = await withHistoryReturnDriver(HIST_DRIVER, HIST_WORK, plan.manifest, '136')
  assert.equal(syntaxError(out), null)
  assert.equal(count(out, '    receipt.lifecycle.push(nStart)'), 1, 'BIND_ANCHOR_ONCE')
  assert.equal(count(out, '    e48CustodyBind(nStart)'), 1, 'BIND_CALL_ONCE')
  assert.ok(out.indexOf('    receipt.lifecycle.push(nStart)') < out.indexOf('    e48CustodyBind(nStart)'), 'BIND_AFTER_PUSH')
  assert.equal(count(out, 'let e48CustodyReg = null'), 1)
  assert.equal(count(out, 'let e48CustodyFirst = true'), 1)
  assert.equal(count(out, 'fams.lifecycle.coordination.v1'), 1, 'SCHEMA_IN_HELPER_ONLY')
  assert.equal(count(plain, 'e48CustodyBind'), 0, 'OLD_PATH_NO_BIND')
  assert.equal(count(out, 'console.log'), count(plain, 'console.log') + 1, 'NO_IDENTITY_PRINTED')
})
