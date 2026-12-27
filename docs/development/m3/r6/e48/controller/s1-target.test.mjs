// 纯测试（非实跑）：只核已核 126 的目标参数表与闸门。
// 不模拟任何真实装配、交接或解码成功；实物 --check 与控制器接管验收由总控负责。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  S1_ASSEMBLY_BATCH, S1_CONTROL_TARGET, S1_HANDOFF_MIN_BATCH, S1_RECEIPT_RESULT,
  S1_STREAM_CHECK_SHA, S1_TABLE, S1_TOOL_NAMES,
  assertS1AssemblyEvidence, assertS1HandoffBatch, assertS1Label, assertS1Receipt, assertS1StreamCheck,
  assertS1TableMatches, assertS1ToolDigests, isS1ControlTarget, s1ControlTarget, s1LayerLabel,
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

test('每批证据锁定：混串批次、缺批与错批回执一律拒', () => {
  const receipt = receipt126()
  const observed = {
    bundle: receipt.bundle,
    assembled: { ...S1_RECEIPT_RESULT },
    slots: ['N', 'C', 'R'].map(role => ({ role, free: 800 * 1024 ** 2, ...S1_TABLE.slots[role] })),
    labels: ['C', 'R'].flatMap(role => ['input', 'runtime'].map(side => s1LayerLabel(role, side))),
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
    { labels: ['b107-input', 'b107-runtime', 'b107-rollback-input', 'b107-rollback-runtime'] },
    { labels: ['s126-input', 's126-runtime'] },
    { labels: [] },
    { labels: null },
  ]) {
    assert.throws(() => assertS1AssemblyEvidence(receipt, { ...observed, ...patch }))
  }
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
