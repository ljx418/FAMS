// 纯测试（非实跑）：只核已核 127（HIST）的目标参数表与闸门，并对真实层行做解析与正反核。
// 自足：只依赖 node 内置与 ./history-target.mjs；不读工作区其它目录、不联网、无副作用。
// 不模拟任何真实装配、交接或解码成功；实物 --check 与控制器接管验收由总控负责。
// 正例只在两处声称：history-target.json 与本表原字节绑定、127 回执文件与钉固摘要一致。
// 真实 pipe 的 stream-check 首行、真实实算计划与真实层行都不在本包内，这里一律不声称正例。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  captureHandoffProfile, captureReceipt, captureControlTarget, assertCaptureAssemblyEvidence,
  HISTORY_ASSEMBLY_BATCH, HISTORY_ASSEMBLY_RECEIPT, HISTORY_ASSEMBLY_RECEIPT_SHA,
  HISTORY_CONTROL_TARGET, HISTORY_HANDOFF_MIN_BATCH, HISTORY_HANDOFF_OPTION, HISTORY_LAYER_SEQUENCE,
  HISTORY_NON_LAYER_LABELS, HISTORY_RECEIPTS_OPTION, HISTORY_RECEIPT_RESULT, HISTORY_STREAM_CHECK_SHA,
  HISTORY_TABLE, HISTORY_TABLE_FILE, HISTORY_TABLE_SHA, HISTORY_TOOL_NAMES,
  assertHistoryAssemblyEvidence, assertHistoryHandoffBatch, assertHistoryLabel, assertHistoryLayerRows,
  assertHistoryReceipt, assertHistoryStreamCheck, assertHistoryTableFile, assertHistoryTableMatches,
  assertHistoryToolDigests, historyControlTarget, historyLayerLabel, isHistoryControlTarget,
  readHistoryLayerRows,
} from './history-target.mjs'

// 旧 107 的对照常量（取自本目录已核的 s1-target.test.mjs），只用于证明本表与旧 107 不同。
const B107 = Object.freeze({
  source: 'ed196c93043c011d553efd311ee685267f5dc7ce9f81a032cd9888484b2584b9',
  ledger: 'be2eb13cec18b0a630376b90bc13d6256ef5dd9ffb3d8d5f582c7ddfcba82858',
  rows: 3135,
  C: Object.freeze({ files: 2054, bytes: 25107740, digest: 'cccd35e74656090f589db49543dca15792c479d18c8994cfd5b123dbd0eb1a30' }),
  slotC: Object.freeze({ files: 2156, hash: 'e58ae99f4f6d0426037e636a3aeae002aa8568d53c30d26856de4503220ab25c', kib4: 38604 }),
  budget: Object.freeze({ kib: 62264, consolidated: 575, retained: 43, moves: Object.freeze([575, 652, 618]) }),
})

// 合成回执夹具：字段形状与已核 127 回执一致，摘要用可辨识占位值，不冒充任何真实产物。
const receipt127 = () => ({
  scope: 'OFFLINE_ASSEMBLY_ONLY',
  batch: HISTORY_ASSEMBLY_BATCH,
  driver: 'a'.repeat(64),
  bundle: '11fdaa1f561ae65573c62259f8bbe277ee0517cbbc81160ffd33cea7142c2384',
  tools: {
    'bplus-verify.mjs': 'b'.repeat(64),
    'phase-read-manifest.json': 'c'.repeat(64),
    'bplus-assemble.mjs': 'd'.repeat(64),
    'd47f-linkaudit.mjs': 'e'.repeat(64),
    'bplus-check.sh': 'a'.repeat(64),
  },
  capacity: { limitKiB: 149576, usedKiB: 145152 },
  result: { ...HISTORY_RECEIPT_RESULT },
  serviceStarted: false,
  switchTested: false,
})

// 对表用的实算 manifest：即已核表去掉 ledgerBefore / retainHash / web。
const specFrom = () => {
  const { ledgerBefore, retainHash, web, ...spec } = HISTORY_TABLE
  return JSON.parse(JSON.stringify(spec))
}
const priorStub = Buffer.from('this is not the real prior bytes')

// 真实层行：与 e48-layer-cli.mjs 的输出口径一致，label 在首键，随后是层数据与 links/ok/problems。
const layerRow = (role, side, patch = {}) => ({
  label: historyLayerLabel(role, side), ...HISTORY_TABLE[role], links: 0, ok: true, problems: [], ...patch,
})
const layerRows = () => HISTORY_LAYER_SEQUENCE.map(({ role, side }) => layerRow(role, side))
const baseRow = (label, layer) => ({ label, ...layer, links: 0, ok: true, problems: [] })
const accountRow = label => baseRow(label, { files: 2704, bytes: 27999649, digest: 'f'.repeat(64) })

// 完整真实布局的合成 pipe（四行之前三个基础装配标签，四行之后两个账户标签与四个带 phase 的非层事件）。
const realPipe = (rows = layerRows()) => [
  '{"phase":"e48-cgroup-probe","available":true,"memoryPeakBytes":1048576}',
  '{"phase":"stream-check","ok":true,"links":3}',
  '{"phase":"audit","ok":true,"links":5,"escaping":0}',
  '{"phase":"audit","ok":true,"links":5,"escaping":0}',
  'BPLUS_BUNDLE ' + 'b'.repeat(64),
  ...['N', 'C', 'R'].map(role => 'E48_SOURCE_SLOT ' + JSON.stringify({ role, free: 800 * 1024 ** 2, ...HISTORY_TABLE.slots[role] })),
  'E48_BPLUS_ASSEMBLED ' + JSON.stringify(HISTORY_RECEIPT_RESULT),
  JSON.stringify(baseRow('e48-assembled-C', HISTORY_TABLE.C)),
  JSON.stringify(baseRow('e48-assembled-R', HISTORY_TABLE.R)),
  JSON.stringify(baseRow('e48-g5-C', HISTORY_TABLE.C)),
  ...rows.map(row => JSON.stringify(row)),
  JSON.stringify(accountRow('account-scope-before')),
  JSON.stringify(accountRow('account-scope-after')),
  '{"phase":"stop-C","label":"C-before-R","ok":true}',
  '{"phase":"continuation-R","payload":{"label":"hist-input","links":0}}',
  '{"phase":"stop-R-start-C","label":"R-before-C","ok":true}',
  '{"phase":"stop-final","controller":{"label":"C-final"},"ok":true}',
  '{"dir":"/tmp/root/work/C/frontend/dist","digest":"' + 'a'.repeat(64) + '"}',
  'C_UNIT_MEMORY_PEAK_BYTES=1048576',
  '',
]

const receiptPath = fileURLToPath(new URL(HISTORY_ASSEMBLY_RECEIPT, import.meta.url))
test('CAP144 binds the revised C to its own receipt, labels, slots and tools', async () => {
  const { isCandidate, controlManifest } = await import('./verify.mjs')
  for (const bad of ['CAP143', 'cap144', 'CAP144 ', 'latest', '__proto__', 144, null, ['CAP144']]) {
    assert.equal(isCandidate(bad), false)
    assert.throws(() => captureReceipt(bad), /unknown capture target/)
  }
  const evidence = target => {
    const { result: assembled, slots, bundle, plan } = captureReceipt(target)
    assert.equal(isCandidate(target), true)
    assert.deepEqual(controlManifest(target), captureControlTarget(target))
    const layers = HISTORY_LAYER_SEQUENCE.map(({ role, side }) => ({
      label: target.toLowerCase() + (role === 'R' ? '-rollback-' : '-') + side,
      ...plan[role], links: 0, ok: true, problems: [],
    }))
    return { assembled, slots, bundle, layers }
  }
  const row = captureReceipt('CAP144')
  assert.equal(row.batch, 144)
  assert.deepEqual(row.plan.N, captureReceipt().plan.N)
  assert.deepEqual(row.plan.R, captureReceipt().plan.R)
  assert.notDeepEqual(row.plan.C, captureReceipt().plan.C)
  assert.throws(() => assertHistoryToolDigests(row.tools, captureReceipt().tools))
  const channel = captureReceipt('CAP151')
  assert.equal(channel.batch, 151)
  for (const role of ['N', 'C', 'R']) assert.deepEqual(channel.plan[role], row.plan[role])
  assert.deepEqual(channel.plan.channel.base, {source: row.plan.source, rows: row.plan.contract.rows})
  assert.notDeepEqual(channel.plan.slots.C, row.plan.slots.C)
  assert.notDeepEqual(channel.plan.contract.rows, row.plan.contract.rows)
  const oldWeb = captureControlTarget('CAP144'), newWeb = captureControlTarget('CAP151')
  assert.notEqual(oldWeb.web.indexC, newWeb.web.indexC)
  assert.notEqual(oldWeb.retainHash, newWeb.retainHash)
  assert.equal(newWeb.web.C - oldWeb.web.C, 2394)
  assert.equal(newWeb.web.R - oldWeb.web.R, 2394)
  assert.throws(() => assertHistoryToolDigests(channel.tools, row.tools))
  const sleeves = captureReceipt('CAP175')
  assert.equal(sleeves.batch, 175)
  assert.deepEqual(sleeves.plan.sleeves.base, { source: channel.plan.source, rows: channel.plan.contract.rows })
  assert.deepEqual(captureControlTarget('CAP175').web, newWeb.web)
  assert.deepEqual(sleeves.plan.slots.R, channel.plan.slots.R)
  assert.notDeepEqual(sleeves.plan.C, channel.plan.C)
  assert.throws(() => assertHistoryToolDigests(sleeves.tools, channel.tools))
  const linked = captureReceipt('CAP185')
  assert.equal(linked.batch, 185)
  assert.deepEqual(linked.plan.reanchor.base, { source:sleeves.plan.source, rows:sleeves.plan.contract.rows })
  assert.deepEqual(linked.plan.sleeves, sleeves.plan.sleeves)
  assert.deepEqual(captureControlTarget('CAP185').web, newWeb.web)
  for (const role of ['N', 'R']) assert.deepEqual(linked.plan[role], sleeves.plan[role])
  assert.notDeepEqual(linked.plan.C, sleeves.plan.C)
  assert.throws(() => assertHistoryToolDigests(linked.tools, sleeves.tools))
  const transition = captureReceipt('CAP242')
  assert.equal(transition.batch, 242)
  assert.equal(captureHandoffProfile('CAP242').batch, 243)
  assert.equal(captureHandoffProfile('CAP185').batch, 185)
  assert.throws(() => captureHandoffProfile('CAP243'))
  assert.deepEqual(transition.plan.R, linked.plan.R)
  assert.notDeepEqual(transition.plan.slots.R, linked.plan.slots.R)
  assert.notDeepEqual(captureControlTarget('CAP242').web.indexC, newWeb.web.indexC)
  assert.throws(() => assertHistoryToolDigests(transition.tools, linked.tools))
  for (const [target, foreign] of [['CAP242', 'CAP185'], ['CAP185', 'CAP242'], ['CAP185', 'CAP175'], ['CAP175', 'CAP185'], ['CAP144', 'CAP151'], ['CAP151', 'CAP144'], ['CAP175', 'CAP151'], ['CAP151', 'CAP175']]) {
    const current = evidence(target), other = evidence(foreign)
    assert.equal(assertCaptureAssemblyEvidence(current, target), current)
    for (const key of Object.keys(current)) {
      assert.throws(() => assertCaptureAssemblyEvidence({ ...current, [key]: other[key] }, target))
    }
  }
  for (const target of ['CAP137', 'CAP144']) {
    const good = evidence(target)
    const other = evidence(target === 'CAP137' ? 'CAP144' : 'CAP137')
    assert.equal(assertCaptureAssemblyEvidence(good, target), good)
    for (const key of Object.keys(good)) {
      assert.throws(() => assertCaptureAssemblyEvidence({ ...good, [key]: other[key] }, target))
    }
    for (const key of ['label', 'digest']) {
      const layers = structuredClone(good.layers)
      layers[0][key] = other.layers[0][key]
      assert.throws(() => assertCaptureAssemblyEvidence({ ...good, layers }, target))
    }
  }
  assert.throws(() => assertCaptureAssemblyEvidence(evidence('CAP144')))
})

test('CAP137 rejects legacy, incomplete and mixed evidence; fixtures do not assert a handoff', () => {
  const snapshot = captureReceipt()
  const spec = captureControlTarget()
  const old = JSON.parse(readFileSync(receiptPath))
  assert.deepEqual(spec.N, HISTORY_TABLE.N)
  assert.deepEqual(spec.web, HISTORY_TABLE.web)
  for (const key of ['C', 'R', 'contract', 'slots', 'budget']) assert.notDeepEqual(spec[key], HISTORY_TABLE[key])
  assert.throws(() => assertHistoryReceipt(snapshot), /receipt batch/)
  assert.throws(() => assertHistoryToolDigests(old.tools, snapshot.tools))
  const sample = {
    assembled: snapshot.result, slots: snapshot.slots, bundle: snapshot.bundle,
    layers: ['runtime', 'input', 'rollback-runtime', 'rollback-input'].map(side => ({
      label: 'cap137-' + side, ...spec[side.startsWith('rollback') ? 'R' : 'C'], links: 0, ok: true, problems: [],
    })),
  }
  assert.equal(assertCaptureAssemblyEvidence(sample), sample)
  for (const change of [
    { assembled: old.result }, { bundle: old.bundle }, { slots: old.slots },
    { slots: sample.slots.slice(0, 2) }, { labels: sample.layers }, { layers: [] },
    { layers: sample.layers.toReversed() }, { layers: sample.layers.concat(sample.layers[0]) },
    { layers: sample.layers.map(x => ({ ...x, label: x.label.replace('cap137', 'hist') })) },
    { layers: sample.layers.map(x => ({ ...x, digest: HISTORY_TABLE.C.digest })) },
  ]) assert.throws(() => assertCaptureAssemblyEvidence({ ...sample, ...change }))
  assert.throws(() => assertHistoryAssemblyEvidence(old, sample))
})
const SKIP_RECEIPT = existsSync(receiptPath) ? false : 'release/bplus/assembly-127.json 不在本目录，正式布局实跑留总控'

test('已核目标表自洽：键序、摘要形状、不可变与独立身份', () => {
  assert.deepEqual(Object.keys(HISTORY_TABLE), ['status', 'displayHash', 'prior', 'source', 'rollback',
    'N', 'C', 'R', 'contract', 'slots', 'budget', 'ledgerBefore', 'retainHash', 'web'])
  assert.deepEqual(Object.keys(HISTORY_TABLE.slots), ['N', 'C', 'R', 'add', 'save'])
  assert.deepEqual(Object.keys(HISTORY_TABLE.budget), ['kib', 'consolidated', 'retained', 'moves'])
  assert.equal(HISTORY_TABLE.status, 'ISOLATED_PLAN_ONLY')
  assert.equal(HISTORY_TABLE.contract.count, 3139)
  assert.equal(HISTORY_TABLE.rollback.length, 2)
  for (const digest of [HISTORY_TABLE.source, HISTORY_TABLE.ledgerBefore, HISTORY_TABLE.retainHash,
    HISTORY_TABLE.displayHash, HISTORY_TABLE.contract.rows.sha256,
    HISTORY_TABLE.N.digest, HISTORY_TABLE.C.digest, HISTORY_TABLE.R.digest]) {
    assert.match(digest, /^[0-9a-f]{64}$/)
  }
  assert.deepEqual(historyControlTarget(), HISTORY_TABLE)
  const copy = historyControlTarget()
  copy.slots.C.files = 1
  assert.equal(HISTORY_TABLE.slots.C.files, 2160, 'the pinned table must stay immutable')
  // 新目标标识独立：不得是 B107，也不得与 S126 同名。
  assert.equal(HISTORY_CONTROL_TARGET, 'HIST')
  assert.equal(isHistoryControlTarget(HISTORY_CONTROL_TARGET), true)
  assert.equal(isHistoryControlTarget('B107'), false)
  assert.equal(isHistoryControlTarget('S126'), false)
  assert.notEqual(HISTORY_TABLE.source, B107.source)
  assert.notEqual(HISTORY_TABLE.contract.rows.sha256, B107.ledger)
  assert.notEqual(HISTORY_TABLE.contract.count, B107.rows)
  assert.notDeepEqual(HISTORY_TABLE.C, B107.C)
  assert.notDeepEqual(HISTORY_TABLE.slots.C, B107.slotC)
  assert.notDeepEqual(HISTORY_TABLE.budget, B107.budget)
})

test('表与 history-target.json 原字节绑定：摘要与内容逐项一致', () => {
  assert.equal(HISTORY_TABLE_FILE, './history-target.json')
  assert.match(HISTORY_TABLE_SHA, /^[0-9a-f]{64}$/)
  assert.equal(assertHistoryTableFile(), HISTORY_TABLE_SHA)
})

test('已核 127 回执文件与钉固摘要一致，且逐项通过回执闸门', { skip: SKIP_RECEIPT }, () => {
  const bytes = readFileSync(receiptPath)
  assert.equal(bytes.length, 1999)
  assert.equal(assertHistoryReceipt(JSON.parse(bytes.toString('utf8'))).batch, HISTORY_ASSEMBLY_BATCH)
  assert.match(HISTORY_ASSEMBLY_RECEIPT_SHA, /^[0-9a-f]{64}$/)
})

test('交接批号闸门：只放行三位、无前导零且 >= 128 的新批', () => {
  for (const id of ['128', '129', '500', '999']) assert.equal(assertHistoryHandoffBatch(id), id)
  for (const id of ['127', '126', '107', '100', '99', '0128', '1280', 'abc', '', 128, null, undefined]) {
    assert.throws(() => assertHistoryHandoffBatch(id))
  }
  assert.equal(HISTORY_ASSEMBLY_BATCH, 127)
  assert.equal(HISTORY_HANDOFF_MIN_BATCH, 128)
  assert.equal(HISTORY_HANDOFF_OPTION, '--sealed-history-handoff')
  assert.equal(HISTORY_RECEIPTS_OPTION, '--sealed-history-receipts')
  assert.notEqual(HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION)
  assert.notEqual(HISTORY_HANDOFF_OPTION, '--sealed-history-assembly')
  assert.notEqual(HISTORY_RECEIPTS_OPTION, '--sealed-history-assembly')
})

test('已核回执身份：批号、五件、实算结果与离线声明逐项绑定', () => {
  assert.equal(assertHistoryReceipt(receipt127()).batch, HISTORY_ASSEMBLY_BATCH)
  const bad = patch => { const receipt = receipt127(); patch(receipt); return receipt }
  for (const patch of [
    r => { r.batch = 107 },
    r => { r.batch = 126 },
    r => { r.batch = 128 },
    r => { r.batch = '127' },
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
    r => { r.capacity = { limitKiB: 100, usedKiB: 100 } },
    r => { r.capacity = null },
    r => { r.tools = null },
    r => { r.result = null },
  ]) {
    assert.throws(() => assertHistoryReceipt(bad(patch)))
  }
  assert.throws(() => assertHistoryReceipt(null))
  assert.throws(() => assertHistoryReceipt([]))
})

test('拼接前五件逐件一致：少件、错件、多件与旧工具集一律拒绝', () => {
  const receipt = receipt127()
  const files = () => ({ ...receipt.tools })
  assert.deepEqual(assertHistoryToolDigests(files(), receipt.tools), [...HISTORY_TOOL_NAMES].sort())
  assert.deepEqual(HISTORY_TOOL_NAMES, ['bplus-assemble.mjs', 'bplus-check.sh', 'bplus-verify.mjs',
    'd47f-linkaudit.mjs', 'phase-read-manifest.json'])
  assert.throws(() => assertHistoryToolDigests({ ...files(), 'bplus-assemble.mjs': 'f'.repeat(64) }, receipt.tools))
  assert.throws(() => assertHistoryToolDigests({ ...files(), 'bplus-check.sh': undefined }, receipt.tools))
  assert.throws(() => assertHistoryToolDigests({ ...files(), 'bplus-clients.mjs': 'f'.repeat(64) }, receipt.tools))
  const missing = files()
  delete missing['phase-read-manifest.json']
  assert.throws(() => assertHistoryToolDigests(missing, receipt.tools))
  // 旧批的同名工具集（摘要不同）不得被当作本批五件。
  const old = Object.fromEntries(HISTORY_TOOL_NAMES.map((name, i) => [name, String(i).repeat(64)]))
  assert.throws(() => assertHistoryToolDigests(files(), old))
  assert.throws(() => assertHistoryToolDigests(null, receipt.tools))
  assert.throws(() => assertHistoryToolDigests(files(), null))
})

test('层标签：本批四种标签可用，旧 b107-* 与 s126-* 一律不得签收', () => {
  assert.equal(historyLayerLabel('C', 'input'), 'hist-input')
  assert.equal(historyLayerLabel('C', 'runtime'), 'hist-runtime')
  assert.equal(historyLayerLabel('R', 'input'), 'hist-rollback-input')
  assert.equal(historyLayerLabel('R', 'runtime'), 'hist-rollback-runtime')
  for (const label of ['hist-input', 'hist-runtime', 'hist-rollback-input', 'hist-rollback-runtime']) {
    assert.equal(assertHistoryLabel(label), label)
  }
  for (const label of ['b107-input', 'b107-runtime', 'b107-rollback-input', 'b107-rollback-runtime',
    's126-input', 's126-runtime', 's126-rollback-input', 's126-rollback-runtime',
    'c84-input', 'hist-missing', 'hist-rollback-missing', '', null]) {
    assert.throws(() => assertHistoryLabel(label))
  }
  assert.throws(() => historyLayerLabel('N', 'input'))
  assert.throws(() => historyLayerLabel('C', 'other'))
})

test('对表：manifest 必须逐字段等于已核表，priorBytes 必须正是既有原字节', () => {
  // manifest 闸门放行后只剩 prior 账本一关：本包没有真实 priorBytes，正例不在此声称。
  assert.throws(() => assertHistoryTableMatches({ manifest: specFrom(), priorBytes: priorStub }),
    /history prior ledger/)
  const bad = patch => { const manifest = specFrom(); patch(manifest); return { manifest, priorBytes: priorStub } }
  for (const patch of [
    m => { m.source = B107.source },
    m => { m.contract = { ...m.contract, rows: { ...m.contract.rows, sha256: B107.ledger } } },
    m => { m.contract = { ...m.contract, count: B107.rows } },
    m => { m.C = B107.C },
    m => { m.R = B107.C },
    m => { m.slots = { ...m.slots, C: B107.slotC } },
    m => { m.budget = B107.budget },
    m => { m.contract = { ...m.contract, legs: [] } },
    m => { m.contract = { ...m.contract, trees: { N: 2759, C: 2117, R: 2761 } } },
    m => { delete m.C },
    m => { m.extra = 1 },
    // 派生键不得混进 manifest：ledgerBefore / retainHash / web 属表本身，不属实算 manifest。
    m => { m.ledgerBefore = HISTORY_TABLE.ledgerBefore },
    m => { m.retainHash = HISTORY_TABLE.retainHash },
    m => { m.web = HISTORY_TABLE.web },
  ]) {
    assert.throws(() => assertHistoryTableMatches(bad(patch)),
      /history plan manifest must equal the pinned table/)
  }
  assert.throws(() => assertHistoryTableMatches(null))
  assert.throws(() => assertHistoryTableMatches([]))
  assert.throws(() => assertHistoryTableMatches({ priorBytes: priorStub }))
  assert.throws(() => assertHistoryTableMatches({ manifest: specFrom() }))
  assert.throws(() => assertHistoryTableMatches({ manifest: null, priorBytes: priorStub }))
})

test('首段 stream-check 按已核无换行摘要锁定：任何仿造行一律拒', () => {
  assert.match(HISTORY_STREAM_CHECK_SHA, /^[0-9a-f]{64}$/)
  // 本包没有真实 127 pipe 的首行字节，正例不在此声称；任何仿造行都必须被摘要拒绝。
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
    assert.throws(() => assertHistoryStreamCheck(line))
  }
})

test('真实布局采集：只提取顶层层事件，基础装配标签、账户标签与 phase 事件一律不算层', () => {
  assert.deepEqual(HISTORY_NON_LAYER_LABELS, ['e48-assembled-C', 'e48-assembled-R', 'e48-g5-C',
    'account-scope-before', 'account-scope-after'])
  const rows = readHistoryLayerRows(realPipe())
  assert.deepEqual(rows.map(row => row.label),
    ['hist-runtime', 'hist-input', 'hist-rollback-runtime', 'hist-rollback-input'])
  // 实际生成顺序：C runtime → C input → R runtime → R input。
  assert.deepEqual(HISTORY_LAYER_SEQUENCE.map(({ role, side }) => historyLayerLabel(role, side)),
    ['hist-runtime', 'hist-input', 'hist-rollback-runtime', 'hist-rollback-input'])
  // 嵌套 label 与带 phase 的行不得凭原文命中就被判成层行。
  assert.deepEqual(readHistoryLayerRows([
    '{"phase":"stop-C","label":"C-before-R","ok":true}',
    '{"phase":"continuation-R","payload":{"label":"hist-input","links":0}}',
    '{"phase":"stop-final","controller":{"label":"C-final"},"ok":true}',
    '{"payload":{"label":"hist-input","links":0}}',
    JSON.stringify(baseRow('e48-assembled-C', HISTORY_TABLE.C)),
    JSON.stringify(accountRow('account-scope-before')),
    '{"dir":"/tmp/root/work/C/frontend/dist","digest":"aa"}',
    'E48_SOURCE_SLOT {"role":"C","files":2160}',
    'C_UNIT_MEMORY_PEAK_BYTES=1048576',
    '',
    '   ',
  ]), [])
  // 改写形态（前导空白、键后空白、标签不在首键）仍须被读出，不得成为隐藏层行。
  assert.deepEqual(readHistoryLayerRows([
    '  {"label":"b107-input","links":0}',
    '{"label" : "hist-input","links":0}',
    '{"links":0,"label":"hist-runtime"}',
  ]).map(row => row.label), ['b107-input', 'hist-input', 'hist-runtime'])
  // 坏行与坏值立即拒绝：不可解析、非对象、标签或 phase 非字符串/为空。
  for (const line of [
    '{"label":"hist-input",',
    '{"label":"hist-input"}{"label":"hist-runtime"}',
    '{"label":123,"links":0}',
    '{"label":"","links":0}',
    '{"label":null,"links":0}',
    '{"phase":"","label":"hist-input"}',
    '{"phase":123,"label":"hist-input"}',
    '{"phase":null,"label":"b107-input"}',
  ]) {
    assert.throws(() => readHistoryLayerRows([line]), line)
  }
  assert.throws(() => readHistoryLayerRows('{"label":"hist-input"}'))
  assert.throws(() => readHistoryLayerRows(null))
})

test('本批层行正例：完整真实布局下四种标签各一次、实际生成顺序、层数据为本批实算', () => {
  const rows = readHistoryLayerRows(realPipe())
  const layer = assertHistoryLayerRows(rows)
  assert.equal(layer.length, 4)
  assert.deepEqual(layer.map(row => row.label),
    ['hist-runtime', 'hist-input', 'hist-rollback-runtime', 'hist-rollback-input'])
  for (const { role, side } of HISTORY_LAYER_SEQUENCE) {
    assert.deepEqual(layer.find(row => row.label === historyLayerLabel(role, side)),
      { label: historyLayerLabel(role, side), ...HISTORY_TABLE[role], links: 0, ok: true, problems: [] })
  }
})

test('层行反例：重复、缺失、错序、混版多余行、未知、坏值与空行冒充一律拒', () => {
  const rows = layerRows()
  const at = (index, patch) => rows.map((row, i) => i === index ? patch({ ...row }) : row)
  const bare = () => ({ ...HISTORY_TABLE.C, links: 0, ok: true, problems: [] })
  for (const bad of [
    // 四次相同 hist-input 不得被接受。
    Array.from({ length: 4 }, () => layerRow('C', 'input')),
    [layerRow('C', 'runtime'), layerRow('C', 'runtime'), layerRow('R', 'runtime'), layerRow('R', 'input')],
    [layerRow('C', 'runtime'), layerRow('C', 'input'), layerRow('R', 'runtime')],
    [...rows, layerRow('C', 'input')],
    [...rows, layerRow('C', 'runtime')],
    // 正确四行之外追加的混版多余记录。
    [...rows, { ...layerRow('C', 'input'), label: 'b107-input' }],
    [...rows, { ...layerRow('R', 'input'), label: 's126-rollback-input' }],
    [...rows, { ...layerRow('C', 'runtime'), label: 'hist-missing' }],
    // 错序：C input 先于 C runtime、R 先于 C。
    [layerRow('C', 'input'), layerRow('C', 'runtime'), layerRow('R', 'runtime'), layerRow('R', 'input')],
    [layerRow('R', 'runtime'), layerRow('R', 'input'), layerRow('C', 'runtime'), layerRow('C', 'input')],
    // 混入 B107、S126 与其它版本的层行。
    rows.map(row => ({ ...row, label: row.label.replace('hist', 'b107') })),
    rows.map(row => ({ ...row, label: row.label.replace('hist', 's126') })),
    at(1, row => ({ ...row, label: 'b107-input' })),
    at(2, row => ({ ...row, label: 'c84-runtime' })),
    at(3, row => ({ ...row, label: 'hist-rollback-runtime ' })),
    // 未知标签。
    at(0, row => ({ ...row, label: 'hist-missing' })),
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
    at(2, row => ({ ...row, ...HISTORY_TABLE.C })),
    at(3, row => ({ ...row, digest: HISTORY_TABLE.C.digest })),
    // 直接传入的层行不得带 phase（带 phase 的是正常阶段事件，不是层行）。
    at(0, row => ({ ...row, phase: 'stop-C' })),
    // 空行冒充：只有标签没有层数据、空对象、非对象行、空标签。
    at(0, () => ({ label: 'hist-runtime' })),
    at(0, () => ({})),
    at(0, () => null),
    at(0, () => 'hist-runtime'),
    at(0, () => ({ ...bare(), label: '' })),
    // 只有非层事件、没有任何层行。
    [accountRow('account-scope-before'), accountRow('account-scope-after')],
    [],
  ]) {
    assert.throws(() => assertHistoryLayerRows(bad), JSON.stringify(bad.map(row => row && row.label)))
  }
  assert.throws(() => assertHistoryLayerRows(null))
  assert.throws(() => assertHistoryLayerRows('rows'))
})

test('每批证据锁定：真实层行签收，本地标签与混版记录一律拒', () => {
  const receipt = receipt127()
  const observed = {
    bundle: receipt.bundle,
    assembled: { ...HISTORY_RECEIPT_RESULT },
    slots: ['N', 'C', 'R'].map(role => ({ role, free: 800 * 1024 ** 2, ...HISTORY_TABLE.slots[role] })),
    layers: readHistoryLayerRows(realPipe()),
  }
  assert.equal(assertHistoryAssemblyEvidence(receipt, observed), observed)
  const oldBundle = 'e4fbb11d40eb4e5b06eae1c5b482ae425275a3af8edaa3cead7f5fb4b7836bfa'
  const oldSlotC = { role: 'C', free: 800 * 1024 ** 2, ...B107.slotC }
  for (const patch of [
    { bundle: oldBundle },
    { assembled: { ...HISTORY_RECEIPT_RESULT, ledger: B107.ledger } },
    { assembled: { ...HISTORY_RECEIPT_RESULT, rows: B107.rows } },
    { assembled: { ...HISTORY_RECEIPT_RESULT, source: B107.source } },
    { assembled: { ...HISTORY_RECEIPT_RESULT, rollback: 1 } },
    { slots: [observed.slots[0], oldSlotC, observed.slots[2]] },
    { slots: [] },
    { slots: observed.slots.slice(0, 2) },
    { slots: [...observed.slots, observed.slots[0]] },
    { slots: observed.slots.map(slot => ({ ...slot, free: 1024 })) },
    { slots: observed.slots.map(slot => ({ ...slot, extra: 1 })) },
    // 层证据只认真实行：本地生成的四个期望标签一律拒。
    { labels: ['hist-input', 'hist-runtime', 'hist-rollback-input', 'hist-rollback-runtime'] },
    { labels: ['hist-input', 'hist-input', 'hist-input', 'hist-input'] },
    { labels: [] },
    { labels: null },
    // 真实行里的混版、重复、缺失与坏值同样被拒（含前导空白与键后空白的改写行）。
    { layers: readHistoryLayerRows(realPipe(Array.from({ length: 4 }, () => layerRow('C', 'input')))) },
    { layers: readHistoryLayerRows(realPipe(layerRows().map(row => ({ ...row, label: row.label.replace('hist', 'b107') })))) },
    { layers: readHistoryLayerRows(realPipe(layerRows().map(row => ({ ...row, label: row.label.replace('hist', 's126') })))) },
    { layers: readHistoryLayerRows(realPipe(layerRows().slice(0, 3))) },
    { layers: readHistoryLayerRows(realPipe(layerRows().map((row, i) => i === 0 ? { ...row, digest: B107.C.digest } : row))) },
    { layers: readHistoryLayerRows(realPipe().concat(['  ' + JSON.stringify({ ...layerRow('C', 'input'), label: 'b107-input' })])) },
    { layers: readHistoryLayerRows(realPipe().concat([JSON.stringify(layerRow('C', 'input')).replace('{"label":', '{"label" :')])) },
    { layers: [] },
    { layers: null },
  ]) {
    assert.throws(() => assertHistoryAssemblyEvidence(receipt, { ...observed, ...patch }))
  }
  const noLayers = { ...observed }
  delete noLayers.layers
  assert.throws(() => assertHistoryAssemblyEvidence(receipt, noLayers))
  for (const patch of [
    r => { r.batch = 107 },
    r => { r.batch = 126 },
    r => { r.batch = 128 },
    r => { delete r.batch },
    r => { r.result = { ...r.result, ledger: B107.ledger } },
    r => { delete r.tools['bplus-check.sh'] },
    r => { r.driver = 'f'.repeat(64) },
  ]) {
    const next = receipt127()
    patch(next)
    assert.throws(() => assertHistoryAssemblyEvidence(next, observed))
  }
  assert.throws(() => assertHistoryAssemblyEvidence(receipt, null))
  assert.throws(() => assertHistoryAssemblyEvidence(null, observed))
})
