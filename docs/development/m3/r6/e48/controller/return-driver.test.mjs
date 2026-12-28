// 实退驱动生成器定向自测：直接调用正式 withReturnDriver，不改 pin、不写替身、不起服务。
// 本机无 ../integration/plan.mjs 与已审补丁时整文件无法加载，只能过语法检查；
// 真实核查在 L0 隔离环境用已审补丁执行（../controller/... 两侧路径一致）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync, rmdirSync } from 'node:fs'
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
