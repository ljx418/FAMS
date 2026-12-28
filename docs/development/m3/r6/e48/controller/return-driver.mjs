// E48 实退驱动生成器：只在生成阶段读一次 B107 已审原补丁，把物理恢复块、
// beginReturnWindow 源码与同批 signal 私有闭包注入真实驱动；运行时不 eval 补丁，
// 运行时不引用 target（预算在生成期钉成常量），生成文本不再含原 NCRC 成功标签。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { beginReturnWindow } from './return-window.mjs'

const PATCH_REL = '../release/bplus/return-n-isolated.patch'
const PATCH_PIN = '23f36b963705758d31964c8ed8e879731e688d7e845aa855b5baaf3e358de2c8'
const SOURCE_PIN = 'cdcda5181a370184b6f6bf0120f97c36b7d9ec97596cc46b7434585a44703158'
const FIRST_LINES = 447
const RANGES = [[15, 23], [39, 91], [94, 216], [231, 380], [423, 432]]
const BUDGET = { kib: 62264, consolidated: 575, retained: 43, moves: [575, 652, 618] }
const RESTORED = '/tmp/target/backend/dist'
const NL = String.fromCharCode(10)

// 身份与签名：旧 B107 输入只认 e48-b107-control-ncrc / E48_B107_CONTROL，输出 e48-return-n / E48_RETURN_N；
// 历史修订版（joinKernel 固定身份 HIST）输入只认 e48-hist-control-ncrc / E48_HIST_CONTROL，
// 输出 e48-hist-return-n / E48_HIST_RETURN_N；两套签名互不串台。
const OLD_RECEIPT_IN = "const receipt = { lifecycle: [], phase: 'e48-b107-control-ncrc', startedAt: mark(), checks: [], findings: [], segments: [] }"
const OLD_RECEIPT_OUT = "const receipt = { lifecycle: [], phase: 'e48-return-n', startedAt: mark(), checks: [], findings: [], segments: [] }"
const OLD_CONSOLE_IN = "console.log('E48_B107_CONTROL ' + JSON.stringify(receipt))"
const OLD_CONSOLE_OUT = "console.log('E48_RETURN_N ' + JSON.stringify(receipt))"
const HIST_RECEIPT_IN = "const receipt = { lifecycle: [], phase: 'e48-hist-control-ncrc', startedAt: mark(), checks: [], findings: [], segments: [] }"
const HIST_RECEIPT_OUT = "const receipt = { lifecycle: [], phase: 'e48-hist-return-n', startedAt: mark(), checks: [], findings: [], segments: [] }"
const HIST_CONSOLE_IN = "console.log('E48_HIST_CONTROL ' + JSON.stringify(receipt))"
const HIST_CONSOLE_OUT = "console.log('E48_HIST_RETURN_N ' + JSON.stringify(receipt))"
const HIST_PHASE_IN = 'e48-hist-control-ncrc'
const HIST_LABEL_IN = 'E48_HIST_CONTROL'
const OLD_MARKERS = ['e48-b107-control-ncrc', 'E48_B107_CONTROL', "phase: 'e48-return-n'", 'E48_RETURN_N']
const HIST_OUT_MARKERS = ["phase: 'e48-hist-return-n'", 'E48_HIST_RETURN_N']
const HIST_PLAN_MODULE = '../release/bplus/candidate-plan.mjs'

// HIST 写门准入定位：只在 withHistoryReturnDriver 成品里、于两个唯一锚点注入只读小快照；
// withReturnDriver 不传 admission，B107 产物逐字节不变；不新增工具与导出。
// 只读、整体 try/catch 不掩盖主错，只打一行 E48_HIST_ADMISSION + JSON；叶值仅布尔/数字/固定枚举/null。
const ADMISSION_LABEL = 'E48_HIST_ADMISSION'
const ADMISSION_REGION_SIG = 'async function startVersion(cookie, version, leg, restored = null) {'
const ADMISSION_START_VARIANTS = [
  'const command = await restartOnce(cookie, version)',
  'const command = await restartOnce(cookie,version)',
]
const ADMISSION_SETTLE_VARIANTS = [
  'const done = await settle(cookie, command.body.commandId)',
  'const done = await settle(cookie,command.body.commandId)',
]
const ADMISSION_HEAD = [
  'const e48AdmErr = ["EACCES", "EBUSY", "ENOENT", "EPERM", "EAGAIN", "ETIMEDOUT", "writer_admission_busy", "cleanup_pending", "WRITER_ADMISSION_UNSAFE", "WRITER_ADMISSION_CONFLICT", "WRITER_ADMISSION_UNKNOWN"]',
  'const e48AdmCode = (e48AdmV) => {',
  '  const e48AdmC = e48AdmV !== null && typeof e48AdmV === "object" ? e48AdmV.code : e48AdmV',
  '  if (e48AdmC === null || e48AdmC === undefined) return null',
  '  return typeof e48AdmC === "string" && e48AdmErr.indexOf(e48AdmC) >= 0 ? e48AdmC : "other"',
  '}',
  'const e48AdmNum = (e48AdmV) => {',
  '  if (typeof e48AdmV === "number") return Number.isFinite(e48AdmV) ? e48AdmV : null',
  '  if (typeof e48AdmV === "string" && /^[0-9]+$/.test(e48AdmV)) {',
  '    const e48AdmN = Number(e48AdmV)',
  '    return Number.isSafeInteger(e48AdmN) ? e48AdmN : null',
  '  }',
  '  return null',
  '}',
  'const e48AdmLegs = ["initial", "C-failed-return-N", "N-before-C"]',
  'const e48AdmPids = []',
  'let e48AdmProbed = false',
  'const e48Adm = {',
  '  stage: e48AdmStage,',
  '  leg: typeof leg === "string" && e48AdmLegs.indexOf(leg) >= 0 ? leg : "other",',
  '  restored: typeof restored === "string" && restored.length > 0,',
  '  gatePresent: null, gateSize: null, gateNlink: null, gateBusy: null, gateKnown: null, gateError: null,',
  '  closed: null, dbMatches: null, procCount: null,',
  '  lockPresent: null, lockPid: null, lockPidLive: null,',
  '  regPresent: null, regPid: null, regPidLive: null, regMatchesLock: null,',
  '  ports: null, portsError: null',
  '}',
  'try {',
  '  const e48AdmG = typeof gateState === "function" ? gateState() : null',
  '  if (e48AdmG !== null && typeof e48AdmG === "object") {',
  '    const e48AdmSt = e48AdmG.stat',
  '    if (e48AdmSt !== null && typeof e48AdmSt === "object") {',
  '      e48Adm.gatePresent = true',
  '      e48Adm.gateSize = e48AdmNum(e48AdmSt.size)',
  '      e48Adm.gateNlink = e48AdmNum(e48AdmSt.nlink)',
  '    } else {',
  '      e48Adm.gatePresent = false',
  '    }',
  '    const e48AdmPb = e48AdmG.probe',
  '    if (e48AdmPb !== null && typeof e48AdmPb === "object") {',
  '      if (typeof e48AdmPb.busy === "boolean") e48Adm.gateBusy = e48AdmPb.busy',
  '      if (typeof e48AdmPb.known === "boolean") e48Adm.gateKnown = e48AdmPb.known',
  '      if (e48AdmPb.error !== null && e48AdmPb.error !== undefined) e48Adm.gateError = e48AdmCode(e48AdmPb.error)',
  '    }',
  '  }',
  '} catch (e) {}',
  'try {',
  '  e48Adm.closed = typeof fs === "object" && fs !== null && typeof fs.existsSync === "function" ? fs.existsSync("/etc/fams/paused-batch1-approved.d/legacy-task-exit.json") === true : null',
  '} catch (e) {}',
  'try {',
  '  e48Adm.dbMatches = typeof APP_DB === "string" && typeof APP_BACKEND === "string" ? APP_DB === APP_BACKEND + "/prisma/dev.db" : null',
  '} catch (e) {}',
  'try {',
  '  const e48AdmPs = typeof backendProcesses === "function" ? backendProcesses() : null',
  '  if (Array.isArray(e48AdmPs)) {',
  '    e48AdmProbed = true',
  '    for (const e48AdmP of e48AdmPs) {',
  '      if (e48AdmP !== null && typeof e48AdmP === "object" && Number.isSafeInteger(e48AdmP.pid) && e48AdmP.pid > 0) e48AdmPids.push(e48AdmP.pid)',
  '    }',
  '    e48Adm.procCount = e48AdmPids.length',
  '  }',
  '} catch (e) {}',
  'try {',
  '  const e48AdmW = typeof writerRecord === "function" ? writerRecord() : null',
  '  if (e48AdmW !== null && typeof e48AdmW === "object") {',
  '    e48Adm.lockPresent = e48AdmW.present === true',
  '    const e48AdmR = e48AdmW.record',
  '    if (e48AdmR !== null && typeof e48AdmR === "object" && Number.isSafeInteger(e48AdmR.pid) && e48AdmR.pid > 0) e48Adm.lockPid = e48AdmR.pid',
  '  }',
  '} catch (e) {}',
  'try {',
  '  const e48AdmRec = typeof pidRecords === "function" ? pidRecords() : null',
  '  const e48AdmBk = e48AdmRec !== null && typeof e48AdmRec === "object" ? e48AdmRec.backend : null',
  '  if (e48AdmBk !== null && typeof e48AdmBk === "object") {',
  '    const e48AdmV = e48AdmBk.pid',
  '    e48Adm.regPresent = typeof e48AdmV === "string" && e48AdmV.length > 0',
  '    if (e48Adm.regPresent && /^[0-9]+$/.test(e48AdmV)) {',
  '      const e48AdmN = Number(e48AdmV)',
  '      if (Number.isSafeInteger(e48AdmN) && e48AdmN > 0) e48Adm.regPid = e48AdmN',
  '    }',
  '  }',
  '} catch (e) {}',
  'try {',
  '  const e48AdmBp = typeof backendPort === "function" ? backendPort() : null',
  '  if (Array.isArray(e48AdmBp)) e48Adm.ports = e48AdmBp.length',
  '  else if (e48AdmBp !== null && typeof e48AdmBp === "object" && e48AdmBp.error !== null && e48AdmBp.error !== undefined) e48Adm.portsError = e48AdmCode(e48AdmBp.error)',
  '} catch (e) {}',
  'e48Adm.lockPidLive = e48Adm.lockPid === null || !e48AdmProbed ? null : e48AdmPids.indexOf(e48Adm.lockPid) >= 0',
  'e48Adm.regPidLive = e48Adm.regPid === null || !e48AdmProbed ? null : e48AdmPids.indexOf(e48Adm.regPid) >= 0',
  'e48Adm.regMatchesLock = e48Adm.regPid === null || e48Adm.lockPid === null ? null : e48Adm.regPid === e48Adm.lockPid',
]
const ADMISSION_EMIT = 'console.log("' + ADMISSION_LABEL + ' " + JSON.stringify(e48Adm))'
// 锚点一：restartOnce 之前——初始 N 与回退 N 都过 startVersion，同一锚点各采一次前置态。
const ADMISSION_PRE = [
  'try {',
  '  if (version === "N") {',
  '    const e48AdmStage = "pre"',
  ...ADMISSION_HEAD,
  '    ' + ADMISSION_EMIT,
  '  }',
  '} catch (e) {}',
]
// N 的最终状态不是 succeeded 时才采失败态，PID 仅作诊断。
const ADMISSION_POST = [
  'try {',
  '  const e48AdmBody = done !== null && typeof done === "object" && done.body !== null && typeof done.body === "object" ? done.body : null',
  '  const e48AdmEff = e48AdmBody !== null && e48AdmBody.effects !== null && typeof e48AdmBody.effects === "object" && e48AdmBody.effects.backend !== null && typeof e48AdmBody.effects.backend === "object" ? e48AdmBody.effects.backend.pid : null',
  '  const e48AdmStatusRaw = e48AdmBody !== null && typeof e48AdmBody.status === "string" ? e48AdmBody.status : null',
  '  const e48AdmOk = e48AdmStatusRaw === "succeeded"',
  '  if (version === "N" && !e48AdmOk) {',
  '    const e48AdmStage = "post"',
  ...ADMISSION_HEAD,
  '    e48Adm.cmdPid = null',
  '    try {',
  '      if (command !== null && typeof command === "object" && command.body !== null && typeof command.body === "object" && Number.isSafeInteger(command.body.pid) && command.body.pid > 0) e48Adm.cmdPid = command.body.pid',
  '    } catch (e) {}',
  '    e48Adm.effPid = Number.isSafeInteger(e48AdmEff) && e48AdmEff > 0 ? e48AdmEff : null',
  '    e48Adm.cmdPidLive = e48Adm.cmdPid === null || !e48AdmProbed ? null : e48AdmPids.indexOf(e48Adm.cmdPid) >= 0',
  '    e48Adm.effPidLive = e48Adm.effPid === null || !e48AdmProbed ? null : e48AdmPids.indexOf(e48Adm.effPid) >= 0',
  '    e48Adm.regMatchesCmd = e48Adm.regPid === null || e48Adm.cmdPid === null ? null : e48Adm.regPid === e48Adm.cmdPid',
  '    const e48AdmStats = ["succeeded", "failed", "completed", "pending", "running", "queued", "aborted", "cleanup_pending"]',
  '    e48Adm.status = e48AdmStatusRaw === null ? null : (e48AdmStats.indexOf(e48AdmStatusRaw) >= 0 ? e48AdmStatusRaw : "other")',
  '    let e48AdmHit = null',
  '    let e48AdmHits = 0',
  '    let e48AdmOther = false',
  '    if (e48AdmBody !== null) {',
  '      for (const e48AdmKey of ["code", "error", "errorCode", "reason", "failure"]) {',
  '        const e48AdmRaw = e48AdmBody[e48AdmKey]',
  '        const e48AdmCd = e48AdmRaw !== null && typeof e48AdmRaw === "object" ? e48AdmRaw.code : e48AdmRaw',
  '        if (typeof e48AdmCd === "string" && e48AdmCd.length > 0) {',
  '          e48AdmHits += 1',
  '          if (e48AdmErr.indexOf(e48AdmCd) >= 0) { if (e48AdmHit === null) e48AdmHit = e48AdmCd } else { e48AdmOther = true }',
  '        }',
  '      }',
  '    }',
  '    e48Adm.code = e48AdmHit !== null ? e48AdmHit : (e48AdmOther ? "other" : null)',
  '    e48Adm.codeHits = e48AdmHits',
  '    ' + ADMISSION_EMIT,
  '  }',
  '} catch (e) {}',
]

// 准入定位：只在 startVersion 体内认唯一一对锚点（两种空格都认），以顶格 } 或下一顶格函数声明为界；缺/重拒绝，其它函数不碰。
const admissionRegion = (text) => {
  const lines = text.split(NL)
  const at = lines.findIndex((l) => l.trim() === ADMISSION_REGION_SIG)
  assert.ok(at >= 0, 'ADMISSION_REGION: startVersion')
  let end = at + 1
  while (end < lines.length && lines[end] !== '}' &&
    !/^(?:export\s+)?(?:async\s+)?function\s/.test(lines[end])) end += 1
  assert.ok(end < lines.length, 'ADMISSION_REGION: end')
  return {
    head: lines.slice(0, at + 1).join(NL) + NL,
    region: lines.slice(at + 1, end).join(NL),
    tail: NL + lines.slice(end).join(NL),
  }
}
const admissionAnchor = (region, variants) => {
  const hits = []
  for (const variant of variants) {
    let at = region.indexOf(variant)
    while (at >= 0) {
      hits.push({ at: at, variant: variant })
      at = region.indexOf(variant, at + variant.length)
    }
  }
  assert.equal(hits.length, 1, 'ANCHOR_NOT_UNIQUE: ' + (hits.length > 0 ? hits[0].variant : variants[0]))
  const at = hits[0].at
  const pad = region.slice(region.lastIndexOf(NL, at - 1) + 1, at)
  const indent = /^[ \t]*$/.test(pad) && pad.length > 0 ? pad : ' '
  return { at: at, variant: hits[0].variant, pad: pad, indent: indent }
}
const admissionInject = (text, pre, post) => {
  const parts = admissionRegion(text)
  const a = admissionAnchor(parts.region, ADMISSION_START_VARIANTS)
  const b = admissionAnchor(parts.region, ADMISSION_SETTLE_VARIANTS)
  assert.ok(b.at >= a.at + a.variant.length, 'ADMISSION_ORDER')
  const blockA = pre.map((l) => (l.length > 0 ? a.indent + l : l)).join(NL)
  const blockB = post.map((l) => (l.length > 0 ? b.indent + l : l)).join(NL)
  return parts.head +
    parts.region.slice(0, a.at) + blockA + NL + a.pad + a.variant +
    parts.region.slice(a.at + a.variant.length, b.at + b.variant.length) +
    NL + blockB + parts.region.slice(b.at + b.variant.length) +
    parts.tail
}

const firstFileSource = (patch) => {
  assert.ok(Buffer.isBuffer(patch), 'PATCH_NOT_BUFFER')
  const added = patch.toString('utf8').split(NL).slice(3, 3 + FIRST_LINES)
  assert.equal(added.length, FIRST_LINES, 'FIRST_FILE_LINES')
  assert.ok(added.every((l) => l.startsWith('+')), 'FIRST_FILE_PLUS')
  const source = added.map((l) => l.slice(1)).join(NL) + NL
  assert.equal(createHash('sha256').update(source).digest('hex'), SOURCE_PIN, 'SOURCE_PIN')
  return source
}

const extract = (source) => {
  const lines = source.split(NL)
  assert.ok(lines.length >= 432, 'SOURCE_TOO_SHORT')
  const out = []
  for (const [a, b] of RANGES) {
    for (let i = a; i <= b; i += 1) out.push(lines[i - 1])
  }
  return out.map((l) => l.replace(/^(\s*)export(?:\s+|(?=\{))/, '$1'))
}

const once = (text, from, to) => {
  assert.equal(text.split(from).length - 1, 1, 'ANCHOR_NOT_UNIQUE: ' + from)
  return text.split(from).join(to)
}

const after = (text, anchor, lines) => once(text, anchor, anchor + NL + lines.join(NL))

// 隔离注入用全库只读窗口核对助手：必须自包含（.toString() 内联），依赖全部由 deps 传入；
// 每次 capture 独立打开固定 APP_DB 的只读连接，在独立短只读事务内读 schema 与全部表
// （含 sqlite_ 内部表），finally 关闭；不把 db 当连接、不跨重启持有、不吞 BEGIN/ROLLBACK 错误；
// 固定行按列名严格绑定（userId/workflowKey/profileVersion/isActive，id 唯一非空），不做跨字段字符串匹配；
// updatedAt 只认整数毫秒或严格 ISO，前后同单位、严格递增且落在 [t0,t1] 内，不做整秒放宽；
// 拒绝时先打仅字段与阶段的诊断再抛错，不吞错。
function e48DbWindows(deps) {
  const DatabaseSync = deps.DatabaseSync
  const APP_DB = deps.APP_DB
  const createHash = deps.createHash
  const NL = String.fromCharCode(10)
  const US = String.fromCharCode(31)
  const TARGET_TABLE = 'AnalysisWorkflowProfile'
  const TARGET_COLUMN = 'updatedAt'
  const ID_COLUMN = 'id'
  const ACTIVE_COLUMN = 'isActive'
  const KEY_COLUMNS = ['userId', 'workflowKey', 'profileVersion']
  const KEY_VALUES = ['default', 'alipay_complete_research', '1.6.0']
  const REQUIRED = [ID_COLUMN, KEY_COLUMNS[0], KEY_COLUMNS[1], KEY_COLUMNS[2], ACTIVE_COLUMN, TARGET_COLUMN]
  const MS_FLOOR = 100000000000
  const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/
  const snaps = new Map()
  const refuse = (segment, stage, field) => {
    console.log('E48_DB_WINDOW_DIAG ' + JSON.stringify({ segment: segment, stage: stage, field: field }))
    throw new Error('E48_DB_WINDOW_REFUSED: ' + segment + ':' + stage + ':' + field)
  }
  if (typeof DatabaseSync !== 'function') refuse('init', 'deps', 'DatabaseSync')
  if (typeof APP_DB !== 'string' || APP_DB.length === 0) refuse('init', 'deps', 'APP_DB')
  if (typeof createHash !== 'function') refuse('init', 'deps', 'createHash')
  const quote = (id) => '"' + String(id).split('"').join('""') + '"'
  const code = (segment, table, column, v) => {
    if (v === null) return 'null'
    const t = typeof v
    if (t === 'number') {
      if (!Number.isFinite(v)) refuse(segment, 'value', table + '.' + column)
      return 'n:' + String(v)
    }
    if (t === 'bigint') return 'b:' + v.toString()
    if (t === 'string') return 's:' + JSON.stringify(v)
    if (v instanceof Uint8Array) {
      let h = ''
      for (let i = 0; i < v.length; i += 1) h += (v[i] < 16 ? '0' : '') + v[i].toString(16)
      return 'x:' + h
    }
    refuse(segment, 'value', table + '.' + column)
    return ''
  }
  const capture = (label) => {
    if (typeof label !== 'string' || label.length === 0) refuse(String(label), 'capture', 'label')
    if (snaps.has(label)) refuse(label, 'capture', 'duplicate')
    const conn = new DatabaseSync(APP_DB, { readOnly: true })
    let master = null
    const tables = []
    try {
      conn.exec('BEGIN')
      let inner = null
      try {
        master = conn.prepare('SELECT type, name, tbl_name, sql FROM sqlite_master').all()
          .map((m) => ({ type: String(m.type), name: String(m.name), tbl_name: String(m.tbl_name), sql: m.sql === null ? null : String(m.sql) }))
          .sort((x, y) => { const a = x.type + US + x.name; const b = y.type + US + y.name; return a < b ? -1 : (a > b ? 1 : 0) })
        for (const m of master) {
          if (m.type !== 'table') continue
          const cols = conn.prepare('PRAGMA table_info(' + quote(m.name) + ')').all()
            .map((c) => ({ cid: Number(c.cid), name: String(c.name), type: String(c.type), notnull: Number(c.notnull), dflt: c.dflt_value === null ? null : String(c.dflt_value), pk: Number(c.pk) }))
            .sort((x, y) => x.cid - y.cid)
          if (cols.length === 0) refuse(label, 'columns', m.name)
          let order = 'rowid'
          if (/WITHOUT\s+ROWID/i.test(String(m.sql === null ? '' : m.sql))) {
            const pk = cols.filter((c) => c.pk > 0).sort((x, y) => x.pk - y.pk).map((c) => quote(c.name))
            if (pk.length === 0) refuse(label, 'order', m.name)
            order = pk.join(', ')
          }
          const rows = conn.prepare('SELECT * FROM ' + quote(m.name) + ' ORDER BY ' + order).all()
          const raw = []
          const coded = []
          for (const row of rows) {
            const r = []
            const c = []
            for (const col of cols) {
              if (!Object.prototype.hasOwnProperty.call(row, col.name)) refuse(label, 'value', m.name + '.' + col.name)
              const v = row[col.name]
              r.push(v)
              c.push(code(label, m.name, col.name, v))
            }
            raw.push(r)
            coded.push(c)
          }
          tables.push({ name: m.name, cols: cols, raw: raw, coded: coded })
        }
      } catch (e) {
        inner = e
      }
      try { conn.exec('ROLLBACK') } catch (e2) { if (!inner) throw e2 }
      if (inner) throw inner
    } finally {
      conn.close()
    }
    const h = createHash('sha256')
    for (const m of master) h.update('M' + JSON.stringify(m) + NL)
    for (const t of tables) {
      h.update('T' + t.name + NL + JSON.stringify(t.cols) + NL)
      for (const r of t.coded) h.update('R' + r.join(US) + NL)
    }
    const digest = h.digest('hex')
    snaps.set(label, { label: label, master: master, tables: tables, digest: digest })
    return digest
  }
  const parseTs = (v) => {
    if (typeof v === 'number') {
      if (!Number.isSafeInteger(v) || v < MS_FLOOR) return null
      return { unit: 'ms-int', ms: v }
    }
    if (typeof v === 'bigint') {
      const n = Number(v)
      if (!Number.isSafeInteger(n) || n < MS_FLOOR) return null
      return { unit: 'ms-int', ms: n }
    }
    if (typeof v === 'string') {
      if (!ISO.test(v)) return null
      const t = Date.parse(v)
      if (!Number.isFinite(t) || t < MS_FLOOR) return null
      return { unit: 'iso', ms: t }
    }
    return null
  }
  const isOne = (v) => (typeof v === 'number' && v === 1) || (typeof v === 'bigint' && v === 1n)
  const locate = (segment, snap) => {
    const t = snap.tables.find((x) => x.name === TARGET_TABLE)
    if (!t) refuse(segment, 'fixed-row', 'target-table-missing')
    const at = new Map(t.cols.map((c, i) => [c.name, i]))
    for (const name of REQUIRED) if (!at.has(name)) refuse(segment, 'fixed-row', name)
    const hits = []
    for (let i = 0; i < t.raw.length; i += 1) {
      const row = t.raw[i]
      let ok = isOne(row[at.get(ACTIVE_COLUMN)])
      for (let k = 0; k < KEY_COLUMNS.length && ok; k += 1) {
        if (row[at.get(KEY_COLUMNS[k])] !== KEY_VALUES[k]) ok = false
      }
      if (ok) hits.push(i)
    }
    if (hits.length !== 1) refuse(segment, 'fixed-row', hits.length === 0 ? 'missing' : 'ambiguous')
    const index = hits[0]
    const idv = t.raw[index][at.get(ID_COLUMN)]
    if (idv === null || idv === undefined || (typeof idv === 'string' && idv.length === 0)) {
      refuse(segment, 'fixed-row', 'id-empty')
    }
    const idCode = t.coded[index][at.get(ID_COLUMN)]
    let same = 0
    for (let i = 0; i < t.coded.length; i += 1) if (t.coded[i][at.get(ID_COLUMN)] === idCode) same += 1
    if (same !== 1) refuse(segment, 'fixed-row', 'id-duplicate')
    return { index: index, idCode: idCode }
  }
  const verify = (segment, mode, beforeLabel, afterLabel, window) => {
    if (typeof segment !== 'string' || segment.length === 0) refuse(String(segment), 'verify', 'segment')
    if (mode !== 'strict' && mode !== 'maintenance') refuse(segment, 'verify', 'mode')
    if (beforeLabel === afterLabel) refuse(segment, 'verify', 'self-compare')
    const a = snaps.get(beforeLabel)
    const b = snaps.get(afterLabel)
    if (!a) refuse(segment, 'verify', 'before-missing')
    if (!b) refuse(segment, 'verify', 'after-missing')
    const mapA = new Map(a.tables.map((t) => [t.name, t]))
    const mapB = new Map(b.tables.map((t) => [t.name, t]))
    const namesA = a.tables.map((t) => t.name)
    const namesB = b.tables.map((t) => t.name)
    const diffTables = []
    if (JSON.stringify(namesA) !== JSON.stringify(namesB)) {
      for (const n of namesA.filter((x) => !mapB.has(x)).concat(namesB.filter((x) => !mapA.has(x)))) {
        diffTables.push({ table: n, columns: ['(table-set)'] })
      }
    }
    if (JSON.stringify(a.master) !== JSON.stringify(b.master)) {
      const n = Math.min(a.master.length, b.master.length)
      let hit = false
      for (let i = 0; i < n; i += 1) {
        if (JSON.stringify(a.master[i]) !== JSON.stringify(b.master[i])) {
          diffTables.push({ table: a.master[i].type + ':' + a.master[i].name, columns: ['(structure)'] })
          hit = true
        }
      }
      if (!hit) diffTables.push({ table: 'sqlite_master', columns: ['(structure)'] })
    }
    const cells = []
    for (const name of namesA) {
      const ta = mapA.get(name)
      const tb = mapB.get(name)
      if (!tb) continue
      if (JSON.stringify(ta.cols) !== JSON.stringify(tb.cols)) { diffTables.push({ table: name, columns: ['(structure)'] }); continue }
      if (ta.coded.length !== tb.coded.length) { diffTables.push({ table: name, columns: ['(rowcount)'] }); continue }
      const changed = new Set()
      for (let i = 0; i < ta.coded.length; i += 1) {
        for (let j = 0; j < ta.cols.length; j += 1) {
          if (ta.coded[i][j] !== tb.coded[i][j]) {
            changed.add(ta.cols[j].name)
            cells.push({ table: name, row: i, col: j, column: ta.cols[j].name, before: ta.raw[i][j], after: tb.raw[i][j] })
          }
        }
      }
      if (changed.size > 0) diffTables.push({ table: name, columns: Array.from(changed).sort() })
    }
    const changedAny = diffTables.length > 0
    if (mode === 'strict') {
      if (changedAny) refuse(segment, 'strict', diffTables[0].table + '.' + diffTables[0].columns[0])
    } else {
      const la = locate(segment, a)
      const lb = locate(segment, b)
      if (la.idCode !== lb.idCode || la.index !== lb.index) refuse(segment, 'fixed-row', 'identity-changed')
      if (changedAny) {
        if (diffTables.length !== 1) refuse(segment, 'maintenance', 'multi-table')
        const only = diffTables[0]
        if (only.table !== TARGET_TABLE) refuse(segment, 'maintenance', only.table)
        if (only.columns.length !== 1 || only.columns[0] !== TARGET_COLUMN) refuse(segment, 'maintenance', TARGET_TABLE + '.' + only.columns[0])
        if (cells.length !== 1) refuse(segment, 'maintenance', 'multi-cell')
        const cell = cells[0]
        if (cell.table !== TARGET_TABLE || cell.column !== TARGET_COLUMN || cell.row !== la.index) {
          refuse(segment, 'maintenance', TARGET_TABLE + '.' + cell.column)
        }
        const t0 = Number(window && window.t0)
        const t1 = Number(window && window.t1)
        if (!Number.isFinite(t0) || !Number.isFinite(t1) || t1 < t0) refuse(segment, 'window', 'bounds')
        const pb = parseTs(cell.before)
        const pa = parseTs(cell.after)
        if (!pb || !pa) refuse(segment, 'timestamp', TARGET_TABLE + '.' + TARGET_COLUMN)
        if (pb.unit !== pa.unit) refuse(segment, 'unit', TARGET_TABLE + '.' + TARGET_COLUMN)
        if (!(pa.ms > pb.ms)) refuse(segment, 'order', TARGET_TABLE + '.' + TARGET_COLUMN)
        if (!(pa.ms >= t0 && pa.ms <= t1)) refuse(segment, 'window', TARGET_TABLE + '.' + TARGET_COLUMN)
      }
    }
    return {
      segment: segment,
      mode: mode,
      tables: a.tables.length,
      diffTables: diffTables.map((d) => ({ table: d.table, columns: d.columns })),
      digests: { before: a.digest, after: b.digest },
      changed: changedAny,
      allowed: true
    }
  }
  return { capture: capture, verify: verify }
}

// 共用内核：补丁取件、物理恢复块注入与全部锚点改写只此一份；旧 B107 与历史修订版只在预算、
// 首段移动数与身份签名上不同，其余产物文本逐字节相同。
const generate = (text, options) => {
  const { budget, firstMoves, receiptIn, receiptOut, consoleIn, consoleOut, admission } = options
  const patch = read(fileURLToPath(new URL(PATCH_REL, import.meta.url)), PATCH_PIN)
  const body = extract(firstFileSource(patch))
  assert.ok(body.some((l) => /SIGNAL_SOURCES\.includes/.test(l)), 'SIGNAL_SOURCES_USE')
  assert.ok(body.every((l) => !/^\s*(?:const|let|var)\s+SIGNAL_SOURCES\s*=/.test(l)), 'SIGNAL_SOURCES_DEFINED')
  const block = [
    "const here = (await import('node:url')).fileURLToPath(import.meta.url), staged = '/work/e48-tools/e48-control-k11.mjs'",
    'assert.equal(here, staged)',
    "const shared = await import('./slots.mjs')",
    "const { compact, digest, direction, inventory, phase } = await import('./compact.mjs')",
    "const SIGNAL_SOURCES = Object.freeze(['e48-return-window'])",
    ...body,
    "const digestOf = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')",
    beginReturnWindow.toString(),
    e48DbWindows.toString(),
    "const assertReviewContract = (review, id) => {",
    "  assert.ok(review && typeof review === 'object', 'REVIEW_MISSING')",
    "  assert.equal(review.id, review.reviewId, 'REVIEW_ID')",
    "  assert.equal(review.reviewId, id, 'REVIEW_ID')",
    "  assert.equal(review.http, 200, 'REVIEW_HTTP')",
    "  assert.equal(review.userId, 'default', 'REVIEW_USER')",
    "  assert.equal(review.status, 'completed', 'REVIEW_STATUS')",
    "  assert.equal(review.operationStatus, 'completed', 'REVIEW_OPERATION_STATUS')",
    "  assert.equal(review.operationId, 'op-' + id, 'REVIEW_OPERATION_ID')",
    "  assert.equal(review.reportReviewId, id, 'REVIEW_REPORT_ID')",
    "  assert.equal(review.hasOneClickWorkflow, true, 'REVIEW_WORKFLOW')",
    '  return review',
    '}',
    'const bindReturnSignal = (evidence, nStart, effectDigest) => {',
    "  assert.ok(evidence && evidence.schema === 'e48.return-window.evidence.v1', 'NO_EVIDENCE')",
    "  assert.equal(evidence.observer.beforeDigest, evidence.observer.afterDigest, 'WINDOW_DRIFT')",
    "  assert.equal(evidence.observer.ledgerEvents, 0, 'LEDGER_EVENTS')",
    "  assert.deepEqual(evidence.ledger0, evidence.ledger, 'LEDGER_ANCHOR')",
    "  assert.deepEqual(evidence.report.nCommandIds, evidence.nCommandIds, 'COMMAND_CHAIN')",
    "  assert.equal(evidence.report.ledgerDigest, evidence.ledger.digest, 'LEDGER_CHAIN')",
    "  assert.equal(evidence.controllerPid, receipt.boot.controllerPid, 'CONTROLLER_CHAIN')",
    "  assert.ok(Array.isArray(evidence.nCommandIds) && evidence.nCommandIds.length === 2, 'NO_LEG1')",
    "  assert.equal(nStart.writerLock.present, true, 'NO_WRITER_LOCK')",
    "  assert.equal(nStart.writerLock.pid, nStart.pid, 'WRITER_PID')",
    '  const effects = evidence.probes.backend + evidence.probes.ports + evidence.probes.lifecycle',
    "  assert.equal(effects, 0, 'EXTERNAL_EFFECTS')",
    '  const peak = 1 + evidence.probes.writers',
    "  assert.equal(peak, 1, 'DUAL_WRITER')",
    '  const signal = {',
    '    source: SIGNAL_SOURCES[0],',
    '    proof: {',
    '      effects: digestOf([evidence.probes, evidence.observer.beforeDigest,',
    '        evidence.observer.afterDigest, effectDigest]),',
    '      failure: digestOf([evidence.report.requestId, evidence.report.commandId]),',
    '      writer: digestOf([evidence.nCommandIds, evidence.controllerPid]),',
    '      ledger: evidence.ledger.digest,',
    '      version: evidence.report.loadedDigest,',
    '    },',
    '    writer: {',
    '      holder: digestOf([nStart.pid, nStart.writerLock.nonce]),',
    '      exit: digestOf([evidence.ledger0.digest, evidence.observer.afterDigest]),',
    '      peakWriters: peak,',
    '    },',
    '    externalEffects: effects,',
    "    outcome: 'no-write',",
    '  }',
    "  assert.equal(SIGNAL_SOURCES.length, 1, 'SIGNAL_SOURCES')",
    '  signal[BOUND] = true',
    '  return signal',
    '}',
  ]
  let out = text
  out = after(out, 'let earlyPrior = null', [
    'let returnWindowClose = null',
    'let returnBefore = null',
    'let restoredConsumed = 0',
    'let e48DbWindowsLog = []',
  ])
  out = after(out, 'async function diagnose() {', block)
  out = once(out, 'function mountDist(version) {', 'function mountDist(version, restored = null) {')
  out = once(out, 'const dir = attachSlot(version, wrote)',
    'const dir = restored === null ? attachSlot(version, wrote) : (' +
    "assert.equal(version, 'N', 'RESTORED_ONLY_N'), " +
    "assert.equal(wrote, false, 'RESTORED_NO_WRITE'), " +
    "assert.equal(restored, '" + RESTORED + "', 'RESTORED_ROOT'), " +
    "assert.equal(mounted, null, 'RESTORED_UNMOUNTED'), " +
    'restoredConsumed += 1, ' +
    "assert.equal(restoredConsumed, 1, 'RESTORED_ONCE'), restored)")
  out = once(out, 'async function startVersion(cookie, version, leg) {',
    'async function startVersion(cookie, version, leg, restored = null) {')
  out = once(out, 'const loaded = mountDist(version)', 'const loaded = mountDist(version, restored)')
  out = once(out, receiptIn, receiptOut)
  out = after(out, "await web.online('N')", [
    "    assertReviewContract(history[0], 'buy')",
    "    assertReviewContract(history[1], 'vol')",
  ])
  out = once(out, "    const nStop = await stopVersion(cookie, 'N-before-C')",
    '    const e48DbWin = e48DbWindows({ DatabaseSync: DatabaseSync, APP_DB: APP_DB, createHash: createHash })' + NL +
    "    e48DbWin.capture('n-before-stop')" + NL +
    '    const e48StopWin0 = Date.now()' + NL +
    '    const returnT0 = mark()' + NL +
    "    assert.equal(effects(), nBefore, 'EFFECTS_BEFORE_STOP')" + NL +
    "    const nStop = await stopVersion(cookie, 'N-before-C')" + NL +
    '    const e48StopWin1 = Date.now()')
  out = after(out, 'earlyPrior = { nStart: nStart, nStop: nStop }', [
    "    e48DbWin.capture('n-after-stop')",
    "    e48DbWindowsLog.push(e48DbWin.verify('n-stop', 'maintenance', 'n-before-stop', 'n-after-stop', { t0: e48StopWin0, t1: e48StopWin1 }))",
    '    const e48EffectsAfterStop = effects()',
    '    returnBefore = { buy: history[0], vol: history[1] }',
    '    returnWindowClose = await beginReturnWindow(nStart, nStop, receipt.boot.controllerPid)',
    "    assert.equal(typeof returnWindowClose, 'function', 'NO_WINDOW')",
  ])
  out = after(out, "console.log('E48_PRESTART ' + JSON.stringify(report))", [
    '        if (returnWindowClose) {',
    '          const evidence = await returnWindowClose(prior, loaded, command, done.body)',
    '          const owner = [fs.statSync(APP_DIST).dev, fs.statSync(APP_DIST).ino]',
    "          assert.deepEqual(owner, mounted, 'C_MOUNT_OWNER')",
    "          assert.equal(layerDigest(APP_DIST).digest, loaded.digest, 'C_MOUNT_DIGEST')",
    '          umount(APP_DIST)',
    '          mounted = null',
    "          return { version: 'C', loaded: loaded, failed: true, status: 'failed',",
    '            commandId: command.body.commandId, evidence: evidence,',
    '            request: { command: command, done: done.body }, transitions: [] }',
    '        }',
  ])
  const lines = out.split(NL)
  const cLine = "const cStart = await startVersion(cookie, 'C', 'N-before-C')"
  const tLine = 'receipt.timings = { startC: cStart.transitions'
  const iC = lines.findIndex((l) => l.trim() === cLine)
  const iT = lines.findIndex((l) => l.trim().startsWith(tLine))
  assert.equal(lines.filter((l) => l.trim() === cLine).length, 1, 'C_START_ANCHOR')
  assert.equal(lines.filter((l) => l.trim().startsWith(tLine)).length, 1, 'TIMINGS_ANCHOR')
  assert.ok(iC >= 0 && iT > iC, 'SEGMENT_ORDER')
  const segment = [
    '    receipt.lifecycle.push(cStart)',
    "    assert.equal(cStart.failed, true, 'NOT_A_C_FAILURE')",
    "    assert.equal(cStart.status, 'failed', 'NOT_A_C_FAILURE')",
    '    const evidence = cStart.evidence',
    "    assert.equal(evidence.report.commandId, cStart.commandId, 'COMMAND_ID')",
    "    assert.deepEqual(evidence.nCommandIds, [nStart.commandId, nStop.commandId], 'LEG_IDS')",
    "    assert.deepEqual(evidence.ledger0, evidence.ledger, 'LEDGER_ANCHOR')",
    "    assert.equal(evidence.observer.ledgerEvents, 0, 'LEDGER_EVENTS')",
    '    const effectsTicket = effects()',
    "    assert.equal(effectsTicket, e48EffectsAfterStop, 'EFFECTS_C_WINDOW')",
    "    e48DbWin.capture('c-decision')",
    "    e48DbWindowsLog.push(e48DbWin.verify('c-window-stop-to-decision', 'strict', 'n-after-stop', 'c-decision'))",
    '    const world = stagedWorld()',
    '    const prepared = await livePrepared(world)',
    '    const manifest = { budget: ' + JSON.stringify(budget) + ', kib: ' + budget.kib + ' }',
    '    const signal = bindReturnSignal(evidence, nStart, digestOf([e48EffectsAfterStop, effectsTicket]))',
    '    const ticket = returnTicket(world, { manifest: manifest, prepared: prepared, signal: signal })',
    "    e48DbWin.capture('before-return')",
    "    e48DbWindowsLog.push(e48DbWin.verify('c-window-decision-to-return', 'strict', 'c-decision', 'before-return'))",
    "    assert.equal(effects(), effectsTicket, 'EFFECTS_BEFORE_RETURN')",
    '    const first = returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket })',
    "    assert.equal(first.moved, " + firstMoves + ", 'MOVED')",
    "    assert.equal(first.preimage, first.postimage, 'PREIMAGE')",
    "    assert.equal(first.restored, true, 'FIRST_RESTORED')",
    '    const again = returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket })',
    "    assert.equal(again.moved, 0, 'NOT_IDEMPOTENT')",
    "    assert.equal(again.restored, first.restored, 'RESTORED')",
    "    assert.deepEqual(stoppedLedger(), evidence.ledger, 'LEDGER_BEFORE_N')",
    "    e48DbWin.capture('n-before-restart')",
    "    e48DbWindowsLog.push(e48DbWin.verify('c-window-return-to-restart', 'strict', 'before-return', 'n-before-restart'))",
    "    assert.equal(effects(), effectsTicket, 'EFFECTS_BEFORE_RESTART')",
    '    const e48RestartWin0 = Date.now()',
    "    const nAgain = await startVersion(cookie, 'N', 'C-failed-return-N', world.active + '/backend/dist')",
    '    backendUp = true',
    '    receipt.lifecycle.push(nAgain)',
    "    assert.ok(Number.isSafeInteger(nAgain.pid) && nAgain.pid > 0, 'N_PID')",
    "    assert.ok(nAgain.writerLock && typeof nAgain.writerLock.nonce === 'string' &&",
    "      nAgain.writerLock.nonce.trim().length > 0, 'N_NONCE')",
    "    assert.equal(nAgain.writerLock.pid, nAgain.pid, 'N_WRITER_PID')",
    "    assert.equal(nAgain.gate.busy, true, 'N_GATE')",
    "    assert.notEqual(nAgain.pid, nStart.pid, 'PID_REPLAY')",
    "    assert.notEqual(nAgain.writerLock.nonce, nStart.writerLock.nonce, 'NONCE_REPLAY')",
    "    assert.equal(nAgain.loaded.digest, nStart.loaded.digest, 'N_DIGEST')",
    "    await web.online('N')",
    "    e48DbWin.capture('n-after-restart')",
    '    const e48RestartWin1 = Date.now()',
    "    e48DbWindowsLog.push(e48DbWin.verify('n-restart', 'maintenance', 'n-before-restart', 'n-after-restart', { t0: e48RestartWin0, t1: e48RestartWin1 }))",
    '    const e48EffectsAfterRestart = effects()',
    '    const returnAfter = {',
    "      buy: assertReviewContract(await readReview(BACKEND, 'buy'), 'buy'),",
    "      vol: assertReviewContract(await readReview(BACKEND, 'vol'), 'vol'),",
    '    }',
    "    e48DbWin.capture('after-reads')",
    "    e48DbWindowsLog.push(e48DbWin.verify('n-readback', 'strict', 'n-after-restart', 'after-reads'))",
    "    assert.equal(effects(), e48EffectsAfterRestart, 'EFFECTS_AFTER_RESTART_READS')",
    "    assert.deepEqual(returnAfter, returnBefore, 'REVIEW_DRIFT')",
    '    const returnElapsed = mark() - returnT0',
    "    assert.ok(returnElapsed <= 300000, 'ELAPSED')",
    '    receipt.returnN = { evidence: evidence, ticket: ticket, moved: first.moved,',
    '      batch: first.batch, preimage: first.preimage, postimage: first.postimage,',
    '      restored: first.restored, againRestored: again.restored, againMoved: again.moved,',
    '      before: returnBefore, after: returnAfter, dbWindows: e48DbWindowsLog,',
    '      elapsed: returnElapsed }',
  ]
  out = [...lines.slice(0, iC + 1), ...segment, ...lines.slice(iT + 1)].join(NL)
  out = once(out, '  } finally {' + NL + '    if (backendUp && cookie) {',
    '  } finally {' + NL +
    '    if (returnWindowClose) await returnWindowClose.cancel()' + NL +
    '    if (backendUp && cookie) {')
  out = once(out, "const finalStop = await stopVersion(cookie, 'C-final')",
    "const finalStop = await stopVersion(cookie, 'N-final')")
  out = once(out,
    "  need('N/C/R/C handoffs', receipt.lifecycle.map(s => s.version ?? s.label).join(',') ===" + NL +
    "    'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final')",
    "  need('N/C-failed/N handoffs', receipt.lifecycle.map(s => s.version ?? s.label).join(',') ===" + NL +
    "    'N,N-before-C,C,N,N-final')" + NL +
    "  need('return-n unique ids', receipt.lifecycle.length === 5 &&" + NL +
    "    receipt.lifecycle.every(s => typeof s.commandId === 'string' && s.commandId.length > 0) &&" + NL +
    "    new Set(receipt.lifecycle.map(s => s.commandId)).size === 5)" + NL +
    "  need('return-n failed position', receipt.lifecycle[2].failed === true &&" + NL +
    "    receipt.lifecycle[2].status === 'failed')")
  out = once(out, consoleIn, consoleOut)
  if (admission === true) out = admissionInject(out, ADMISSION_PRE, ADMISSION_POST)
  return out
}

export function withReturnDriver(text, budget) {
  assert.equal(typeof text, 'string')
  assert.deepEqual(budget, BUDGET, 'RETURN_BUDGET')
  return generate(text, {
    budget: BUDGET,
    firstMoves: BUDGET.moves[0],
    receiptIn: OLD_RECEIPT_IN,
    receiptOut: OLD_RECEIPT_OUT,
    consoleIn: OLD_CONSOLE_IN,
    consoleOut: OLD_CONSOLE_OUT,
  })
}

// 历史修订版失败退 N 驱动：只做生成器，未接入实际控制器、未启用。
// 预算与移动数一律取自 buildHistoryPlan(work) 的已核重算；调用者给不出预算、作用域、变化行或注入函数，
// 也不得用第四个参数或任何可选开关绕过核验。
export async function withHistoryReturnDriver(text, work, expectedManifest) {
  assert.equal(arguments.length, 3, 'HISTORY_ARGS')
  for (const value of [text, work, expectedManifest]) {
    assert.notEqual(typeof value, 'function', 'INJECTED_FUNCTION')
  }
  assert.equal(typeof text, 'string', 'HISTORY_TEXT')
  assert.equal(typeof work, 'string', 'HISTORY_WORK')
  assert.ok(work.length > 0, 'HISTORY_WORK')
  assert.ok(expectedManifest !== null && typeof expectedManifest === 'object' && !Array.isArray(expectedManifest),
    'HISTORY_MANIFEST')
  // 身份隔离：输入只认 HIST；旧 B107 输入、旧 return-n 输出与已生成的 HIST 输出一律拒绝，新旧不得混用。
  for (const marker of [...OLD_MARKERS, ...HIST_OUT_MARKERS]) {
    assert.equal(text.split(marker).length - 1, 0, 'IDENTITY_MIXED: ' + marker)
  }
  assert.equal(text.split(HIST_PHASE_IN).length - 1, 1, 'HIST_IDENTITY: phase')
  assert.equal(text.split(HIST_LABEL_IN).length - 1, 1, 'HIST_IDENTITY: label')
  const asJson = (value) => JSON.parse(JSON.stringify(value))
  assert.deepEqual(asJson(expectedManifest), expectedManifest, 'MANIFEST_NOT_JSON')
  const { buildHistoryPlan } = await import(HIST_PLAN_MODULE)
  const plan = await buildHistoryPlan(work)
  assert.ok(plan !== null && typeof plan === 'object' && !Array.isArray(plan), 'HISTORY_PLAN')
  assert.ok(plan.manifest !== null && typeof plan.manifest === 'object' && !Array.isArray(plan.manifest),
    'HISTORY_PLAN_MANIFEST')
  // 与交接方已核清单整体深比（按 JSON 对象），不得只比浅层。
  assert.deepEqual(asJson(plan.manifest), asJson(expectedManifest), 'HISTORY_MANIFEST')
  const budget = plan.budget
  assert.ok(budget !== null && typeof budget === 'object' && !Array.isArray(budget), 'HISTORY_BUDGET')
  for (const key of ['kib', 'consolidated', 'retained', 'moves']) {
    assert.ok(Object.prototype.hasOwnProperty.call(budget, key), 'HISTORY_BUDGET_KEY: ' + key)
  }
  assert.ok(Number.isInteger(budget.kib) && budget.kib > 0, 'HISTORY_KIB')
  assert.ok(Array.isArray(budget.moves) && budget.moves.length === 3, 'HISTORY_MOVES')
  for (const [index, moves] of budget.moves.entries()) {
    assert.ok(Number.isInteger(moves) && moves > 0, 'HISTORY_MOVE_COUNT: ' + index)
  }
  const firstMoves = budget.moves[0]
  const out = generate(text, {
    budget: budget,
    firstMoves: firstMoves,
    receiptIn: HIST_RECEIPT_IN,
    receiptOut: HIST_RECEIPT_OUT,
    consoleIn: HIST_CONSOLE_IN,
    consoleOut: HIST_CONSOLE_OUT,
    admission: true,
  })
  // 回读产物：内嵌清单与首段移动断言必须正是已核重算的值；新旧签名互不串台。
  const manifestLine = out.split(NL).map((l) => l.trim()).find((l) => l.startsWith('const manifest = { budget: '))
  assert.ok(manifestLine, 'MANIFEST_LINE')
  const matched = manifestLine.match(/^const manifest = \{ budget: (\{.*\}), kib: (\d+) \}$/)
  assert.ok(matched, 'MANIFEST_SHAPE')
  assert.deepEqual(JSON.parse(matched[1]), budget, 'EMBEDDED_BUDGET')
  assert.equal(Number(matched[2]), budget.kib, 'EMBEDDED_KIB')
  assert.equal(JSON.parse(matched[1]).moves[0], firstMoves, 'FIRST_MOVES_EMBEDDED')
  assert.equal(out.split("assert.equal(first.moved, " + firstMoves + ", 'MOVED')").length - 1, 1, 'FIRST_MOVES_ASSERT')
  assert.equal(out.split(HIST_RECEIPT_OUT).length - 1, 1, 'HIST_SIGNATURE: receipt')
  assert.equal(out.split(HIST_CONSOLE_OUT).length - 1, 1, 'HIST_SIGNATURE: console')
  for (const marker of OLD_MARKERS) {
    assert.equal(out.split(marker).length - 1, 0, 'OUTPUT_IDENTITY_MIXED: ' + marker)
  }
  // 准入回读：startVersion 体内仍恰一对锚点、两处各发一行；函数体外零注入（stopVersion 等一律不碰）。
  const admParts = admissionRegion(out)
  admissionAnchor(admParts.region, ADMISSION_START_VARIANTS)
  admissionAnchor(admParts.region, ADMISSION_SETTLE_VARIANTS)
  assert.equal(admParts.region.split(ADMISSION_EMIT).length - 1, 2, 'ADMISSION_EMIT')
  assert.equal(admParts.head.split(ADMISSION_LABEL).length - 1 +
    admParts.tail.split(ADMISSION_LABEL).length - 1, 0, 'ADMISSION_OUTSIDE_START_VERSION')
  return out
}

export { e48DbWindows }
