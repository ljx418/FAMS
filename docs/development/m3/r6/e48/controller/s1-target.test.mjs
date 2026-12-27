// 纯测试（非实跑）：只核已核 126 的目标参数表与闸门，并对真实层行做解析与正反核。
// 不模拟任何真实装配、交接或解码成功；实物 --check 与控制器接管验收由总控负责。
// 第二稿：按总控已核的 111/114 技术日志真实布局补齐合成对照（四行之前三个基础装配标签、
// 两个账户标签，四行之后带 phase 的非层事件，含顶层 label 与嵌套 label 两种形态）。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  S1_ASSEMBLY_BATCH, S1_CONTROL_TARGET, S1_HANDOFF_MIN_BATCH, S1_LAYER_SEQUENCE, S1_NON_LAYER_LABELS,
  S1_RECEIPT_RESULT, S1_STREAM_CHECK_SHA, S1_TABLE, S1_TOOL_NAMES,
  assertS1AssemblyEvidence, assertS1HandoffBatch, assertS1Label, assertS1LayerRows, assertS1Receipt,
  assertS1StreamCheck, assertS1TableMatches, assertS1ToolDigests, isS1ControlTarget, readS1LayerRows,
  s1ControlTarget, s1LayerLabel,
} from './s1-target.mjs'

const B107 = Object.freeze({
  source: 'ed196c93043c011d553efd311ee685267f5dc7ce9f81a032cd9888484b2584b9',
  ledger: 'be2eb13cec18b0a630376b90bc13d6256ef5dd9ffb3d8d5f582c7ddfcba82858',
  rows: 3135,
  C: Object.freeze({ files: 2054, bytes: 25107740, digest: 'cccd35e74656090f589db49543dca15792c479d18c8994cfd5b123dbd0eb1a30' }),
  slotC: Object.freeze({ files: 2156, hash: 'e58ae99f4f6d0426037e636a3aeae002aa8568d53c30d26856de4503220ab25c', kib4: 38604 }),
  budget: Object.freeze({ kib: 62264, consolidated: 575, retained: 43, moves: Object.freeze([575, 652, 618]) }),
})

const receipt126 = () => ({
  scope: 'OFFLINE_ASSEMBLY_ONLY',
  batch: S1_ASSEMBLY_BATCH,
  driver: 'a'.repeat(64),
  bundle: '2066610b6b107fc89a41b02137f3424b4ba1de92e12332e5f0474af32654a4fc',
  tools: {
    'bplus-verify.mjs': 'b'.repeat(64),
    'phase-read-manifest.json': 'c'.repeat(64),
    'bplus-assemble.mjs': 'd'.repeat(64),
    'd47f-linkaudit.mjs': 'e'.repeat(64),
    'bplus-check.sh': 'a'.repeat(64),
  },
  capacity: { limitKiB: 149576, usedKiB: 143520 },
  result: { ...S1_RECEIPT_RESULT },
  serviceStarted: false,
  switchTested: false,
})

const expectedFrom = table => ({
  priorLedger: table.ledgerBefore,
  scope: table.source,
  rows: { sha256: table.contract.rows.sha256, bytes: table.contract.rows.bytes, count: table.contract.count },
  trees: table.contract.trees,
  legs: table.contract.legs,
  layers: { N: table.N, C: table.C, R: table.R },
  slots: table.slots,
  budget: table.budget,
})

// 真实层行：与 e48-layer-cli.mjs 的输出口径一致，label 在首键，随后是层数据与 links/ok/problems。
const layerRow = (role, side, patch = {}) => ({
  label: s1LayerLabel(role, side), ...S1_TABLE[role], links: 0, ok: true, problems: [], ...patch,
})
const layerRows = () => S1_LAYER_SEQUENCE.map(({ role, side }) => layerRow(role, side))
const baseRow = (label, layer) => ({ label, ...layer, links: 0, ok: true, problems: [] })
const accountRow = label => baseRow(label, { files: 2704, bytes: 27999649, digest: 'f'.repeat(64) })

// 完整真实布局的合成 pipe（顺序按总控已核的 111/114 技术日志）：
// 四行之前有三个顶级基础装配标签，四行之后有两个账户标签与四个带 phase 的非层事件
// （stop-C、continuation-R、stop-R-start-C、stop-final，分别带顶层 label 或嵌套 label）。
const realPipe = (rows = layerRows()) => [
  '{"phase":"e48-cgroup-probe","available":true,"memoryPeakBytes":1048576}',
  '{"phase":"stream-check","ok":true,"links":3}',
  '{"phase":"audit","ok":true,"links":5,"escaping":0}',
  '{"phase":"audit","ok":true,"links":5,"escaping":0}',
  'BPLUS_BUNDLE ' + 'b'.repeat(64),
  ...['N', 'C', 'R'].map(role => 'E48_SOURCE_SLOT ' + JSON.stringify({ role, free: 800 * 1024 ** 2, ...S1_TABLE.slots[role] })),
  'E48_BPLUS_ASSEMBLED ' + JSON.stringify(S1_RECEIPT_RESULT),
  JSON.stringify(baseRow('e48-assembled-C', S1_TABLE.C)),
  JSON.stringify(baseRow('e48-assembled-R', S1_TABLE.R)),
  JSON.stringify(baseRow('e48-g5-C', S1_TABLE.C)),
  ...rows.map(row => JSON.stringify(row)),
  JSON.stringify(accountRow('account-scope-before')),
  JSON.stringify(accountRow('account-scope-after')),
  '{"phase":"stop-C","label":"C-before-R","ok":true}',
  '{"phase":"continuation-R","payload":{"label":"s126-input","links":0}}',
  '{"phase":"stop-R-start-C","label":"R-before-C","ok":true}',
  '{"phase":"stop-final","controller":{"label":"C-final"},"ok":true}',
  '{"dir":"/tmp/root/work/C/frontend/dist","digest":"' + 'a'.repeat(64) + '"}',
  'C_UNIT_MEMORY_PEAK_BYTES=1048576',
  '',
]

test('已核目标表自洽：键序、摘要形状与独立身份', () => {
  assert.deepEqual(Object.keys(S1_TABLE.slots), ['N', 'C', 'R', 'add', 'save'])
  assert.deepEqual(Object.keys(S1_TABLE.budget), ['kib', 'consolidated', 'retained', 'moves'])
  assert.equal(S1_TABLE.contract.count, 3139)
  for (const digest of [S1_TABLE.source, S1_TABLE.ledgerBefore, S1_TABLE.retainHash,
    S1_TABLE.contract.rows.sha256, S1_TABLE.N.digest, S1_TABLE.C.digest, S1_TABLE.R.digest]) {
    assert.match(digest, /^[0-9a-f]{64}$/)
  }
  assert.deepEqual(s1ControlTarget(), S1_TABLE)
  const copy = s1ControlTarget()
  copy.slots.C.files = 1
  assert.equal(S1_TABLE.slots.C.files, 2160, 'the pinned table must stay immutable')
  // 新目标标识独立：不得与 B107 的来源、账本、C 层、槽或预算相同。
  assert.equal(isS1ControlTarget(S1_CONTROL_TARGET), true)
  assert.equal(isS1ControlTarget('B107'), false)
  assert.notEqual(S1_TABLE.source, B107.source)
  assert.notEqual(S1_TABLE.contract.rows.sha256, B107.ledger)
  assert.notEqual(S1_TABLE.contract.count, B107.rows)
  assert.notDeepEqual(S1_TABLE.C, B107.C)
  assert.notDeepEqual(S1_TABLE.slots.C, B107.slotC)
  assert.notDeepEqual(S1_TABLE.budget, B107.budget)
})

test('交接批号闸门：只放行三位且 >= 127 的新批', () => {
  for (const id of ['127', '128', '999']) assert.equal(assertS1HandoffBatch(id), id)
  for (const id of ['126', '107', '99', '0127', '1270', 'abc', '', 127, null, undefined]) {
    assert.throws(() => assertS1HandoffBatch(id))
  }
  assert.equal(S1_HANDOFF_MIN_BATCH, 127)
})

test('已核回执身份：批号、五件、实算结果与离线声明逐项绑定', () => {
  assert.equal(assertS1Receipt(receipt126()).batch, S1_ASSEMBLY_BATCH)
  const bad = patch => { const receipt = receipt126(); patch(receipt); return receipt }
  for (const patch of [
    r => { r.batch = 107 },
    r => { r.batch = 127 },
    r => { r.scope = 'ONLINE' },
    r => { r.result = { ...r.result, ledger: B107.ledger } },
    r => { r.result = { ...r.result, rows: B107.rows } },
    r => { r.result = { ...r.result, source: B107.source } },
    r => { r.result = { ...r.result, rollback: 1 } },
    r => { delete r.tools['d47f-linkaudit.mjs'] },
    r => { r.tools['bplus-clients.mjs'] = 'f'.repeat(64) },
    r => { r.tools['bplus-check.sh'] = 'g'.repeat(64) },
    r => { r.tools['bplus-verify.mjs'] = 'zz' },
    r => { r.serviceStarted = true },
    r => { r.switchTested = true },
    r => { r.capacity = { limitKiB: 100, usedKiB: 200 } },
    r => { r.tools = null },
    r => { r.result = null },
  ]) {
    assert.throws(() => assertS1Receipt(bad(patch)))
  }
})

test('拼接前五件逐件一致：少件、错件、多件与旧 107 工具集一律拒绝', () => {
  const receipt = receipt126()
  const files = () => ({ ...receipt.tools })
  assert.deepEqual(assertS1ToolDigests(files(), receipt.tools), [...S1_TOOL_NAMES].sort())
  assert.throws(() => assertS1ToolDigests({ ...files(), 'bplus-assemble.mjs': 'f'.repeat(64) }, receipt.tools))
  assert.throws(() => assertS1ToolDigests({ ...files(), 'bplus-check.sh': undefined }, receipt.tools))
  assert.throws(() => assertS1ToolDigests({ ...files(), 'bplus-clients.mjs': 'f'.repeat(64) }, receipt.tools))
  const missing = files()
  delete missing['phase-read-manifest.json']
  assert.throws(() => assertS1ToolDigests(missing, receipt.tools))
  // 旧 107 的同名工具集（摘要不同）不得被当作本批五件。
  const old = Object.fromEntries(S1_TOOL_NAMES.map((name, i) => [name, String(i).repeat(64)]))
  assert.throws(() => assertS1ToolDigests(files(), old))
  assert.throws(() => assertS1ToolDigests(null, receipt.tools))
  assert.throws(() => assertS1ToolDigests(files(), null))
})

test('层标签：本批标签可用，旧 107 标签不得签收', () => {
  assert.equal(s1LayerLabel('C', 'input'), 's126-input')
  assert.equal(s1LayerLabel('C', 'runtime'), 's126-runtime')
  assert.equal(s1LayerLabel('R', 'input'), 's126-rollback-input')
  assert.equal(s1LayerLabel('R', 'runtime'), 's126-rollback-runtime')
  for (const label of ['s126-input', 's126-runtime', 's126-rollback-input', 's126-rollback-runtime']) {
    assert.equal(assertS1Label(label), label)
  }
  for (const label of ['b107-input', 'b107-runtime', 'b107-rollback-input', 'b107-rollback-runtime',
    'c84-input', 's126-missing', '', null]) {
    assert.throws(() => assertS1Label(label))
  }
  assert.throws(() => s1LayerLabel('N', 'input'))
  assert.throws(() => s1LayerLabel('C', 'other'))
})

test('对表：混入 107 的 C、账本、槽或预算一律拒绝', () => {
  assert.equal(assertS1TableMatches(expectedFrom(S1_TABLE)), S1_CONTROL_TARGET)
  const bad = patch => { const expected = expectedFrom(S1_TABLE); patch(expected); return expected }
  for (const patch of [
    e => { e.scope = B107.source },
    e => { e.rows = { sha256: B107.ledger, bytes: 1116554, count: B107.rows } },
    e => { e.layers.C = B107.C },
    e => { e.slots.C = B107.slotC },
    e => { e.budget = B107.budget },
    e => { e.legs = [] },
    e => { e.trees = { N: 2759, C: 2117, R: 2761 } },
    e => { e.priorLedger = B107.ledger },
    e => { e.layers = { N: e.layers.N, C: e.layers.C } },
    e => { e.rows = { sha256: e.rows.sha256, bytes: e.rows.bytes } },
  ]) {
    assert.throws(() => assertS1TableMatches(bad(patch)))
  }
  assert.throws(() => assertS1TableMatches(null))
})

test('首段 stream-check 按已核无换行摘要锁定：仿造的 phase/ok 一律拒', () => {
  assert.match(S1_STREAM_CHECK_SHA, /^[0-9a-f]{64}$/)
  // 本包没有真实 126 pipe 的首行字节，正例不在此声称；任何仿造行都必须被摘要拒绝。
  for (const line of [
    '{"phase":"stream-check","ok":true}',
    '{"phase":"stream-check","ok":true,"links":3}',
    '{"phase":"stream-check","ok":false}',
    '{"phase":"stream-check","ok":true,"links":3,"escaping":0}',
    '{"phase":"audit","ok":true,"links":5,"escaping":0}',
    '',
    undefined,
    null,
    7,
  ]) {
    assert.throws(() => assertS1StreamCheck(line))
  }
})

test('真实布局采集：只提取顶层层事件，基础装配标签、账户标签与 phase 事件一律不算层', () => {
  assert.deepEqual(S1_NON_LAYER_LABELS, ['e48-assembled-C', 'e48-assembled-R', 'e48-g5-C',
    'account-scope-before', 'account-scope-after'])
  const rows = readS1LayerRows(realPipe())
  assert.deepEqual(rows.map(row => row.label),
    ['s126-runtime', 's126-input', 's126-rollback-runtime', 's126-rollback-input'])
  // 实际生成顺序：C runtime → C input → R runtime → R input。
  assert.deepEqual(S1_LAYER_SEQUENCE.map(({ role, side }) => s1LayerLabel(role, side)),
    ['s126-runtime', 's126-input', 's126-rollback-runtime', 's126-rollback-input'])
  // 嵌套 label 与带 phase 的行不得凭原文命中就被判成层行。
  assert.deepEqual(readS1LayerRows([
    '{"phase":"stop-C","label":"C-before-R","ok":true}',
    '{"phase":"continuation-R","payload":{"label":"s126-input","links":0}}',
    '{"phase":"stop-final","controller":{"label":"C-final"},"ok":true}',
    '{"payload":{"label":"s126-input","links":0}}',
    JSON.stringify(baseRow('e48-assembled-C', S1_TABLE.C)),
    JSON.stringify(accountRow('account-scope-before')),
    '{"dir":"/tmp/root/work/C/frontend/dist","digest":"aa"}',
    'E48_SOURCE_SLOT {"role":"C","files":2160}',
    'C_UNIT_MEMORY_PEAK_BYTES=1048576',
    '',
    '   ',
  ]), [])
  // 改写形态（前导空白、键后空白、标签不在首键）仍须被读出，不得成为隐藏层行。
  assert.deepEqual(readS1LayerRows([
    '  {"label":"b107-input","links":0}',
    '{"label" : "s126-input","links":0}',
    '{"links":0,"label":"s126-runtime"}',
  ]).map(row => row.label), ['b107-input', 's126-input', 's126-runtime'])
  // 坏行与坏值立即拒绝：不可解析、非对象、标签或 phase 非字符串/为空。
  for (const line of [
    '{"label":"s126-input",',
    '{"label":"s126-input"}{"label":"s126-runtime"}',
    '{"label":123,"links":0}',
    '{"label":"","links":0}',
    '{"label":null,"links":0}',
    '{"phase":"","label":"s126-input"}',
    '{"phase":123,"label":"s126-input"}',
    '{"phase":null,"label":"b107-input"}',
  ]) {
    assert.throws(() => readS1LayerRows([line]), line)
  }
  assert.throws(() => readS1LayerRows('{"label":"s126-input"}'))
  assert.throws(() => readS1LayerRows(null))
})

test('本批层行正例：完整真实布局下四种标签各一次、实际生成顺序、层数据为本批实算', () => {
  const rows = readS1LayerRows(realPipe())
  const layer = assertS1LayerRows(rows)
  assert.equal(layer.length, 4)
  assert.deepEqual(layer.map(row => row.label),
    ['s126-runtime', 's126-input', 's126-rollback-runtime', 's126-rollback-input'])
  for (const { role, side } of S1_LAYER_SEQUENCE) {
    assert.deepEqual(layer.find(row => row.label === s1LayerLabel(role, side)),
      { label: s1LayerLabel(role, side), ...S1_TABLE[role], links: 0, ok: true, problems: [] })
  }
})

test('层行反例：重复、缺失、错序、混版多余行、未知、坏值与空行冒充一律拒', () => {
  const rows = layerRows()
  const at = (index, patch) => rows.map((row, i) => i === index ? patch({ ...row }) : row)
  const bare = () => ({ ...S1_TABLE.C, links: 0, ok: true, problems: [] })
  for (const bad of [
    // 复现的旧缺口：四次相同 s126-input 不得再被接受。
    Array.from({ length: 4 }, () => layerRow('C', 'input')),
    [layerRow('C', 'runtime'), layerRow('C', 'runtime'), layerRow('R', 'runtime'), layerRow('R', 'input')],
    [layerRow('C', 'runtime'), layerRow('C', 'input'), layerRow('R', 'runtime')],
    [...rows, layerRow('C', 'input')],
    [...rows, layerRow('C', 'runtime')],
    // 正确四行之外追加的混版多余记录。
    [...rows, { ...layerRow('C', 'input'), label: 'b107-input' }],
    [...rows, { ...layerRow('R', 'input'), label: 'c84-rollback-input' }],
    [...rows, { ...layerRow('C', 'runtime'), label: 's126-missing' }],
    // 错序：C input 先于 C runtime、R 先于 C。
    [layerRow('C', 'input'), layerRow('C', 'runtime'), layerRow('R', 'runtime'), layerRow('R', 'input')],
    [layerRow('R', 'runtime'), layerRow('R', 'input'), layerRow('C', 'runtime'), layerRow('C', 'input')],
    // 混入 B107 与其它版本的层行。
    rows.map(row => ({ ...row, label: row.label.replace('s126', 'b107') })),
    at(1, row => ({ ...row, label: 'b107-input' })),
    at(2, row => ({ ...row, label: 'c84-runtime' })),
    at(3, row => ({ ...row, label: 's126-rollback-runtime ' })),
    // 未知标签。
    at(0, row => ({ ...row, label: 's126-missing' })),
    at(0, row => ({ ...row, label: 'web-C' })),
    at(0, row => ({ ...row, label: 'e48-assembled-C' })),
    // 坏值：层数据、links、ok、problems、键集与错层数据。
    at(0, row => ({ ...row, links: 1 })),
    at(0, row => ({ ...row, ok: false })),
    at(0, row => ({ ...row, problems: ['escaping'] })),
    at(0, row => ({ ...row, problems: null })),
    at(0, row => ({ ...row, digest: B107.C.digest })),
    at(0, row => ({ ...row, files: B107.C.files })),
    at(0, row => ({ ...row, bytes: B107.C.bytes })),
    at(0, row => ({ ...row, extra: 1 })),
    at(0, row => { delete row.problems; return row }),
    at(2, row => ({ ...row, ...S1_TABLE.C })),
    at(3, row => ({ ...row, digest: S1_TABLE.C.digest })),
    // 直接传入的层行不得带 phase（带 phase 的是正常阶段事件，不是层行）。
    at(0, row => ({ ...row, phase: 'stop-C' })),
    // 空行冒充：只有标签没有层数据、空对象、非对象行、空标签。
    at(0, () => ({ label: 's126-runtime' })),
    at(0, () => ({})),
    at(0, () => null),
    at(0, () => 's126-runtime'),
    at(0, () => ({ ...bare(), label: '' })),
    // 只有非层事件、没有任何层行。
    [accountRow('account-scope-before'), accountRow('account-scope-after')],
    [],
  ]) {
    assert.throws(() => assertS1LayerRows(bad), JSON.stringify(bad.map(row => row && row.label)))
  }
  assert.throws(() => assertS1LayerRows(null))
  assert.throws(() => assertS1LayerRows('rows'))
})

test('每批证据锁定：真实层行签收，本地标签与混版记录一律拒', () => {
  const receipt = receipt126()
  const observed = {
    bundle: receipt.bundle,
    assembled: { ...S1_RECEIPT_RESULT },
    slots: ['N', 'C', 'R'].map(role => ({ role, free: 800 * 1024 ** 2, ...S1_TABLE.slots[role] })),
    layers: readS1LayerRows(realPipe()),
  }
  assert.equal(assertS1AssemblyEvidence(receipt, observed), observed)
  const oldBundle = 'e4fbb11d40eb4e5b06eae1c5b482ae425275a3af8edaa3cead7f5fb4b7836bfa'
  const oldSlotC = { role: 'C', free: 800 * 1024 ** 2, ...B107.slotC }
  for (const patch of [
    { bundle: oldBundle },
    { assembled: { ...S1_RECEIPT_RESULT, ledger: B107.ledger } },
    { assembled: { ...S1_RECEIPT_RESULT, rows: B107.rows } },
    { assembled: { ...S1_RECEIPT_RESULT, source: B107.source } },
    { assembled: { ...S1_RECEIPT_RESULT, rollback: 1 } },
    { slots: [observed.slots[0], oldSlotC, observed.slots[2]] },
    { slots: [] },
    { slots: observed.slots.slice(0, 2) },
    { slots: [...observed.slots, observed.slots[0]] },
    { slots: observed.slots.map(slot => ({ ...slot, free: 1024 })) },
    { slots: observed.slots.map(slot => ({ ...slot, extra: 1 })) },
    // 层证据只认真实行：本地生成的四个期望标签（含旧缺口里的四次相同标签）一律拒。
    { labels: ['s126-input', 's126-runtime', 's126-rollback-input', 's126-rollback-runtime'] },
    { labels: ['s126-input', 's126-input', 's126-input', 's126-input'] },
    { labels: [] },
    { labels: null },
    // 真实行里的混版、重复、缺失与坏值同样被拒（含前导空白与键后空白的改写行）。
    { layers: readS1LayerRows(realPipe(Array.from({ length: 4 }, () => layerRow('C', 'input')))) },
    { layers: readS1LayerRows(realPipe(layerRows().map(row => ({ ...row, label: row.label.replace('s126', 'b107') })))) },
    { layers: readS1LayerRows(realPipe(layerRows().slice(0, 3))) },
    { layers: readS1LayerRows(realPipe(layerRows().map((row, i) => i === 0 ? { ...row, digest: B107.C.digest } : row))) },
    { layers: readS1LayerRows(realPipe().concat(['  ' + JSON.stringify({ ...layerRow('C', 'input'), label: 'b107-input' })])) },
    { layers: readS1LayerRows(realPipe().concat([JSON.stringify(layerRow('C', 'input')).replace('{"label":', '{"label" :')])) },
    { layers: [] },
    { layers: null },
  ]) {
    assert.throws(() => assertS1AssemblyEvidence(receipt, { ...observed, ...patch }))
  }
  const noLayers = { ...observed }
  delete noLayers.layers
  assert.throws(() => assertS1AssemblyEvidence(receipt, noLayers))
  for (const patch of [
    r => { r.batch = 107 },
    r => { r.batch = 127 },
    r => { delete r.batch },
    r => { r.result = { ...r.result, ledger: B107.ledger } },
    r => { delete r.tools['bplus-check.sh'] },
    r => { r.driver = 'f'.repeat(64) },
  ]) {
    const next = receipt126()
    patch(next)
    assert.throws(() => assertS1AssemblyEvidence(next, observed))
  }
  assert.throws(() => assertS1AssemblyEvidence(receipt, null))
  assert.throws(() => assertS1AssemblyEvidence(null, observed))
})
