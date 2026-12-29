// 126 页面预检纯内核：只依赖 node 内置，不含任何批次摘要，也不含任何批次目录。
// 本模块的函数只由 s1-page-target.mjs 的受信入口喂入真实 controlManifest 与固定 126 回执；
// 直接调用仅用于形状与反控自测，不构成任何批次的签收。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { CAPTURE_ORDER } from '../controller/history-target.mjs'

export const sha = value => createHash('sha256').update(value).digest('hex')
const DIGEST = /^[0-9a-f]{64}$/

export const S1_PAGE_CHECK_OPTION = '--sealed-s1-page-check'
export const S1_INTENT_CHECK_OPTION = '--sealed-s1-intent-check'
export const S1_LIVE_OPTIONS = Object.freeze([
  '--sealed-s1-pages', '--sealed-s1-intents', '--sealed-s1-position-session',
])

// 交接内核为本批改写或生成的控制件：必须逐件钉本批账本、层、槽、预算与标签。
export const S1_BATCH_CONTROL_TOOLS = Object.freeze([
  'e48-control-k11.mjs', 'runtime-k11.mjs', 'slots.mjs', 'compact-live.mjs', 'handoff.sh', 'e48-h2.mjs',
])
// 驱动必须钉住的本批控制器；控制器必须钉住的本批改写件与探针。
const DRIVER_PINNED = Object.freeze(['handoff.sh'])
const CONTROLLER_PINNED = Object.freeze([
  'e48-control-k11.mjs', 'runtime-k11.mjs', 'slots.mjs', 'compact-live.mjs', 'e48-h2.mjs',
])

// 固定期望数：原始 54 项、3 份历史与 3 段按键查回一律不得由调用方调低或改写。
export const S1_PAGE_EXPECT = Object.freeze({ checks: 54, history: 3 })
export const S1_INTENT_EXPECT = Object.freeze({ checks: 54, history: 3, lookupLegs: 3 })

// 固定共用脚本底料：可逐件核验后使用，不是旧通过证明；只允许这两个批次目录与 browser45.sh。
export const S1_SHARED_MATERIAL = Object.freeze({
  profile: 'browser-31',
  watch: 'browser-30',
  browser45: 'c454f2893ffa650b50d0ba4ab0f08c0d5cec39f63dcc59b684e4a8875157cfa2',
  mounts: Object.freeze([177, 186]),
})

// 派生副本的限定暂存名：本批原工具不得被同名覆盖；copy 到临时 tools 原名时再验摘要。
export const S1_STAGE_NAMES = Object.freeze({
  'slots.mjs': 'page-slots.mjs',
  'e48-control-k11.mjs': 'intent-control-k11.mjs',
  'e48-h2.mjs': 'intent-h2.mjs',
})

export const OLD_IDENTITIES = new Set(['K11', 'K11L', 'K11LR', 'C48', 'C60', 'C65', 'C69', 'C73', 'C84', 'B107'])
export const OLD_CONTROL_IDENTITY = 'C84'
const OLD_LABEL = /b107-/
// 旧版本目录与旧票据一律禁用；browser-30/31 与 browser45.sh 是固定共用底料，不在此列。
export const FORBIDDEN_PAGE_SOURCE = /source-(109|114|116|119)|browser-35|bpcheck(116|119)/

// 与交接内核同形的锚点文本：全部由传入目标表推导，模块内不写任何批次常量。
const layer = value => "digest: '" + value.digest + "', files: " + value.files + ', bytes: ' + value.bytes
const title = row => row.sha256.slice(0, 8) + ' / ' + row.bytes + ' B'
const slotFiles = slots => JSON.stringify(Object.values(slots).map(slot => slot.files))
const slotKib = slots => 'assert.equal(kib,' + (slots.N.kib4 + slots.C.kib4 + slots.add.kib4) + ')'
const budgetKib = budget => 'assert.equal(kib,' + budget.kib + ')'
const layerLabel = (identity, role, side) =>
  identity.toLowerCase() + '-' + (role === 'R' ? 'rollback-' : '') + side
const g5 = value => 'E48_G5_DIGEST=' + value.digest + ' E48_G5_BYTES=' + value.bytes
  + ' E48_G5_FILES=' + value.files

export function requiredPins(identity, table) {
  const rows = table.contract.rows
  const lower = identity.toLowerCase()
  const labels = []
  const expects = []
  for (const role of ['C', 'R']) {
    for (const side of ['input', 'runtime']) labels.push('--label ' + layerLabel(identity, role, side))
    expects.push('--expect ' + table[role].digest + ' --files ' + table[role].files
      + ' --bytes ' + table[role].bytes)
  }
  return {
    'e48-control-k11.mjs': [
      rows.sha256, 'const V4_ROWS_BYTES = ' + rows.bytes, 'e48-' + lower + '-control-ncrc',
      layer(table.C), layer(table.R), title(rows), identity,
    ],
    'runtime-k11.mjs': [rows.sha256, table.retainHash],
    'slots.mjs': [rows.sha256, slotFiles(table.slots), slotKib(table.slots)],
    'compact-live.mjs': [JSON.stringify(table.budget), budgetKib(table.budget)],
    'handoff.sh': [...labels, ...expects, g5(table.C)],
    'e48-h2.mjs': [],
  }
}

export function stalePins(previous) {
  const rows = previous.contract.rows
  return {
    'e48-control-k11.mjs': [
      rows.sha256, 'const V4_ROWS_BYTES = ' + rows.bytes, layer(previous.C), layer(previous.R),
      title(rows), OLD_CONTROL_IDENTITY,
    ],
    'runtime-k11.mjs': [rows.sha256],
    'slots.mjs': [rows.sha256, slotFiles(previous.slots), slotKib(previous.slots)],
    'compact-live.mjs': [JSON.stringify(previous.budget), budgetKib(previous.budget)],
    'handoff.sh': [],
    'e48-h2.mjs': [],
  }
}

// 目标形状与互钉：只核形状与回执—目标表互钉，不重复核上游已核的表内容。
export function assertTarget(target) {
  assert(target !== null && typeof target === 'object' && !Array.isArray(target),
    'S1 页面目标必须是对象')
  const { identity, table, receipt, toolNames, previous, rewritten } = target
  assert(typeof identity === 'string' && /^[A-Z][A-Z0-9]{1,7}$/.test(identity),
    'S1 页面目标标识形状非法: ' + identity)
  assert(!OLD_IDENTITIES.has(identity), '旧目标标识不得驱动新页面预检: ' + identity)
  assert(table !== null && typeof table === 'object' && !Array.isArray(table), 'S1 页面目标缺已核目标表')
  const rows = table.contract && table.contract.rows
  assert(rows && DIGEST.test(rows.sha256) && Number.isSafeInteger(rows.bytes) && rows.bytes > 0
    && Number.isSafeInteger(table.contract.count) && table.contract.count > 0, 'S1 目标表缺账本形状')
  assert(DIGEST.test(table.source) && DIGEST.test(table.ledgerBefore) && DIGEST.test(table.retainHash),
    'S1 目标表缺来源、先前账本或保留摘要')
  for (const role of ['N', 'C', 'R']) {
    const value = table[role]
    assert(value && DIGEST.test(value.digest) && Number.isSafeInteger(value.files)
      && Number.isSafeInteger(value.bytes), 'S1 目标表缺层形状: ' + role)
  }
  const slots = table.slots
  assert(slots !== null && typeof slots === 'object' && !Array.isArray(slots), 'S1 目标表缺槽')
  assert.deepEqual(Object.keys(slots), ['N', 'C', 'R', 'add', 'save'], '槽键序必须为 N、C、R、add、save')
  for (const key of ['N', 'C', 'R', 'add', 'save']) {
    const slot = slots[key]
    assert(slot && DIGEST.test(slot.hash) && Number.isSafeInteger(slot.files)
      && Number.isSafeInteger(slot.kib4) && slot.kib4 > 0, 'S1 目标表缺槽形状: ' + key)
  }
  const budget = table.budget
  assert(budget !== null && typeof budget === 'object' && !Array.isArray(budget), 'S1 目标表缺预算')
  assert(Number.isSafeInteger(budget.kib) && budget.kib > 0
    && Number.isSafeInteger(budget.consolidated) && Number.isSafeInteger(budget.retained)
    && Array.isArray(budget.moves) && budget.moves.length === 3
    && budget.moves.every(Number.isSafeInteger), 'S1 目标表预算形状非法')
  const web = table.web
  assert(web && DIGEST.test(web.indexC) && Number.isSafeInteger(web.C) && Number.isSafeInteger(web.R),
    'S1 目标表缺 web 目标')
  assert(receipt !== null && typeof receipt === 'object' && !Array.isArray(receipt),
    'S1 页面目标缺本批回执')
  assert(Number.isSafeInteger(receipt.batch) && receipt.batch > 0, '本批回执批号非法')
  assert(receipt.tools !== null && typeof receipt.tools === 'object' && !Array.isArray(receipt.tools),
    '本批回执缺工具摘要')
  assert(Array.isArray(toolNames) && toolNames.length > 0
    && toolNames.every(name => typeof name === 'string' && name && !name.includes('/') && !name.includes('..'))
    && new Set(toolNames).size === toolNames.length, '本批工具名清单非法')
  assert.deepEqual(Object.keys(receipt.tools).sort(), [...toolNames].sort(),
    '回执工具名必须与本批工具名一致')
  for (const name of toolNames) assert(DIGEST.test(receipt.tools[name]), '回执工具摘要形状: ' + name)
  if (toolNames.includes('bplus-check.sh') && Object.hasOwn(receipt, 'driver')) {
    assert.equal(receipt.driver, receipt.tools['bplus-check.sh'], '回执 driver 必须等于 bplus-check.sh 摘要')
  }
  const result = receipt.result
  assert(result !== null && typeof result === 'object' && !Array.isArray(result), '本批回执缺实算结果')
  assert.equal(result.ledger, rows.sha256, '回执账本必须等于目标表账本')
  assert.equal(result.rows, table.contract.count, '回执行数必须等于目标表行数')
  assert.equal(result.source, table.source, '回执来源作用域必须等于目标表来源')
  assert(Number.isSafeInteger(result.rollback) && result.rollback >= 0, '回执回滚件数非法')
  // 上一版目标表：只用于拒绝混版，必须由同一受信控制器给出，不得缺省。
  assert(previous !== null && typeof previous === 'object' && !Array.isArray(previous),
    'S1 页面目标缺上一版目标表（无法拒绝混版）')
  const priorRows = previous.contract && previous.contract.rows
  assert(priorRows && DIGEST.test(priorRows.sha256) && Number.isSafeInteger(priorRows.bytes)
    && priorRows.bytes > 0, '上一版目标表缺账本形状')
  assert.notEqual(priorRows.sha256, rows.sha256, '上一版账本不得等于本批账本')
  for (const role of ['C', 'R']) {
    const value = previous[role]
    assert(value && DIGEST.test(value.digest) && Number.isSafeInteger(value.files)
      && Number.isSafeInteger(value.bytes), '上一版目标表缺层形状: ' + role)
  }
  const priorSlots = previous.slots
  assert(priorSlots !== null && typeof priorSlots === 'object' && !Array.isArray(priorSlots),
    '上一版目标表缺槽')
  for (const key of ['N', 'C', 'add']) {
    const slot = priorSlots[key]
    assert(slot && Number.isSafeInteger(slot.files) && Number.isSafeInteger(slot.kib4),
      '上一版目标表缺槽形状: ' + key)
  }
  const priorBudget = previous.budget
  assert(priorBudget !== null && typeof priorBudget === 'object' && !Array.isArray(priorBudget)
    && Number.isSafeInteger(priorBudget.kib) && priorBudget.kib > 0, '上一版目标表缺预算')
  if (rewritten !== undefined) {
    assert(Array.isArray(rewritten), '重写件清单必须是数组')
    for (const name of rewritten) assert(toolNames.includes(name), '重写件必须是本批工具: ' + name)
  }
  return target
}

// 禁盲信传入 files：工具集必须恰好是五件封存工具与六件本批控制件；
// 未被内核重写的封存工具必须逐字节等于回执摘要；本批控制件必须钉本批账本、层、槽、预算与标签，
// 不得残留上一版内容；驱动与控制器必须互相钉住本批摘要。空件、多件、混版与旧标签一律拒绝。
export function assertToolSet(files, target) {
  assertTarget(target)
  const { identity, table, receipt, toolNames } = target
  assert(files !== null && typeof files === 'object' && !Array.isArray(files), '本批工具集必须是对象')
  const expected = [...new Set([...toolNames, ...S1_BATCH_CONTROL_TOOLS])]
  assert.deepEqual(Object.keys(files).sort(), [...expected].sort(),
    '本批工具集必须恰好是五件封存工具与六件本批控制件')
  const bytes = {}
  for (const name of expected) {
    const value = files[name]
    assert(Buffer.isBuffer(value) || value instanceof Uint8Array || typeof value === 'string',
      '本批工具必须是字节: ' + name)
    const raw = Buffer.isBuffer(value) ? value : Buffer.from(value)
    assert(raw.length > 0, '空件: ' + name)
    bytes[name] = raw
  }
  const digests = Object.fromEntries(expected.map(name => [name, sha(bytes[name])]))
  const rewritten = new Set(target.rewritten ?? [])
  for (const name of toolNames) {
    if (rewritten.has(name)) {
      assert.notEqual(digests[name], receipt.tools[name], '声明重写但字节未变: ' + name)
    } else {
      assert.equal(digests[name], receipt.tools[name], '本批工具必须逐字节等于回执摘要: ' + name)
    }
  }
  const text = name => bytes[name].toString('utf8')
  const pins = requiredPins(identity, table)
  for (const name of S1_BATCH_CONTROL_TOOLS) {
    const body = text(name)
    for (const pin of pins[name]) {
      assert(body.includes(pin), name + ' 必须钉本批目标: ' + pin.slice(0, 96))
    }
  }
  const stale = stalePins(target.previous)
  for (const name of S1_BATCH_CONTROL_TOOLS) {
    const body = text(name)
    for (const pin of stale[name]) {
      assert(!body.includes(pin), name + ' 残留上一版内容（混版）: ' + pin.slice(0, 96))
    }
  }
  assert(!OLD_LABEL.test(text('handoff.sh')), '本批控制器不得带旧 107 标签')
  const driver = text('bplus-check.sh')
  for (const name of DRIVER_PINNED) {
    assert(driver.includes('sha256sum "$dispatch/' + name + '" | cut -c1-64) == ' + digests[name]),
      '驱动必须钉本批 ' + name)
  }
  if (toolNames.includes('bplus-assemble.mjs')) {
    assert(driver.includes(digests['bplus-assemble.mjs']), '驱动必须钉本批装配件')
    assert(!driver.includes(receipt.tools['bplus-assemble.mjs']), '驱动不得残留改写前的装配件摘要')
  }
  const controller = text('handoff.sh')
  for (const name of CONTROLLER_PINNED) {
    assert(controller.includes(digests[name]), '本批控制器必须钉 ' + name)
  }
  return digests
}

// 旧入口映射逐字保持；本批页面预检只走本批交接，且必须带本批回执驱动（bindControls 依赖）。
export function resolvePageOptions(option, names = {}) {
  const assembly = names.assembly
  const handoff = names.handoff
  const receipts = names.receipts
  const positionOnly = option === '--position'
  const positionSession = option === '--sealed-position-session'
  const intents = option === '--sealed-intent-check' || option === '--sealed-intents'
  const pageMode = option === '--sealed-page-check' || option === '--sealed-intent-check' ? 'pre'
    : option === '--sealed-pages' || option === '--sealed-intents' || positionSession ? 'live' : undefined
  const sealedReturnN = option === '--sealed-return-n'
  const sealedFault = option === '--sealed-start-fault' || sealedReturnN
  const sealedPrestart = option === '--sealed-prestart' || sealedFault
  const sealedReceipts = option === '--sealed-receipts' || sealedPrestart || !!pageMode
  const sealedHandoff = option === '--sealed-handoff' || sealedReceipts
  const sealedAssembly = option === '--sealed-assembly' || sealedHandoff
  const s1PageCheck = option === S1_PAGE_CHECK_OPTION
  const s1IntentCheck = option === S1_INTENT_CHECK_OPTION
  const s1Page = s1PageCheck || s1IntentCheck
  const s1Live = S1_LIVE_OPTIONS.includes(option)
  const sealedS1Receipts = option === receipts || s1Page
  const sealedS1Handoff = option === handoff || sealedS1Receipts || s1Page
  const sealedS1Assembly = option === assembly || sealedS1Handoff
  const sealedBinding = option === '--sealed-binding' || sealedAssembly || sealedS1Assembly
  const sealedDisplay = option === '--sealed-display' || sealedBinding
  const sealedBundle = option === '--sealed-bundle' || sealedDisplay
  const sealedClients = option === '--sealed-clients'
  const probes = positionOnly || option === '--probes' || sealedClients
  const bundle = option === '--bundle'
  // 新旧预检不得混用：本批页面入口只走本批交接，旧页面模式、旧回执与旧交接一律保持未触发。
  if (s1Page || s1Live) {
    assert.equal(pageMode, undefined, '本批页面入口不得触发旧页面模式')
    assert.equal(intents, false, '本批页面入口不得触发旧 intent 模式')
    assert.equal(sealedReceipts, false, '本批页面入口不得触发旧回执')
    assert.equal(sealedHandoff, false, '本批页面入口不得触发旧交接')
    assert.equal(sealedS1Receipts, s1Page, '本批页面预检必须带本批回执驱动，live 入口不得改写回执模式')
  }
  return {
    positionOnly, positionSession, intents, pageMode, sealedReturnN, sealedFault,
    sealedPrestart, sealedReceipts, sealedHandoff, sealedAssembly, sealedS1Receipts,
    sealedS1Handoff, sealedS1Assembly, sealedBinding, sealedDisplay, sealedBundle,
    sealedClients, probes, bundle, s1PageCheck, s1IntentCheck, s1Page, s1Live,
  }
}

// 未签收前任何 live 入口明确拒绝；不编造印章、不借用旧预检摘要、不解除历史资格与交易限制。
export function refuseS1Live(option) {
  assert(S1_LIVE_OPTIONS.includes(option), '不是本批 live 入口: ' + option)
  assert.fail('REFUSE: ' + option + ' 需要本批 live 实物与签收；页面预检本身不构成放行，'
    + '当前不得解除 live、历史资格或交易限制。')
}

// ── 历史版（已核 127）页面预检：与 S1 共用同一内核，只叠加本版入口映射、批号闸门与本批标签守卫。 ──
// 本段只新增导出；resolvePageOptions、refuseS1Live、assertTarget 与 assertToolSet 一字未改。
export const HISTORY_PAGE_CHECK_OPTION = '--sealed-history-page-check'
export const HISTORY_INTENT_CHECK_OPTION = '--sealed-history-intent-check'
export const HISTORY_LIVE_OPTIONS = Object.freeze([
  '--sealed-history-pages', '--sealed-history-intents', '--sealed-history-position-session',
])
export const HISTORY_PAGE_MIN_BATCH = 129

// 已核版本标签前缀：控制器不得带任何其它已核版本的标签。
const KNOWN_LABEL_PREFIXES = Object.freeze(['b107-', 's126-', 'hist-', ...CAPTURE_ORDER.map(t => t.toLowerCase() + '-')])

// 本批标签守卫：旧入口不使用本函数（保持逐字节不变），新批次入口在 assertToolSet 之外叠加。
// 只核关心的已核版本标签：四种本批标签必须精确且各出现一次；其它旧版本、变体与重复一律拒。
// 实际脚本里的 --label e48-g5-C、account-scope-before/after 等非版本标签一律不误伤。
export function assertBatchLabels(text, identity) {
  assert(typeof text === 'string' && text.length > 0, 'controller text must be a non-empty string')
  assert(typeof identity === 'string' && /^[A-Z][A-Z0-9]{1,7}$/.test(identity),
    'identity shape: ' + identity)
  const own = identity.toLowerCase() + '-'
  assert(KNOWN_LABEL_PREFIXES.includes(own), 'unknown batch identity: ' + identity)
  const required = ['C', 'R'].flatMap(role => ['input', 'runtime']
    .map(side => layerLabel(identity, role, side)))
  const seen = new Map()
  // --label 之后允许任意空白（换行、多空格都算），只取紧随的第一个记号：空白变体不得绕过检查。
  for (const match of text.matchAll(/--label\s+(\S+)/g)) {
    const token = match[1]
    // Reject unknown capture batches as well, but leave unrelated labels alone.
    if (!/^cap\d+-/i.test(token) && !KNOWN_LABEL_PREFIXES.some(prefix => token.startsWith(prefix))) continue
    assert(token.startsWith(own),
      'controller must not carry another version label: ' + token)
    seen.set(token, (seen.get(token) ?? 0) + 1)
  }
  for (const label of required) {
    assert.equal(seen.get(label) ?? 0, 1,
      'controller must label ' + label + ' exactly once: ' + (seen.get(label) ?? 0))
  }
  for (const token of seen.keys()) {
    assert(required.includes(token),
      'controller must not carry a variant of this batch label: ' + token)
  }
  return text
}

// 上一版残留守卫（新批次入口叠加使用）：逐件拒绝上一版的账本、层、槽与预算钉。
// 与 stalePins 的区别：两版完全相同的钉（共有层或共有槽）不算残留，只拒真正属于上一版的钉；
// 否则共用同一层或同一槽的两版会被误判为混版。
export function assertNoPreviousResidue(files, identity, table, previous) {
  assert(files !== null && typeof files === 'object' && !Array.isArray(files), '本批工具集必须是对象')
  const required = requiredPins(identity, table)
  const stale = stalePins(previous)
  const names = Object.keys(required)
  for (const name of names) {
    const value = files[name]
    assert(value !== undefined && value !== null, '本批工具缺失: ' + name)
    const body = Buffer.isBuffer(value) ? value.toString('utf8') : String(value)
    const own = new Set(required[name])
    for (const pin of stale[name]) {
      if (own.has(pin)) continue
      assert(!body.includes(pin), name + ' 残留上一版内容（混版）: ' + pin.slice(0, 96))
    }
  }
  return names
}

// 历史版页面入口映射：复用 resolvePageOptions 的旧入口判定，再叠加本版三项。
export function resolveHistoryPageOptions(option) {
  const base = resolvePageOptions(option)
  const historyPageCheck = option === HISTORY_PAGE_CHECK_OPTION
  const historyIntentCheck = option === HISTORY_INTENT_CHECK_OPTION
  const historyPage = historyPageCheck || historyIntentCheck
  const historyLive = HISTORY_LIVE_OPTIONS.includes(option)
  if (historyPage || historyLive) {
    assert.equal(base.pageMode, undefined, '本批页面入口不得触发旧页面模式')
    assert.equal(base.intents, false, '本批页面入口不得触发旧 intent 模式')
    assert.equal(base.sealedReceipts, false, '本批页面入口不得触发旧回执')
    assert.equal(base.sealedHandoff, false, '本批页面入口不得触发旧交接')
    assert.equal(base.s1Page, false, '本批页面入口不得触发 S1 页面预检')
    assert.equal(base.s1Live, false, '本批页面入口不得触发 S1 live 入口')
  }
  return { ...base, historyPageCheck, historyIntentCheck, historyPage, historyLive }
}

// 未签收前任何 live 入口明确拒绝；不编造印章、不借用旧预检摘要、不解除历史资格与交易限制。
export function refuseHistoryLive(option) {
  assert(HISTORY_LIVE_OPTIONS.includes(option), '不是本批 live 入口: ' + option)
  assert.fail('REFUSE: ' + option + ' 需要本批 live 实物与签收；页面预检本身不构成放行，'
    + '当前不得解除 live、历史资格或交易限制。')
}

// 历史版页面预检批号闸门：只放行三位、无前导零且 >= 129 的新批。
export function assertHistoryPageBatch(id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id),
    'history page batch id must be 100..999 without a leading zero: ' + id)
  const n = Number(id)
  assert(Number.isInteger(n) && n >= HISTORY_PAGE_MIN_BATCH,
    'history page batch id must be >= ' + HISTORY_PAGE_MIN_BATCH + ': ' + id)
  return id
}

// ── 历史版 live 入口（已核 130 预检）：只叠加本版 live 闸门、固定预检钉与固定 live 形状。 ──
// 本段只新增导出；resolvePageOptions、refuseS1Live、assertTarget、assertToolSet 与历史版页面段一字未改。
export const HISTORY_LIVE_MIN_BATCH = 131
// 本次真实支持的两个 live 入口；--sealed-history-pages 仍未支持，继续拒绝。
export const HISTORY_LIVE_SUPPORTED_OPTIONS = Object.freeze([
  '--sealed-history-intents', '--sealed-history-position-session',
])
// 已核 130 预检：唯一 bpcheck130-*.log.pipe，按原始字节与固定摘要核验，不得调低或回退旧版票据。
export const HISTORY_LIVE_PREFLIGHT = Object.freeze({
  tag: 'bpcheck130-',
  sha: '764f2430f0cf37ad04fa4b748695a8e362ea6f0149a4eb546cc8682130367f9e',
  bytes: 124996,
  result: Object.freeze({ groups: 16, reads: 52, identities: 2, lookupLegs: 3 }),
})
// live 共用底料：live 明确选 browser-35；browser45 与挂载段与页面预检同一固定底料。
export const HISTORY_LIVE_MATERIAL = Object.freeze({
  live: 'browser-35',
  browser45: 'c454f2893ffa650b50d0ba4ab0f08c0d5cec39f63dcc59b684e4a8875157cfa2',
  mounts: Object.freeze([177, 186]),
})
// live 判定的固定形状：19 次访问、7 次持键、13 份文档、2 个身份、3 段查回、
// 6 次刷新、3 次核对、2 次跨渠道拒绝。
export const HISTORY_LIVE_EXPECT = Object.freeze({
  visits: 19, held: 7, documents: 13, identities: 2, lookupLegs: 3,
  reloads: 6, resolved: 3, crossChannelLocked: 2,
})
// 未决事件的固定读取形状：9 个事件、3 个 resolved、每个 resolved 8 个读取位、共 27 次读取。
export const HISTORY_LIVE_PENDING = Object.freeze({ events: 9, resolved: 3, slots: 24, reads: 27 })

// 历史版 live 批号闸门：只放行三位、无前导零且 >= 131 的新批。
export function assertHistoryLiveBatch(id) {
  assert(typeof id === 'string' && /^[1-9]\d{2}$/.test(id),
    'history live batch id must be 100..999 without a leading zero: ' + id)
  const n = Number(id)
  assert(Number.isInteger(n) && n >= HISTORY_LIVE_MIN_BATCH,
    'history live batch id must be >= ' + HISTORY_LIVE_MIN_BATCH + ': ' + id)
  return id
}

// 本批 130 预检判定：四项必须逐项等于固定期望，不得调低、不得回退旧版票据。
export function assertHistoryLivePreflight(result) {
  assert(result !== null && typeof result === 'object' && !Array.isArray(result),
    '本批预检判定结果必须是对象')
  const picked = { groups: result.groups, reads: result.reads,
    identities: result.identities, lookupLegs: result.lookupLegs }
  assert.deepEqual(picked, { ...HISTORY_LIVE_PREFLIGHT.result }, '本批预检必须逐项等于固定期望')
  return result
}

// 未决事件的读取统计：只统计 resolved 事件的读取位与读取次数，reload 事件按已核形状不带读取数组。
export function pendingReadTotals(bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes)
  const events = text.split(/\r?\n/).filter(line => line.startsWith('E48_PENDING '))
    .map(line => JSON.parse(line.slice('E48_PENDING '.length)))
  const resolved = events.filter(event => event.point === 'resolved')
  let slots = 0
  let reads = 0
  for (const event of resolved) {
    assert(Array.isArray(event.reads), 'resolved 事件必须带读取数组')
    slots += event.reads.length
    for (const value of event.reads) {
      assert(Number.isSafeInteger(value) && value > 0, '读取计数必须为正整数')
      reads += value
    }
  }
  return { events: events.length, resolved: resolved.length, slots, reads }
}

// live 复判：判定结果与未决读取统计都必须逐项等于固定形状。
export function assertHistoryLiveResult(result, totals) {
  assert(result !== null && typeof result === 'object' && !Array.isArray(result),
    'live 判定结果必须是对象')
  const picked = {}
  for (const key of Object.keys(HISTORY_LIVE_EXPECT)) picked[key] = result[key]
  assert.deepEqual(picked, { ...HISTORY_LIVE_EXPECT }, 'live 判定结果必须逐项等于固定期望')
  assert(['absent', 'verify', 'elsewhere'].includes(result.rollbackFocus),
    '回滚焦点必须来自已核集合: ' + result.rollbackFocus)
  assert(totals !== null && typeof totals === 'object' && !Array.isArray(totals),
    '未决读取统计必须是对象')
  assert.deepEqual(totals, { ...HISTORY_LIVE_PENDING }, '未决读取统计必须逐项等于固定期望')
  return result
}

// HIST live 普通页面读取的逐次 calls 固定序列：117 与 120 的实际 E48_TAB 按次序完全一致，
// 19 次访问、60 个读取位、72 次读取。只验访问次数、读取位个数或读取总数会漏掉加一、减一与等和错位，
// 因此必须逐次逐位比对。
export const HISTORY_LIVE_TAB_CALLS = Object.freeze(
  '111 111 111 111 2111 222 111 111 111 111 2111 222 111 111 111 111 2111 222 111'
    .split(' ').map(group => Object.freeze([...group].map(Number))))
export const HISTORY_LIVE_TAB_TOTALS = Object.freeze({ visits: 19, positions: 60, reads: 72 })

// 从原始字节取普通页面逐次访问的 calls：只认 E48_TAB 行（E48_TAB_OFFLINE 不匹配）。
export function historyLiveTabCalls(bytes) {
  const text = Buffer.isBuffer(bytes) ? bytes.toString('utf8') : String(bytes)
  return text.split(/\r?\n/).filter(line => line.startsWith('E48_TAB '))
    .map(line => JSON.parse(line.slice('E48_TAB '.length)).calls)
}

// 普通页面读取的逐次判定：每次访问的 calls 必须按次序逐位等于已核序列。
export function assertHistoryLiveTabCalls(bytes) {
  const calls = historyLiveTabCalls(bytes)
  assert.equal(calls.length, HISTORY_LIVE_TAB_CALLS.length,
    '普通页面访问次数必须等于已核 19 次: ' + calls.length)
  for (const [index, expected] of HISTORY_LIVE_TAB_CALLS.entries()) {
    assert(Array.isArray(calls[index]), '第 ' + (index + 1) + ' 次访问必须带读取数组')
    assert.deepEqual(calls[index], [...expected],
      '第 ' + (index + 1) + ' 次访问的逐次读取必须等于已核序列')
  }
  const positions = calls.reduce((n, row) => n + row.length, 0)
  const reads = calls.reduce((n, row) => n + row.reduce((m, v) => m + v, 0), 0)
  const totals = { visits: calls.length, positions, reads }
  assert.deepEqual(totals, { ...HISTORY_LIVE_TAB_TOTALS },
    '普通页面读取总数必须等于已核 19 次 60 位 72 次')
  return totals
}
