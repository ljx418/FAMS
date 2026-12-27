// S1（已核 126）控制目标参数表：只给现有 join / receipt / decode 链路提供小而明确的已核目标参数，
// 不复制控制器、不新建维护流程。后续历史修订只需替换本表与回执常量。
// 本模块自足：不读工作区、不联网、无副作用；真实产物与真实运行仍由装配侧与总控核验。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const sha = value => createHash('sha256').update(value).digest('hex')

// 独立目标标识：不得伪装成 B107，也不得与旧候选同名。
export const S1_CONTROL_TARGET = 'S126'
export const S1_HANDOFF_OPTION = '--sealed-s1-handoff'
export const S1_RECEIPTS_OPTION = '--sealed-s1-receipts'
// 当前只认已核 126 的装配回执；交接与回执解码只放行新批（>= 127）。
export const S1_ASSEMBLY_BATCH = 126
export const S1_HANDOFF_MIN_BATCH = 127
export const S1_ASSEMBLY_RECEIPT = '../release/bplus/assembly-126.json'
export const S1_ASSEMBLY_RECEIPT_SHA = '9e6fe6d927c3f56552a63ca9c34314bebc94999fdbd4067a971da70cc61256d4'
// 拼接前必须逐件一致的五件：少件、错件、多件一律拒绝。
export const S1_TOOL_NAMES = Object.freeze(['bplus-assemble.mjs', 'bplus-check.sh', 'bplus-verify.mjs',
  'd47f-linkaudit.mjs', 'phase-read-manifest.json'])

// 已核目标参数：N/C/R、账本、树、腿、槽与预算取自 626 实算；
// status / displayHash / prior / rollback / ledgerBefore / retainHash / web 为已独立证实未变的旧值。
// slots 的键序（N、C、R、add、save）与 budget 的键序（kib、consolidated、retained、moves）是生成文本的替换锚点，不得调换。
export const S1_TABLE = Object.freeze({
  status: 'ISOLATED_PLAN_ONLY',
  displayHash: 'e212eb7c20539608570efb4a2aa52ad78907d05dd706f862d503052b3da1b0b5',
  prior: Object.freeze({ sha256: 'a2bf1c34581a2e168c77c2d8703177fd4eff86b48559c4573c76ec478420e684', bytes: 1116554 }),
  source: '0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97',
  rollback: Object.freeze([
    Object.freeze({ path: 'backend/dist/services/review/alipayOneClickReviewService.js',
      before: Object.freeze({ sha256: '84e349e8fe2f72f21dcc7fd2a6882814e06105bafa0fa3088eba706441ca7855', bytes: 52772 }),
      after: Object.freeze({ sha256: 'ec41f8693501b7a799e5bb9a4d69a2ad9fb207c5de4bba6bfd8332fbf7ed9d51', bytes: 59490 }) }),
    Object.freeze({ path: 'backend/dist/routes/dailyReview.js',
      before: Object.freeze({ sha256: '69ddd720641912b8124c1c7e19cd00af8093019caf133d8f44ec120846cf48b1', bytes: 13281 }),
      after: Object.freeze({ sha256: '6e6e6d744cd819dfa6813fa0a9d586568ab3fcfad432806f31ec1ad83b0fe81c', bytes: 14367 }) }),
  ]),
  N: Object.freeze({ files: 2704, bytes: 27999649, digest: '396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c' }),
  C: Object.freeze({ files: 2058, bytes: 25142916, digest: 'a754c6363530d04dffa99773a60634c04779d4739a4f2b63c6aade5c0c05caa7' }),
  R: Object.freeze({ files: 2706, bytes: 28054611, digest: 'c9c73b4e1d306cd9ed011c0194a3ce85ac476d64184c4412c1363198f848a334' }),
  contract: Object.freeze({
    rows: Object.freeze({ sha256: 'fd4db025207a6dd2c55701c0275f54b6cb0bb0c253583121f76b1487accc364e', bytes: 1117444 }),
    count: 3139,
    trees: Object.freeze({ N: 2759, C: 2121, R: 2761 }),
    legs: Object.freeze([
      Object.freeze({ from: 'N', to: 'C', digest: '24e83b0c21b4bb3266a6a155b011e4c548abc1ebf99ee86209c43c698074588a',
        actions: 1994, create: 379, replace: 637, remove: 978, reuse: 0, retain: 39, last: 'frontend/dist/index.html' }),
      Object.freeze({ from: 'C', to: 'R', digest: '85bea14592cf107642b7a48bbf56d8172187a5be5da40d990837b67da4677a4d',
        actions: 1951, create: 979, replace: 637, remove: 335, reuse: 39, retain: 43, last: 'frontend/dist/index.html' }),
      Object.freeze({ from: 'R', to: 'C', digest: 'f02fdcbdcafec228300ce35c7ef8122576bcef93182716f650b8b9eb5338a632',
        actions: 1951, create: 335, replace: 637, remove: 979, reuse: 43, retain: 39, last: 'frontend/dist/index.html' }),
    ]),
  }),
  slots: Object.freeze({
    N: Object.freeze({ files: 2759, hash: '916293da656a46cb94e36733da0cdb3eed6a8e8292ec8ae14ff04123a283b5d2', kib4: 38528 }),
    C: Object.freeze({ files: 2160, hash: '34e62eb09ac1736892d7d6189855fae2a03e9aba6d47a950b54e3ee79ae0ed1b', kib4: 38652 }),
    R: Object.freeze({ files: 2804, hash: 'a1b9df940d569bd3635ed31a4e4efbfed5f5ece8220e8cd1141c4387db8b9fde', kib4: 41980 }),
    add: Object.freeze({ files: 61, hash: '89d2bb35153c68ba26521880ae4c7180bcc940bc2731282ae2fb9d61795e20da', kib4: 3944 }),
    save: Object.freeze({ files: 16, hash: '176125295891ea7523361a85471ea5ce18bd0c4f1f512d08a7ca02c721dd0d9c', kib4: 492 }),
  }),
  budget: Object.freeze({ kib: 62320, consolidated: 574, retained: 43, moves: Object.freeze([574, 651, 617]) }),
  ledgerBefore: 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d',
  retainHash: 'f89b8d376746c0cb84bb87aa3e6e3421d064fc12b5986a1a49c4f068d0fbb331',
  web: Object.freeze({ indexC: '254caf0d96572a2b0c01c7dc968850e009e91a0ec791eeaafbf22dd1280c3c65', C: 9398165, R: 8438384 }),
})

// 已核 126 回执的身份：账本、行数、来源作用域与回滚件数。
export const S1_RECEIPT_RESULT = Object.freeze({
  ledger: 'fd4db025207a6dd2c55701c0275f54b6cb0bb0c253583121f76b1487accc364e',
  rows: 3139,
  source: '0d345571960a7c5ce2cc561b9c6985e7c78480c8acefec041f931478bd858a97',
  rollback: 2,
})

const DIGEST = /^[0-9a-f]{64}$/

// 首段 stream-check 的无换行摘要：由总控从 126 装配原始 pipe（30251 B，e5751439…）复算，
// 与旧 107 恰好相同（3 links）。任何仿造的 phase/ok 行都不得签收。
export const S1_STREAM_CHECK_SHA = 'b1f12dbff6c8fe6f359fdd5c188eb91717b1663aa1b2f98009fac568321ddd77'

export function isS1ControlTarget(target) {
  return target === S1_CONTROL_TARGET
}

// 控制目标的独立副本：键序与已核表一致，调用方可自行读取但不得改表。
export function s1ControlTarget() {
  return JSON.parse(JSON.stringify(S1_TABLE))
}

// 与真实 S1_EXPECTED 对表：任一字段漂移（例如混入 107 的 C、账本或槽）一律拒绝。
export function assertS1TableMatches(expected) {
  assert(expected !== null && typeof expected === 'object' && !Array.isArray(expected),
    'S1 expected table must be an object')
  assert.equal(expected.scope, S1_TABLE.source, 'S1 source scope')
  assert.equal(expected.priorLedger, S1_TABLE.ledgerBefore, 'S1 prior ledger')
  assert.equal(expected.rows.sha256, S1_TABLE.contract.rows.sha256, 'S1 rows digest')
  assert.equal(expected.rows.bytes, S1_TABLE.contract.rows.bytes, 'S1 rows bytes')
  assert.equal(expected.rows.count, S1_TABLE.contract.count, 'S1 rows count')
  assert.deepEqual(expected.trees, S1_TABLE.contract.trees, 'S1 trees')
  assert.deepEqual(expected.legs, S1_TABLE.contract.legs, 'S1 legs')
  assert.deepEqual(expected.layers.N, S1_TABLE.N, 'S1 layer N')
  assert.deepEqual(expected.layers.C, S1_TABLE.C, 'S1 layer C')
  assert.deepEqual(expected.layers.R, S1_TABLE.R, 'S1 layer R')
  assert.deepEqual(expected.slots, S1_TABLE.slots, 'S1 slots')
  assert.deepEqual(expected.budget, S1_TABLE.budget, 'S1 budget')
  return S1_CONTROL_TARGET
}

// 交接与回执解码只放行新批：三位、无前导零、>= 127。
export function assertS1HandoffBatch(id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id),
    'S1 handoff batch id must be 100..999 without a leading zero: ' + id)
  const n = Number(id)
  assert(Number.isInteger(n) && n >= S1_HANDOFF_MIN_BATCH,
    'S1 handoff batch id must be >= ' + S1_HANDOFF_MIN_BATCH + ': ' + id)
  return id
}

// 已核回执必须逐字段绑定：批号、五件工具、实算结果与离线声明；旧 107 回执一律拒绝。
export function assertS1Receipt(receipt) {
  assert(receipt !== null && typeof receipt === 'object' && !Array.isArray(receipt),
    'S1 assembly receipt must be an object')
  assert.equal(receipt.batch, S1_ASSEMBLY_BATCH, 'S1 assembly receipt batch')
  assert.equal(receipt.scope, 'OFFLINE_ASSEMBLY_ONLY', 'S1 assembly receipt scope')
  assert(receipt.tools !== null && typeof receipt.tools === 'object' && !Array.isArray(receipt.tools),
    'S1 assembly receipt tools')
  assert.deepEqual(Object.keys(receipt.tools).sort(), [...S1_TOOL_NAMES].sort(),
    'S1 assembly receipt must carry exactly the five sealed tools')
  for (const name of S1_TOOL_NAMES) assert(DIGEST.test(receipt.tools[name]), 'S1 receipt tool digest: ' + name)
  assert.equal(receipt.driver, receipt.tools['bplus-check.sh'], 'S1 receipt driver')
  assert.deepEqual(receipt.result, S1_RECEIPT_RESULT, 'S1 assembly result identity')
  assert(receipt.capacity !== null && typeof receipt.capacity === 'object', 'S1 receipt capacity')
  assert(Number.isSafeInteger(receipt.capacity.limitKiB) && Number.isSafeInteger(receipt.capacity.usedKiB)
    && receipt.capacity.usedKiB < receipt.capacity.limitKiB, 'S1 receipt capacity')
  assert.equal(receipt.serviceStarted, false, 'S1 assembly must not start a service')
  assert.equal(receipt.switchTested, false, 'S1 assembly must not test a switch')
  return receipt
}

// 拼接前逐件核对：五件完全一致，少件、错件、多件一律拒绝。
export function assertS1ToolDigests(fileDigests, receiptTools) {
  assert(fileDigests !== null && typeof fileDigests === 'object' && !Array.isArray(fileDigests),
    'S1 handoff files must be an object')
  assert(receiptTools !== null && typeof receiptTools === 'object' && !Array.isArray(receiptTools),
    'S1 receipt tools must be an object')
  const names = [...S1_TOOL_NAMES].sort()
  assert.deepEqual(Object.keys(receiptTools).sort(), names, 'S1 receipt must carry exactly the five sealed tools')
  assert.deepEqual(Object.keys(fileDigests).sort(), names, 'S1 handoff must carry exactly the five sealed tools')
  for (const name of names) {
    assert(DIGEST.test(fileDigests[name]), 'S1 tool digest shape: ' + name)
    assert.equal(fileDigests[name], receiptTools[name], 'S1 tool digest: ' + name)
  }
  return names
}

// 本批的层标签：与生成脚本和 verify 的目标检查同名；旧 b107-* 标签一律拒绝。
export function s1LayerLabel(role, side) {
  assert(role === 'C' || role === 'R', 'S1 layer role must be C or R')
  assert(side === 'input' || side === 'runtime', 'S1 layer side must be input or runtime')
  return S1_CONTROL_TARGET.toLowerCase() + '-' + (role === 'R' ? 'rollback-' : '') + side
}

// 非层标签事件（真实日志里正常存在）：四行之前的三个基础装配标签与两个账户标签；
// 正常保留、不计入层行，也不得被当成层行签收；核实新目标后只在此处扩充。
export const S1_NON_LAYER_LABELS = Object.freeze([
  'e48-assembled-C', 'e48-assembled-R', 'e48-g5-C',
  'account-scope-before', 'account-scope-after',
])

// 实际生成顺序（交接侧 overlay 逐个挂载点各发一次层探针）：C runtime → C input → R runtime → R input。
export const S1_LAYER_SEQUENCE = Object.freeze([
  Object.freeze({ role: 'C', side: 'runtime' }),
  Object.freeze({ role: 'C', side: 'input' }),
  Object.freeze({ role: 'R', side: 'runtime' }),
  Object.freeze({ role: 'R', side: 'input' }),
])

// 首段必须逐字节等于已核摘要；再核形状与结果，仿造行一律拒绝。
export function assertS1StreamCheck(line) {
  assert(typeof line === 'string' && line.length > 0, 'S1 stream-check line must be a non-empty string')
  assert.equal(sha(line), S1_STREAM_CHECK_SHA, 'S1 stream-check line digest')
  const parsed = JSON.parse(line)
  assert.equal(parsed.phase, 'stream-check', 'S1 stream-check phase')
  assert.equal(parsed.ok, true, 'S1 stream-check result')
  return parsed
}

// 每批以自己的回执、bundle、result、槽与标签锁定：混串批次、缺批或错批回执一律拒绝。
export function assertS1AssemblyEvidence(receipt, observed) {
  assertS1Receipt(receipt)
  assert(observed !== null && typeof observed === 'object' && !Array.isArray(observed),
    'S1 observed evidence must be an object')
  assert.equal(observed.bundle, receipt.bundle, 'S1 bundle must be this batch')
  assert.deepEqual(observed.assembled, receipt.result, 'S1 assembled result must be this batch')
  assert(Array.isArray(observed.slots), 'S1 slot lines must be an array')
  assert.deepEqual(observed.slots.map(slot => slot.role), ['N', 'C', 'R'], 'S1 slot roles')
  for (const { role, free, ...slot } of observed.slots) {
    assert(Number.isSafeInteger(free) && free > 16 * 1024 ** 2, 'S1 slot free space: ' + role)
    assert.deepEqual(slot, S1_TABLE.slots[role], 'S1 slot must be this batch: ' + role)
  }
  // 层证据只认真实行：本地生成的四个期望标签不得再冒充实测。
  assert(!Object.hasOwn(observed, 'labels'),
    'S1 evidence must carry real layer rows, not locally generated labels')
  assertS1LayerRows(observed.layers)
  return observed
}

export function assertS1Label(label) {
  assert(typeof label === 'string' && !label.startsWith('b107-'),
    'an old 107 label cannot evidence the S1 target: ' + label)
  for (const role of ['C', 'R']) for (const side of ['input', 'runtime']) {
    if (label === s1LayerLabel(role, side)) return label
  }
  assert(false, 'unknown S1 layer label: ' + label)
}

// 一份读取逻辑：按出现顺序从真实日志行里只提取顶层层事件，不改写、不去重、不排序、不补行。
// 判定只看解析后的顶层结构，不看原文是否命中 label：
//   * 以 { 开头的行（允许前导空白与键后空白）必须是可解析的 JSON 对象，坏行立即拒绝；
//   * 带顶层 phase 的行是正常阶段事件（可带 label 或嵌套 label），不算层事件；
//   * 只有顶层 label 的行才是层事件候选，嵌套 label 不算；
//   * 基础装配标签与账户标签是正常非层事件，不计入层行。
export function readS1LayerRows(lines) {
  assert(Array.isArray(lines), 'S1 pipe lines must be an array')
  const rows = []
  for (const [index, raw] of lines.entries()) {
    if (typeof raw !== 'string') continue
    const text = raw.trim()
    if (!text.startsWith('{')) continue
    let row
    try {
      row = JSON.parse(text)
    } catch {
      assert.fail('unparsable S1 event line at line ' + index + ': ' + text.slice(0, 64))
    }
    assert(row !== null && typeof row === 'object' && !Array.isArray(row),
      'S1 event line must be a JSON object at line ' + index)
    if (Object.hasOwn(row, 'phase')) {
      assert(typeof row.phase === 'string' && row.phase.length > 0,
        'S1 phase event must carry a non-empty phase at line ' + index)
      continue
    }
    if (!Object.hasOwn(row, 'label')) continue
    assert(typeof row.label === 'string' && row.label.length > 0,
      'S1 top-level label must be a non-empty string at line ' + index)
    if (S1_NON_LAYER_LABELS.includes(row.label)) continue
    rows.push(row)
  }
  return rows
}

// 严格核本批层行：每行都必须是本批四种标签之一，各一次、按实际生成顺序，
// 层数据逐字段等于本批实算（links 0、ok true、problems 空）。
// 重复、缺失、错序、混入其它版本层行、未知标签、坏值与空行冒充一律拒绝。
export function assertS1LayerRows(rows) {
  assert(Array.isArray(rows), 'S1 layer rows must be an array')
  for (const row of rows) {
    assert(row !== null && typeof row === 'object' && !Array.isArray(row), 'S1 layer row must be an object')
    assert(typeof row.label === 'string' && row.label.length > 0, 'S1 layer row must carry a non-empty label')
    assert(!Object.hasOwn(row, 'phase'), 'S1 layer row must not carry a phase: ' + row.label)
    assertS1Label(row.label)
  }
  assert.deepEqual(rows.map(row => row.label), S1_LAYER_SEQUENCE.map(({ role, side }) => s1LayerLabel(role, side)),
    'S1 layer rows must be exactly this batch four labels once each in generation order')
  for (const { role, side } of S1_LAYER_SEQUENCE) {
    const label = s1LayerLabel(role, side)
    assert.deepEqual(rows.find(row => row.label === label),
      { label, ...S1_TABLE[role], links: 0, ok: true, problems: [] },
      'S1 layer row must carry this batch layer data: ' + label)
  }
  return rows
}
