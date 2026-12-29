// HIST（已核 127）控制目标参数表：只给现有 join / receipt / decode 链路提供小而明确的已核目标参数，
// 不复制控制器、不新建维护流程。口径与 S126 同等：严格绑定实算原计划、既有 priorBytes、
// 冻结 receipt 整体 SHA、五工具、源、三槽、层、ledger/预算、实际日志、序和身份。
// 本模块自足：只依赖 Node 内置模块，不读工作区、不联网、无副作用；
// 真实产物与真实运行仍由装配侧与总控核验。不得把期望当采样，不得硬编码通过或改号转签。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const sha = value => createHash('sha256').update(value).digest('hex')

// 独立目标标识：不得伪装成 B107，也不得与 S126 同名。
export const HISTORY_CONTROL_TARGET = 'HIST'
export const HISTORY_HANDOFF_OPTION = '--sealed-history-handoff'
export const HISTORY_RECEIPTS_OPTION = '--sealed-history-receipts'
// 只认已核 127 的装配回执；交接与回执解码只放行新批（>= 128）。
export const HISTORY_ASSEMBLY_BATCH = 127
export const HISTORY_HANDOFF_MIN_BATCH = 128
export const HISTORY_ASSEMBLY_RECEIPT = '../release/bplus/assembly-127.json'
export const HISTORY_ASSEMBLY_RECEIPT_SHA = '9ebfe633b8b2e104bbac118094b538ac6cb7198cef045b9aceccd37db522d488'
export const CAPTURE_RECEIPT = '../release/bplus/assembly-137.json'
export const CAPTURE_RECEIPT_SHA = '6995869a32df4dbc5f4387c776e1d20dfeb3357c73bd3ebbffd1dc72ac6d2f6a'
// 拼接前必须逐件一致的五件：少件、错件、多件一律拒绝。
export const HISTORY_TOOL_NAMES = Object.freeze(['bplus-assemble.mjs', 'bplus-check.sh', 'bplus-verify.mjs',
  'd47f-linkaudit.mjs', 'phase-read-manifest.json'])
// 本表与 controller/table127.json 逐字节同源；该文件按原字节复制为 history-target.json 后由本摘要锁定。
export const HISTORY_TABLE_FILE = './history-target.json'
export const HISTORY_TABLE_SHA = '1126a8f31f8dabb4b8fcd6804a552e133ceecfc29c933aec8f29cadf5fe28b02'

// 已核目标参数：N/C/R、账本、树、腿、槽与预算取自 127 实算；
// status / displayHash / prior / rollback / ledgerBefore / retainHash / web 为已独立证实未变的旧值。
// slots 的键序（N、C、R、add、save）与 budget 的键序（kib、consolidated、retained、moves）是生成文本的替换锚点，不得调换。
export const HISTORY_TABLE = Object.freeze({
  status: 'ISOLATED_PLAN_ONLY',
  displayHash: 'e212eb7c20539608570efb4a2aa52ad78907d05dd706f862d503052b3da1b0b5',
  prior: Object.freeze({ sha256: 'a2bf1c34581a2e168c77c2d8703177fd4eff86b48559c4573c76ec478420e684', bytes: 1116554 }),
  source: '127726a3004ac7952adca5dece9017b62675344abd3db4fc4420492e103419e3',
  rollback: Object.freeze([
    Object.freeze({ path: 'backend/dist/services/review/alipayOneClickReviewService.js',
      before: Object.freeze({ sha256: '84e349e8fe2f72f21dcc7fd2a6882814e06105bafa0fa3088eba706441ca7855', bytes: 52772 }),
      after: Object.freeze({ sha256: 'ec41f8693501b7a799e5bb9a4d69a2ad9fb207c5de4bba6bfd8332fbf7ed9d51', bytes: 59490 }) }),
    Object.freeze({ path: 'backend/dist/routes/dailyReview.js',
      before: Object.freeze({ sha256: '69ddd720641912b8124c1c7e19cd00af8093019caf133d8f44ec120846cf48b1', bytes: 13281 }),
      after: Object.freeze({ sha256: '6e6e6d744cd819dfa6813fa0a9d586568ab3fcfad432806f31ec1ad83b0fe81c', bytes: 14367 }) }),
  ]),
  N: Object.freeze({ files: 2704, bytes: 27999649, digest: '396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c' }),
  C: Object.freeze({ files: 2058, bytes: 25161683, digest: 'afc4dcb7ff1ad0bc5332f5ee00ac02f104d5f93d9b7dd0f8f9f521e133fd5da7' }),
  R: Object.freeze({ files: 2706, bytes: 28054611, digest: 'c9c73b4e1d306cd9ed011c0194a3ce85ac476d64184c4412c1363198f848a334' }),
  contract: Object.freeze({
    rows: Object.freeze({ sha256: '047ae6c4afd4f1ed0e438472558a22fcbe033fd2ed64dc06bc963694461f2c7b', bytes: 1117446 }),
    count: 3139,
    trees: Object.freeze({ N: 2759, C: 2121, R: 2761 }),
    legs: Object.freeze([
      Object.freeze({ from: 'N', to: 'C', digest: '804f36784b6bf10841c1be320eacad6a443eb3918468f0b6ee9221fe06d94308',
        actions: 1994, create: 379, replace: 637, remove: 978, reuse: 0, retain: 39, last: 'frontend/dist/index.html' }),
      Object.freeze({ from: 'C', to: 'R', digest: '31550e8213bacf1970550f68aa9de60219b1aaf254eb6b28e2724e0aee71b40e',
        actions: 1951, create: 979, replace: 637, remove: 335, reuse: 39, retain: 43, last: 'frontend/dist/index.html' }),
      Object.freeze({ from: 'R', to: 'C', digest: 'c39c26749bcf06ee007eea77223267719ea3ca78cd7c5ae062d9bcb773c69ac4',
        actions: 1951, create: 335, replace: 637, remove: 979, reuse: 43, retain: 39, last: 'frontend/dist/index.html' }),
    ]),
  }),
  slots: Object.freeze({
    N: Object.freeze({ files: 2759, hash: '916293da656a46cb94e36733da0cdb3eed6a8e8292ec8ae14ff04123a283b5d2', kib4: 38528 }),
    C: Object.freeze({ files: 2160, hash: '42a4ec69f09956ef9379945a60aeae7c72a5cb08e55ae1eb00154a1f3360ebf9', kib4: 38656 }),
    R: Object.freeze({ files: 2804, hash: 'a1b9df940d569bd3635ed31a4e4efbfed5f5ece8220e8cd1141c4387db8b9fde', kib4: 41980 }),
    add: Object.freeze({ files: 61, hash: '89d2bb35153c68ba26521880ae4c7180bcc940bc2731282ae2fb9d61795e20da', kib4: 3944 }),
    save: Object.freeze({ files: 16, hash: '176125295891ea7523361a85471ea5ce18bd0c4f1f512d08a7ca02c721dd0d9c', kib4: 492 }),
  }),
  budget: Object.freeze({ kib: 62324, consolidated: 574, retained: 43, moves: Object.freeze([574, 651, 617]) }),
  ledgerBefore: 'fa5d3fee62e592750c0f06afe4b346a96f45854e6cf047334c6e8fac1c18480d',
  retainHash: 'f89b8d376746c0cb84bb87aa3e6e3421d064fc12b5986a1a49c4f068d0fbb331',
  web: Object.freeze({ indexC: '254caf0d96572a2b0c01c7dc968850e009e91a0ec791eeaafbf22dd1280c3c65', C: 9398165, R: 8438384 }),
})

// 已核 127 回执的身份：账本、行数、来源作用域与回滚件数。
export const HISTORY_RECEIPT_RESULT = Object.freeze({
  ledger: '047ae6c4afd4f1ed0e438472558a22fcbe033fd2ed64dc06bc963694461f2c7b',
  rows: 3139,
  source: '127726a3004ac7952adca5dece9017b62675344abd3db4fc4420492e103419e3',
  rollback: 2,
})

const DIGEST = /^[0-9a-f]{64}$/

// 首段 stream-check 的无换行摘要：127 真实首行与 126 相同；任何仿造的 phase/ok 行都不得签收。
export const HISTORY_STREAM_CHECK_SHA = 'b1f12dbff6c8fe6f359fdd5c188eb91717b1663aa1b2f98009fac568321ddd77'

export function isHistoryControlTarget(target) {
  return target === HISTORY_CONTROL_TARGET
}

// 控制目标的独立副本：键序与已核表一致，调用方可自行读取但不得改表。
export function historyControlTarget() {
  return JSON.parse(JSON.stringify(HISTORY_TABLE))
}

// All capture revisions derive from 127; selecting a revision never supplies a path,
// a custom digest or a replacement plan. Keep the default pinned to 137.
const channelAssets = Object.freeze({
  retainHash: 'c1c84be9f1e0696616c8b23c94f7119be74a0feb87bde3b7e388ebef1ee0bbfa',
  web: Object.freeze({ indexC: 'b9660704d0a374ef6bffcd6f9148c8038b8c3ff7dc4d5ce30040c981390d576d', C: 9400559, R: 8440778 }),
})
const captures = Object.freeze({
  CAP137: Object.freeze({ batch: 137, receiptPath: CAPTURE_RECEIPT, receiptSha: CAPTURE_RECEIPT_SHA }),
  CAP144: Object.freeze({ batch: 144, receiptPath: '../release/bplus/assembly-144.json',
    receiptSha: '51a4272c5b4cfc62f27b336577c31e36e205878a3bdd8733a203eed0bd89b2ae' }),
  CAP151: Object.freeze({ batch: 151, receiptPath: '../release/bplus/assembly-151.json',
    receiptSha: '8f800431ed77eb5d21169ac7f6394262d10bdee9385229a134063e4a3081a043',
    ...channelAssets }),
  CAP175: Object.freeze({ batch: 175, receiptPath: '../release/bplus/assembly-175.json',
    receiptSha: 'd4fedc599ee47f750f3545ed06b3b03a3fe2326e0395ab6b1a49a800ea03ebd2',
    ...channelAssets }),
  CAP242: Object.freeze({ batch: 242, receiptPath: '../release/bplus/assembly-242.json',
    receiptSha: 'ef08cbe9ac3d0081a0ea7354ea2442ce782d2240da99c8a11305a3e70083c1dc',
    retainHash: '8461efca1046931dd04958b6b7cb3d29d3ebf023d96f0a2475d783d2ea3d01e5',
    web: Object.freeze({ indexC: '3c48d6e4a973154d31df502b4a824bfe0103fd4a6af84b758c3fab6f49294a8d', C: 9408900, R: 8449119 }),
    cache: Object.freeze({ batch: 243, receiptPath: '../release/bplus/assembly-243.json',
      receiptSha: '98f652f8d0240dd0c60609433ed72105432e0d5702220ca322b39b6a6a7d67f3' }),
  }),
  CAP185: Object.freeze({ batch: 185, receiptPath: '../release/bplus/assembly-185.json',
    receiptSha: '5648bdafe25b312c68b23546a04ee3b3e0b5afc3f4dedb09dd01a5d5fdf266f8',
    ...channelAssets }),
})

// Product order must not depend on the order used to declare the sealed receipts.
export const CAPTURE_ORDER = Object.freeze(
  Object.keys(captures).sort((a, b) => captures[a].batch - captures[b].batch))
export const isCaptureTarget = target => typeof target === 'string' && Object.hasOwn(captures, target)

export function captureProfile(target) {
  assert(isCaptureTarget(target), 'unknown capture target')
  return captures[target]
}

export function captureReceipt(target = 'CAP137') {
  const { batch, receiptPath, receiptSha } = captureProfile(target)
  const bytes = readFileSync(new URL(receiptPath, import.meta.url))
  assert.equal(sha(bytes), receiptSha, 'capture assembly receipt digest')
  const receipt = JSON.parse(bytes)
  assertHistoryTableFile()
  const { plan, result } = receipt
  assert.equal(receipt.batch, batch)
  assert.equal(receipt.scope, 'OFFLINE_ASSEMBLY_ONLY')
  assert.deepEqual(receipt.unit, { exit: 0, outer: 0, swapPeakBytes: 0 })
  assert.equal(receipt.serviceStarted, false)
  assert.equal(receipt.switchTested, false)
  assert.deepEqual(plan.capture.base, { source: HISTORY_TABLE.source, rows: HISTORY_TABLE.contract.rows })
  if (target === 'CAP242') {
    const previous = captureReceipt('CAP185').plan
    assert.deepEqual(plan.transition.base, { source: previous.source, rows: previous.contract.rows })
    assert.deepEqual(plan.prior, previous.contract.rows)
    for (const key of ['capture', 'channel', 'sleeves', 'reanchor', 'rollback', 'R'])
      assert.deepEqual(plan[key], previous[key])
    // Only the assets kept for old tabs change R's effective slot, never its own layer.
    for (const role of ['C', 'R']) assert.notDeepEqual(plan.slots[role], previous.slots[role])
    assert.deepEqual(plan.C, previous.C)
    assert.notDeepEqual(plan.contract.rows, previous.contract.rows)
    assert.equal(receipt.dependencyMode, 'outer')
  } else if (target === 'CAP175' || target === 'CAP185') {
    const linked = target === 'CAP185'
    const previous = captureReceipt(linked ? 'CAP175' : 'CAP151').plan
    const edit = linked ? plan.reanchor : plan.sleeves
    assert.deepEqual(edit.base, { source: previous.source, rows: previous.contract.rows })
    if (linked) {
      assert.deepEqual(plan.sleeves, previous.sleeves)
      assert.deepEqual(plan.capture, previous.capture)
      assert.deepEqual(plan.rollback, previous.rollback)
    }
    assert.deepEqual(plan.prior, previous.contract.rows)
    assert.deepEqual(plan.channel, previous.channel)
    assert.deepEqual(plan.R, previous.R)
    assert.deepEqual(plan.slots.R, previous.slots.R)
    assert.notDeepEqual(plan.C, previous.C)
    assert.notDeepEqual(plan.contract.rows, previous.contract.rows)
    assert.notDeepEqual(plan.slots.C, previous.slots.C)
  } else if (target === 'CAP151') {
    const previous = captureReceipt('CAP144').plan
    assert.deepEqual(plan.channel.base, { source: previous.source, rows: previous.contract.rows })
    assert.deepEqual(plan.prior, previous.contract.rows)
    assert.deepEqual(plan.C, previous.C)
    assert.deepEqual(plan.R, previous.R)
    assert.notDeepEqual(plan.contract.rows, previous.contract.rows)
    assert.notDeepEqual(plan.slots.C, previous.slots.C)
  }
  assert.deepEqual(plan.N, HISTORY_TABLE.N)
  assert.deepEqual(plan.slots.N, HISTORY_TABLE.slots.N)
  assert.deepEqual(result, { ledger: plan.contract.rows.sha256, rows: plan.contract.count,
    source: plan.source, rollback: plan.rollback.length })
  assert.equal(receipt.driver, receipt.tools['bplus-check.sh'])
  return receipt
}

// A cache witness can only replace its own assembly launcher, not the product.
export function captureHandoffProfile(target) {
  const profile = captureProfile(target)
  if (!profile.cache) return profile
  const original = captureReceipt(target)
  const { cache } = profile
  const bytes = readFileSync(new URL(cache.receiptPath, import.meta.url))
  assert.equal(sha(bytes), cache.receiptSha)
  const receipt = JSON.parse(bytes)
  assert.equal(receipt.batch, cache.batch)
  assert.equal(receipt.dependencyMode, 'outer-cache')
  for (const key of ['scope', 'unit', 'serviceStarted', 'switchTested', 'bundle', 'plan', 'result'])
    assert.deepEqual(receipt[key], original[key], key)
  assert.equal(receipt.driver, receipt.tools['bplus-check.sh'])
  assert.notEqual(receipt.driver, original.driver)
  assert.deepEqual(receipt.tools, { ...original.tools, 'bplus-check.sh': receipt.driver })
  return cache
}

export function captureControlTarget(target = 'CAP137') {
  const { ledgerBefore, retainHash, web } = historyControlTarget()
  const profile = captureProfile(target)
  return { ...captureReceipt(target).plan, ledgerBefore,
    retainHash: profile.retainHash ?? retainHash, web: profile.web ?? web }
}

// 与同目录 history-target.json 的原字节绑定：该文件必须逐字节等于 table127.json 的复制件。
export function assertHistoryTableFile() {
  const bytes = readFileSync(fileURLToPath(new URL(HISTORY_TABLE_FILE, import.meta.url)))
  assert.equal(sha(bytes), HISTORY_TABLE_SHA, 'history target table digest')
  assert.deepEqual(JSON.parse(bytes.toString('utf8')), JSON.parse(JSON.stringify(HISTORY_TABLE)),
    'history target table file must equal the pinned table')
  return HISTORY_TABLE_SHA
}

// 与真实实算计划对表：manifest 必须逐字段等于本表去掉 ledgerBefore / retainHash / web，
// priorBytes 必须正是既有 126/107 的原字节；任一字段漂移一律拒绝。
export function assertHistoryTableMatches(plan) {
  assert(plan !== null && typeof plan === 'object' && !Array.isArray(plan),
    'history plan must be an object')
  assert(plan.manifest !== null && typeof plan.manifest === 'object' && !Array.isArray(plan.manifest),
    'history plan must carry a manifest')
  const { ledgerBefore, retainHash, web, ...spec } = HISTORY_TABLE
  assert.deepEqual(JSON.parse(JSON.stringify(plan.manifest)), JSON.parse(JSON.stringify(spec)),
    'history plan manifest must equal the pinned table')
  assert.equal(sha(plan.priorBytes), ledgerBefore, 'history prior ledger')
  return HISTORY_CONTROL_TARGET
}

// 交接与回执解码只放行新批：三位、无前导零、>= 128。127 本身与两位批号一律拒绝。
export function assertHistoryHandoffBatch(id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id),
    'history handoff batch id must be 100..999 without a leading zero: ' + id)
  const n = Number(id)
  assert(Number.isInteger(n) && n >= HISTORY_HANDOFF_MIN_BATCH,
    'history handoff batch id must be >= ' + HISTORY_HANDOFF_MIN_BATCH + ': ' + id)
  return id
}

// 已核回执必须逐字段绑定：批号、五件工具、实算结果与离线声明；旧 107 与 126 回执一律拒绝。
export function assertHistoryReceipt(receipt) {
  assert(receipt !== null && typeof receipt === 'object' && !Array.isArray(receipt),
    'history assembly receipt must be an object')
  assert.equal(receipt.batch, HISTORY_ASSEMBLY_BATCH, 'history assembly receipt batch')
  assert.equal(receipt.scope, 'OFFLINE_ASSEMBLY_ONLY', 'history assembly receipt scope')
  assert(receipt.tools !== null && typeof receipt.tools === 'object' && !Array.isArray(receipt.tools),
    'history assembly receipt tools')
  assert.deepEqual(Object.keys(receipt.tools).sort(), [...HISTORY_TOOL_NAMES].sort(),
    'history assembly receipt must carry exactly the five sealed tools')
  for (const name of HISTORY_TOOL_NAMES) assert(DIGEST.test(receipt.tools[name]), 'history receipt tool digest: ' + name)
  assert.equal(receipt.driver, receipt.tools['bplus-check.sh'], 'history receipt driver')
  assert.deepEqual(receipt.result, HISTORY_RECEIPT_RESULT, 'history assembly result identity')
  assert(receipt.capacity !== null && typeof receipt.capacity === 'object', 'history receipt capacity')
  assert(Number.isSafeInteger(receipt.capacity.limitKiB) && Number.isSafeInteger(receipt.capacity.usedKiB)
    && receipt.capacity.usedKiB < receipt.capacity.limitKiB, 'history receipt capacity')
  assert.equal(receipt.serviceStarted, false, 'history assembly must not start a service')
  assert.equal(receipt.switchTested, false, 'history assembly must not test a switch')
  return receipt
}

// 拼接前逐件核对：五件完全一致，少件、错件、多件一律拒绝。
export function assertHistoryToolDigests(fileDigests, receiptTools) {
  assert(fileDigests !== null && typeof fileDigests === 'object' && !Array.isArray(fileDigests),
    'history handoff files must be an object')
  assert(receiptTools !== null && typeof receiptTools === 'object' && !Array.isArray(receiptTools),
    'history receipt tools must be an object')
  const names = [...HISTORY_TOOL_NAMES].sort()
  assert.deepEqual(Object.keys(receiptTools).sort(), names, 'history receipt must carry exactly the five sealed tools')
  assert.deepEqual(Object.keys(fileDigests).sort(), names, 'history handoff must carry exactly the five sealed tools')
  for (const name of names) {
    assert(DIGEST.test(fileDigests[name]), 'history tool digest shape: ' + name)
    assert.equal(fileDigests[name], receiptTools[name], 'history tool digest: ' + name)
  }
  return names
}

// 本批的层标签：与生成脚本和 verify 的目标检查同名；旧 b107-* 与 s126-* 标签一律拒绝。
export function historyLayerLabel(role, side) {
  assert(role === 'C' || role === 'R', 'history layer role must be C or R')
  assert(side === 'input' || side === 'runtime', 'history layer side must be input or runtime')
  return HISTORY_CONTROL_TARGET.toLowerCase() + '-' + (role === 'R' ? 'rollback-' : '') + side
}

// 非层标签事件（真实日志里正常存在）：四行之前的三个基础装配标签与两个账户标签；
// 正常保留、不计入层行，也不得被当成层行签收；核实新目标后只在此处扩充。
export const HISTORY_NON_LAYER_LABELS = Object.freeze([
  'e48-assembled-C', 'e48-assembled-R', 'e48-g5-C',
  'account-scope-before', 'account-scope-after',
])

// 实际生成顺序（交接侧 overlay 逐个挂载点各发一次层探针）：C runtime → C input → R runtime → R input。
export const HISTORY_LAYER_SEQUENCE = Object.freeze([
  Object.freeze({ role: 'C', side: 'runtime' }),
  Object.freeze({ role: 'C', side: 'input' }),
  Object.freeze({ role: 'R', side: 'runtime' }),
  Object.freeze({ role: 'R', side: 'input' }),
])

// 首段必须逐字节等于已核摘要；再核形状与结果，仿造行一律拒绝。
export function assertHistoryStreamCheck(line) {
  assert(typeof line === 'string' && line.length > 0, 'history stream-check line must be a non-empty string')
  assert.equal(sha(line), HISTORY_STREAM_CHECK_SHA, 'history stream-check line digest')
  const parsed = JSON.parse(line)
  assert.equal(parsed.phase, 'stream-check', 'history stream-check phase')
  assert.equal(parsed.ok, true, 'history stream-check result')
  return parsed
}

// 每批以自己的回执、bundle、result、槽与标签锁定：混串批次、缺批或错批回执一律拒绝。
export function assertHistoryAssemblyEvidence(receipt, observed) {
  assertHistoryReceipt(receipt)
  checkAssembly(receipt, observed, HISTORY_TABLE)
  assertHistoryLayerRows(observed.layers)
  return observed
}

export function assertCaptureAssemblyEvidence(observed, target = 'CAP137') {
  const receipt = captureReceipt(target)
  checkAssembly(receipt, observed, receipt.plan)
  const expected = HISTORY_LAYER_SEQUENCE.map(({ role, side }) => ({
    label: target.toLowerCase() + '-' + (role === 'R' ? 'rollback-' : '') + side,
    ...receipt.plan[role], links: 0, ok: true, problems: [],
  }))
  assert.deepEqual(observed.layers, expected, 'capture layer sequence and digests')
  return observed
}

function checkAssembly(receipt, observed, target) {
  assert(observed !== null && typeof observed === 'object' && !Array.isArray(observed),
    'history observed evidence must be an object')
  assert.equal(observed.bundle, receipt.bundle, 'history bundle must be this batch')
  assert.deepEqual(observed.assembled, receipt.result, 'history assembled result must be this batch')
  assert(Array.isArray(observed.slots), 'history slot lines must be an array')
  assert.deepEqual(observed.slots.map(slot => slot.role), ['N', 'C', 'R'], 'history slot roles')
  for (const { role, free, ...slot } of observed.slots) {
    assert(Number.isSafeInteger(free) && free > 16 * 1024 ** 2, 'history slot free space: ' + role)
    assert.deepEqual(slot, target.slots[role], 'history slot must be this batch: ' + role)
  }
  // 层证据只认真实行：本地生成的四个期望标签不得再冒充实测。
  assert(!Object.hasOwn(observed, 'labels'),
    'history evidence must carry real layer rows, not locally generated labels')
}

export function assertHistoryLabel(label) {
  assert(typeof label === 'string' && !label.startsWith('b107-') && !label.startsWith('s126-'),
    'an old 107 or 126 label cannot evidence the history target: ' + label)
  for (const role of ['C', 'R']) for (const side of ['input', 'runtime']) {
    if (label === historyLayerLabel(role, side)) return label
  }
  assert(false, 'unknown history layer label: ' + label)
}

// 一份读取逻辑：按出现顺序从真实日志行里只提取顶层层事件，不改写、不去重、不排序、不补行。
// 判定只看解析后的顶层结构，不看原文是否命中 label：
//   * 以 { 开头的行（允许前导空白与键后空白）必须是可解析的 JSON 对象，坏行立即拒绝；
//   * 带顶层 phase 的行是正常阶段事件（可带 label 或嵌套 label），不算层事件；
//   * 只有顶层 label 的行才是层事件候选，嵌套 label 不算；
//   * 基础装配标签与账户标签是正常非层事件，不计入层行。
export function readHistoryLayerRows(lines) {
  assert(Array.isArray(lines), 'history pipe lines must be an array')
  const rows = []
  for (const [index, raw] of lines.entries()) {
    if (typeof raw !== 'string') continue
    const text = raw.trim()
    if (!text.startsWith('{')) continue
    let row
    try {
      row = JSON.parse(text)
    } catch {
      assert.fail('unparsable history event line at line ' + index + ': ' + text.slice(0, 64))
    }
    assert(row !== null && typeof row === 'object' && !Array.isArray(row),
      'history event line must be a JSON object at line ' + index)
    if (Object.hasOwn(row, 'phase')) {
      assert(typeof row.phase === 'string' && row.phase.length > 0,
        'history phase event must carry a non-empty phase at line ' + index)
      continue
    }
    if (!Object.hasOwn(row, 'label')) continue
    assert(typeof row.label === 'string' && row.label.length > 0,
      'history top-level label must be a non-empty string at line ' + index)
    if (HISTORY_NON_LAYER_LABELS.includes(row.label)) continue
    rows.push(row)
  }
  return rows
}

// 严格核本批层行：每行都必须是本批四种标签之一，各一次、按实际生成顺序，
// 层数据逐字段等于本批实算（links 0、ok true、problems 空）。
// 重复、缺失、错序、混入其它版本层行、未知标签、坏值与空行冒充一律拒绝。
export function assertHistoryLayerRows(rows) {
  assert(Array.isArray(rows), 'history layer rows must be an array')
  for (const row of rows) {
    assert(row !== null && typeof row === 'object' && !Array.isArray(row), 'history layer row must be an object')
    assert(typeof row.label === 'string' && row.label.length > 0, 'history layer row must carry a non-empty label')
    assert(!Object.hasOwn(row, 'phase'), 'history layer row must not carry a phase: ' + row.label)
    assertHistoryLabel(row.label)
  }
  assert.deepEqual(rows.map(row => row.label), HISTORY_LAYER_SEQUENCE.map(({ role, side }) => historyLayerLabel(role, side)),
    'history layer rows must be exactly this batch four labels once each in generation order')
  for (const { role, side } of HISTORY_LAYER_SEQUENCE) {
    const label = historyLayerLabel(role, side)
    assert.deepEqual(rows.find(row => row.label === label),
      { label, ...HISTORY_TABLE[role], links: 0, ok: true, problems: [] },
      'history layer row must carry this batch layer data: ' + label)
  }
  return rows
}
