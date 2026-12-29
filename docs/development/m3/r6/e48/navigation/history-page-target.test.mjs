// HIST（已核 127）页面预检受信入口的自测：批次数据除真实目标表外全部是合成值。
// 只核同一 S1 内核上的接线形状、本批标签守卫、上一版残留守卫、批号闸门与入口映射，
// 不模拟任何真实装配、交接、页面或意图运行，也不声称任何真实批次通过。
// 布局自适应：history-page-target.mjs 依赖未随包提供的运行时模块，本文件只按源码文本核其接线；
// 其余一律实跑同目录的纯内核 s1-page-kernel.mjs 与两个自足的目标模块。
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  HISTORY_INTENT_CHECK_OPTION, HISTORY_LIVE_MIN_BATCH, HISTORY_LIVE_OPTIONS, HISTORY_LIVE_SUPPORTED_OPTIONS,
  HISTORY_PAGE_CHECK_OPTION, HISTORY_PAGE_MIN_BATCH,
  S1_BATCH_CONTROL_TOOLS, S1_INTENT_EXPECT, S1_PAGE_EXPECT, assertBatchLabels, assertHistoryLiveBatch,
  assertHistoryPageBatch, assertNoPreviousResidue, assertTarget, assertToolSet, refuseHistoryLive,
  requiredPins, resolveHistoryPageOptions, sha, stalePins,
} from './s1-page-kernel.mjs'
import { S1_CONTROL_TARGET, S1_TABLE } from '../controller/s1-target.mjs'
import {
  HISTORY_ASSEMBLY_BATCH, HISTORY_CONTROL_TARGET, HISTORY_TABLE, HISTORY_TOOL_NAMES,
} from '../controller/history-target.mjs'

const hex = text => sha(Buffer.from(text))
const targetSource = readFileSync(fileURLToPath(new URL('./history-page-target.mjs', import.meta.url)), 'utf8')

// 合成旧基线：只用于内核的上一版表，形状与已核表一致但取值互不相同。
const oldBaseline = () => ({
  source: hex('old-source'),
  ledgerBefore: hex('old-ledgerBefore'),
  retainHash: hex('old-retain'),
  N: { files: 11, bytes: 11000, digest: hex('old-N') },
  C: { files: 12, bytes: 12000, digest: hex('old-C') },
  R: { files: 13, bytes: 13000, digest: hex('old-R') },
  contract: { rows: { sha256: hex('old-rows'), bytes: 19000 }, count: 900 },
  slots: {
    N: { hash: hex('old-slotN'), files: 91, kib4: 9100 },
    C: { hash: hex('old-slotC'), files: 92, kib4: 9200 },
    R: { hash: hex('old-slotR'), files: 93, kib4: 9300 },
    add: { hash: hex('old-slotAdd'), files: 94, kib4: 9400 },
    save: { hash: hex('old-slotSave'), files: 95, kib4: 9500 },
  },
  budget: { kib: 77000, consolidated: 590, retained: 61, moves: [590, 690, 790] },
  web: { indexC: hex('old-indexC'), C: 88000, R: 99000 },
})

function makeBatch(previous = oldBaseline()) {
  const identity = HISTORY_CONTROL_TARGET
  const table = HISTORY_TABLE
  const pins = requiredPins(identity, table)
  const body = name => pins[name].map(pin => '// pin: ' + pin).join('\n') + '\n'
  const controls = {
    'e48-control-k11.mjs': Buffer.from(body('e48-control-k11.mjs')),
    'runtime-k11.mjs': Buffer.from(body('runtime-k11.mjs')),
    'slots.mjs': Buffer.from(body('slots.mjs')),
    'compact-live.mjs': Buffer.from(body('compact-live.mjs')),
    'e48-h2.mjs': Buffer.from(body('e48-h2.mjs') + '// probe\n'),
  }
  const handoff = Buffer.from(pins['handoff.sh'].map(pin => '# ' + pin).join('\n') + '\n'
    + Object.entries(controls).map(([name, bytes]) => '# sha ' + name + ' ' + sha(bytes)).join('\n') + '\n')
  const assemble = Buffer.from('export const assemble = 1\n')
  const driver = Buffer.from([
    'tools=$(dirname "$(realpath -e "$0")")',
    '[[ $(sha256sum "$dispatch/handoff.sh" | cut -c1-64) == ' + sha(handoff) + ' ]]',
    '[[ $(sha256sum "$tools/bplus-assemble.mjs" | cut -c1-64) == ' + sha(assemble) + ' ]]',
    '',
  ].join('\n'))
  const sealed = {
    'bplus-assemble.mjs': assemble,
    'bplus-check.sh': driver,
    'bplus-verify.mjs': Buffer.from('verify\n'),
    'd47f-linkaudit.mjs': Buffer.from('audit\n'),
    'phase-read-manifest.json': Buffer.from('{}\n'),
  }
  const receipt = {
    batch: HISTORY_ASSEMBLY_BATCH,
    tools: {
      'bplus-assemble.mjs': hex('old-assemble'),
      'bplus-check.sh': hex('old-driver'),
      'bplus-verify.mjs': sha(sealed['bplus-verify.mjs']),
      'd47f-linkaudit.mjs': sha(sealed['d47f-linkaudit.mjs']),
      'phase-read-manifest.json': sha(sealed['phase-read-manifest.json']),
    },
    driver: hex('old-driver'),
    result: { ledger: table.contract.rows.sha256, rows: table.contract.count,
      source: table.source, rollback: 2 },
  }
  const target = {
    identity, table, receipt, toolNames: [...HISTORY_TOOL_NAMES],
    rewritten: ['bplus-assemble.mjs', 'bplus-check.sh'], previous,
  }
  return { target, files: { ...sealed, ...controls, 'handoff.sh': handoff }, pins }
}

test('新增导出与常量：历史版入口、live 三项与批号下限', () => {
  assert.equal(HISTORY_PAGE_CHECK_OPTION, '--sealed-history-page-check')
  assert.equal(HISTORY_INTENT_CHECK_OPTION, '--sealed-history-intent-check')
  assert.deepEqual([...HISTORY_LIVE_OPTIONS], ['--sealed-history-pages', '--sealed-history-intents',
    '--sealed-history-position-session'])
  assert.equal(HISTORY_PAGE_MIN_BATCH, 129)
  assert.notEqual(HISTORY_PAGE_CHECK_OPTION, HISTORY_INTENT_CHECK_OPTION)
  assert.deepEqual(S1_PAGE_EXPECT, { checks: 54, history: 3 })
  assert.deepEqual(S1_INTENT_EXPECT, { checks: 54, history: 3, lookupLegs: 3 })
  assert.ok(Object.isFrozen(S1_PAGE_EXPECT) && Object.isFrozen(S1_INTENT_EXPECT))
})

test('历史版页面入口映射：两个预检入口与 live 三项，旧入口与 S1 入口均不触发', () => {
  const page = resolveHistoryPageOptions(HISTORY_PAGE_CHECK_OPTION)
  assert.deepEqual([page.historyPageCheck, page.historyIntentCheck, page.historyPage, page.historyLive],
    [true, false, true, false])
  assert.deepEqual([page.pageMode, page.intents, page.sealedReceipts, page.sealedHandoff,
    page.s1Page, page.s1Live], [undefined, false, false, false, false, false])
  const intent = resolveHistoryPageOptions(HISTORY_INTENT_CHECK_OPTION)
  assert.deepEqual([intent.historyPageCheck, intent.historyIntentCheck, intent.historyPage, intent.historyLive],
    [false, true, true, false])
  assert.deepEqual([intent.pageMode, intent.intents, intent.sealedReceipts, intent.sealedHandoff,
    intent.s1Page, intent.s1Live], [undefined, false, false, false, false, false])
  // 意图预检线：意图入口必须与页面入口互斥，不得同时为真。
  assert.equal(intent.historyPageCheck && intent.historyIntentCheck, false)
  for (const option of HISTORY_LIVE_OPTIONS) {
    const live = resolveHistoryPageOptions(option)
    assert.deepEqual([live.historyLive, live.historyPage, live.historyPageCheck, live.historyIntentCheck],
      [true, false, false, false])
    assert.deepEqual([live.pageMode, live.intents, live.sealedReceipts, live.sealedHandoff,
      live.s1Page, live.s1Live], [undefined, false, false, false, false, false])
    assert.throws(() => refuseHistoryLive(option), /REFUSE/)
  }
  assert.throws(() => refuseHistoryLive(HISTORY_PAGE_CHECK_OPTION), /不是本批 live 入口/)
  assert.throws(() => refuseHistoryLive('--sealed-s1-pages'), /不是本批 live 入口/)
  // 旧入口与 S1 入口逐字保持：本函数不得给它们附加历史版标志。
  for (const option of [undefined, '--sealed-page-check', '--sealed-intent-check',
    '--sealed-s1-page-check', '--sealed-s1-intent-check']) {
    const flags = resolveHistoryPageOptions(option)
    assert.deepEqual([flags.historyPage, flags.historyLive, flags.historyPageCheck, flags.historyIntentCheck],
      [false, false, false, false], String(option))
  }
})

test('批号闸门：只放行三位、无前导零且 >= 129 的新批', () => {
  for (const id of ['129', '130', '500', '999']) assert.equal(assertHistoryPageBatch(id), id)
  for (const id of ['128', '127', '126', '107', '100', '99', '0129', '1290', 'abc', '', 129, null, undefined]) {
    assert.throws(() => assertHistoryPageBatch(id), /history page batch id/, String(id))
  }
})

test('CAP144 页面不接受旧批、混合标签或更早的预检编号', async () => {
  const { withCaptureRowIntentCheck } = await import('./bplus-pages.mjs')
  const labels = ['runtime', 'input', 'rollback-runtime', 'rollback-input']
    .map(label => '--label cap144-' + label).join('\n')
  assert.equal(assertBatchLabels(labels, 'CAP144'), labels)
  for (const old of ['HIST', 'CAP137']) {
    assert.throws(() => assertBatchLabels(labels, old))
    assert.throws(() => assertBatchLabels(labels + '\n--label  ' + old.toLowerCase() + '-runtime', 'CAP144'))
  }
  for (const id of [undefined, '146', 147, '0147', '147 ']) {
    assert.throws(() => withCaptureRowIntentCheck('', {}, id), /CAPTURE_ROW_PAGE_ID/)
  }
})

test('CAP151 页面不接受旧批、混合标签或更早的预检编号', async () => {
  const { withChannelIntentCheck } = await import('./bplus-pages.mjs')
  const labels = ['runtime', 'input', 'rollback-runtime', 'rollback-input']
    .map(label => '--label cap151-' + label).join('\n')
  assert.equal(assertBatchLabels(labels, 'CAP151'), labels)
  for (const old of ['HIST', 'CAP137', 'CAP144']) {
    assert.throws(() => assertBatchLabels(labels, old))
    assert.throws(() => assertBatchLabels(labels + '\n--label  ' + old.toLowerCase() + '-runtime', 'CAP151'))
  }
  for (const id of [undefined, '153', 154, '0154', '154 ']) {
    assert.throws(() => withChannelIntentCheck('', {}, id), /CHANNEL_PAGE_ID/)
  }
})

for (const [target, entry, first, code] of [
  ['CAP175', 'withSleeveIntentCheck', 178, /SLEEVE_PAGE_ID/],
  ['CAP185', 'withReanchorIntentCheck', 189, /REANCHOR_PAGE_ID/],
  ['CAP242', 'withTransitionIntentCheck', 247, /TRANSITION_PAGE_ID/],
]) {
  test(target + ' 页面不接受异批、混合标签或更早的预检编号', async () => {
    const check = (await import('./bplus-pages.mjs'))[entry]
    const prefix = target.toLowerCase() + '-'
    const labels = ['runtime', 'input', 'rollback-runtime', 'rollback-input']
      .map(label => '--label ' + prefix + label).join('\n')
    assert.equal(assertBatchLabels(labels, target), labels)
    assert.throws(() => assertBatchLabels(labels.replaceAll(prefix, 'cap999-'), 'CAP999'), /unknown batch identity/)
    for (const other of ['HIST', 'CAP137', 'CAP144', 'CAP151', 'CAP175', 'CAP185', 'CAP242', 'CAP999']) {
      if (other === target) continue
      assert.throws(() => assertBatchLabels(labels, other))
      assert.throws(() => assertBatchLabels(labels + '\n--label  ' + other.toLowerCase() + '-runtime', target))
    }
    for (const id of [undefined, String(first - 1), first, '0' + first, first + ' ']) {
      assert.throws(() => check('', {}, id), code)
    }
  })
}

test('CAP137 只收本版四个标签，HIST 与 CAP137 不互认', () => {
  const revised = ['input', 'runtime', 'rollback-input', 'rollback-runtime']
    .map(label => '--label cap137-' + label).join('\n')
  const history = revised.replaceAll('cap137-', 'hist-')
  assert.equal(assertBatchLabels(revised, 'CAP137'), revised)
  for (const label of ['hist-input', 'b107-runtime', 's126-input', 'cap137-input', 'cap137-input-extra']) {
    assert.throws(() => assertBatchLabels(revised + '\n--label  ' + label, 'CAP137'))
  }
  assert.throws(() => assertBatchLabels(history + '\n' + revised, HISTORY_CONTROL_TARGET))
  assert.throws(() => assertBatchLabels(history, 'CAP137'))
  assert.throws(() => assertBatchLabels(revised.replace('--label cap137-rollback-runtime', ''), 'CAP137'))
})

test('本批标签守卫：四种 hist 标签必须精确且各一次，旧版本、变体与重复一律拒', () => {
  const ownLines = ['hist-runtime', 'hist-input', 'hist-rollback-runtime', 'hist-rollback-input']
    .map(label => '--label ' + label)
  const own = ownLines.join('\n')
  assert.equal(assertBatchLabels(own, HISTORY_CONTROL_TARGET), own)
  // 不误伤：实际脚本里的非版本标签（基础装配标签与账户标签）不在本守卫关心之列。
  const realistic = own + '\n--label e48-g5-C\n--label account-scope-before\n--label account-scope-after\n'
  assert.equal(assertBatchLabels(realistic, HISTORY_CONTROL_TARGET), realistic)
  for (const label of ['b107-input', 'b107-runtime', 'b107-rollback-input', 'b107-rollback-runtime',
    's126-input', 's126-runtime', 's126-rollback-input', 's126-rollback-runtime']) {
    assert.throws(() => assertBatchLabels(own + '\n--label ' + label + '\n', HISTORY_CONTROL_TARGET),
      /another version label/, label)
  }
  // 换标签：四行逐个剔除，本批缺任一标签即拒（按行剔除，不得按字符遍历）。
  for (const missing of ownLines) {
    const text = ownLines.filter(line => line !== missing).join('\n')
    assert.throws(() => assertBatchLabels(text, HISTORY_CONTROL_TARGET), /controller must label/, missing)
  }
  // 把本批标签整体换成别的版本同样被拒。
  assert.throws(() => assertBatchLabels(own.replace(/hist/g, 's126'), HISTORY_CONTROL_TARGET),
    /another version label|controller must label/)
  // 变体替代：同前缀的变体不得顶替本批标签（hist-inputX 不得顶替 hist-input）。
  for (const [from, to] of [['--label hist-input', '--label hist-inputX'],
    ['--label hist-runtime', '--label hist-runtime2'],
    ['--label hist-rollback-input', '--label hist-rollback-inputX'],
    ['--label hist-rollback-runtime', '--label hist-rollback-runtime-']]) {
    assert.throws(() => assertBatchLabels(ownLines.map(line => line === from ? to : line).join('\n'),
      HISTORY_CONTROL_TARGET), /controller must label|variant of this batch label/, from + ' -> ' + to)
  }
  // 变体追加：四行齐全时多出的同前缀变体同样必须拒。
  assert.throws(() => assertBatchLabels(own + '\n--label hist-inputX\n', HISTORY_CONTROL_TARGET),
    /variant of this batch label/, 'extra hist-inputX')
  // 重复：同一种本批标签出现两次必须拒。
  for (const label of ['hist-input', 'hist-runtime', 'hist-rollback-input', 'hist-rollback-runtime']) {
    assert.throws(() => assertBatchLabels(own + '\n--label ' + label + '\n', HISTORY_CONTROL_TARGET),
      /controller must label/, 'duplicate ' + label)
  }
  // 空白变体：--label 后多个空格、制表符或换行的旧版本标签同样必须拒。
  for (const gap of ['  ', '\t', '\n', ' \t ']) {
    assert.throws(() => assertBatchLabels(own + '\n--label' + gap + 's126-input\n', HISTORY_CONTROL_TARGET),
      /another version label/, JSON.stringify(gap) + ' s126-input')
    assert.throws(() => assertBatchLabels(own + '\n--label' + gap + 'b107-input\n', HISTORY_CONTROL_TARGET),
      /another version label/, JSON.stringify(gap) + ' b107-input')
  }
  for (const bad of ['', null, undefined, 7]) {
    assert.throws(() => assertBatchLabels(bad, HISTORY_CONTROL_TARGET), /non-empty string/, String(bad))
  }
  assert.throws(() => assertBatchLabels(own, 'hist'), /identity shape/)
  assert.throws(() => assertBatchLabels(own, null), /identity shape/)
})

test('已核 127 目标表直接通过同一内核：十一件正例', () => {
  const { target, files } = makeBatch()
  assert.equal(assertTarget(target), target)
  const digests = assertToolSet(files, target)
  assert.deepEqual(Object.keys(digests).sort(),
    [...new Set([...HISTORY_TOOL_NAMES, ...S1_BATCH_CONTROL_TOOLS])].sort())
  assert.equal(digests['handoff.sh'], sha(files['handoff.sh']))
})

test('缺件与空件一律拒', () => {
  const { target, files } = makeBatch()
  const missing = { ...files }
  delete missing['runtime-k11.mjs']
  assert.throws(() => assertToolSet(missing, target), /恰好是五件封存工具与六件本批控制件/)
  const extra = { ...files, 'extra.mjs': Buffer.from('x\n') }
  assert.throws(() => assertToolSet(extra, target), /恰好是五件封存工具与六件本批控制件/)
  const empty = { ...files, 'e48-h2.mjs': Buffer.alloc(0) }
  assert.throws(() => assertToolSet(empty, target), /空件/)
  assert.throws(() => assertNoPreviousResidue(missing, HISTORY_CONTROL_TARGET, HISTORY_TABLE, S1_TABLE),
    /本批工具缺失/)
})

test('上一版（已核 126）残留守卫：共有钉不算残留，真正属于 126 的钉一律拒', () => {
  const { files } = makeBatch()
  // 正例：127 的控制件不含 126 独有钉，两版共有的层与槽不算残留。
  const names = assertNoPreviousResidue(files, HISTORY_CONTROL_TARGET, HISTORY_TABLE, S1_TABLE)
  assert.deepEqual([...names].sort(), [...S1_BATCH_CONTROL_TOOLS].sort())
  // 两版确实共有 R 层与槽文件数：证明守卫必须跳过共有钉，否则会误判混版。
  const shared = stalePins(S1_TABLE)
  const own = requiredPins(HISTORY_CONTROL_TARGET, HISTORY_TABLE)
  assert.ok(own['e48-control-k11.mjs'].includes(shared['e48-control-k11.mjs'][3]),
    'R 层钉为两版共有')
  assert.ok(own['slots.mjs'].includes(shared['slots.mjs'][1]), '槽文件数钉为两版共有')
  // 反例：注入 126 独有的账本、层、槽与预算钉一律拒。
  for (const [name, index] of [['e48-control-k11.mjs', 0], ['runtime-k11.mjs', 0],
    ['compact-live.mjs', 0], ['compact-live.mjs', 1]]) {
    const pin = shared[name][index]
    assert.ok(!own[name].includes(pin), name + '[' + index + '] 必须是 126 独有钉')
    const mixed = { ...files, [name]: Buffer.concat([files[name], Buffer.from('\n// ' + pin + '\n')]) }
    assert.throws(() => assertNoPreviousResidue(mixed, HISTORY_CONTROL_TARGET, HISTORY_TABLE, S1_TABLE),
      /残留上一版内容（混版）/, name + '[' + index + ']')
  }
  // 若把 126 直接当作内核上一版表，共有钉会被误判为混版：故本入口不这样接线。
  const { target } = makeBatch(S1_TABLE)
  assert.equal(assertTarget(target), target)
  assert.throws(() => assertToolSet({ ...makeBatch().files }, target), /残留上一版内容（混版）/)
})

test('历史版 live 闸门再导出：批号 131 起、两个支持入口、冗余页面入口继续拒绝', () => {
  assert.equal(HISTORY_LIVE_MIN_BATCH, 131)
  assert.deepEqual([...HISTORY_LIVE_SUPPORTED_OPTIONS],
    ['--sealed-history-intents', '--sealed-history-position-session'])
  assert.equal(HISTORY_LIVE_SUPPORTED_OPTIONS.includes('--sealed-history-pages'), false)
  for (const id of ['131', '132', '500', '999']) assert.equal(assertHistoryLiveBatch(id), id)
  for (const id of ['130', '129', '128', '127', '126', '107', '100', '99', '0131', '1310', 'abc', '',
    131, null, undefined]) {
    assert.throws(() => assertHistoryLiveBatch(id), /history live batch id/, String(id))
  }
  // 页面预检入口不受影响：批号下限仍是 129，live 三项仍由 refuseHistoryLive 拒绝。
  assert.equal(HISTORY_PAGE_MIN_BATCH, 129)
  for (const option of HISTORY_LIVE_OPTIONS) assert.throws(() => refuseHistoryLive(option), /REFUSE/)
  for (const needle of ['HISTORY_LIVE_MIN_BATCH', 'HISTORY_LIVE_SUPPORTED_OPTIONS', 'assertHistoryLiveBatch']) {
    assert.equal(targetSource.split(needle).length - 1, 1, 'must be re-exported exactly once: ' + needle)
  }
  // 受信入口本身不得带 live 底料与预检钉：live 底料只在纯内核与 live 模块里。
  for (const forbidden of ['browser-35', 'bpcheck130', '764f2430f0cf37ad04fa4b748695a8e362ea6f0149a4eb546cc8682130367f9e']) {
    assert.equal(targetSource.split(forbidden).length - 1, 0, 'must not appear: ' + forbidden)
  }
})

test('历史版入口接线（源码核）：固定 127 回执、HIST 身份、严格目标表，不借 107/126 回执', () => {
  for (const [needle, times] of [
    ['export function historyTarget() {', 1],
    ['export function assertHistoryPageTools(files) {', 1],
    ['HISTORY_ASSEMBLY_RECEIPT, HISTORY_ASSEMBLY_RECEIPT_SHA, HISTORY_CONTROL_TARGET,', 1],
    ['assertHistoryReceipt(receipt)', 1],
    ['assertHistoryTableFile()', 1],
    ['const table = historyControlTarget()', 1],
    ['assert.deepEqual(table, controlManifest(HISTORY_CONTROL_TARGET),', 1],
    ['identity: HISTORY_CONTROL_TARGET,', 1],
    ["rewritten: ['bplus-assemble.mjs', 'bplus-check.sh'],", 2],
    ['previous: controlManifest(OLD_CONTROL_IDENTITY),', 2],
    ['return verifyPageTools(files, historyTarget())', 1],
    ['identity, table, receipt: captureReceipt(identity)', 1],
    ["return verifyCaptureTools(files, 'CAP137')", 1],
    ["return verifyCaptureTools(files, 'CAP144')", 1],
    ["const order = CAPTURE_ORDER", 1],
    ["return verifyCaptureTools(files, 'CAP151')", 1],
    ["return verifyCaptureTools(files, 'CAP175')", 1],
    ["return verifyCaptureTools(files, 'CAP185')", 1],
    ["return verifyCaptureTools(files, 'CAP242')", 1],
    ['assertNoPreviousResidue(files, identity, table, controlManifest(old))', 1],
    ['const digests = assertToolSet(files, target)', 1],
    ['assertBatchLabels(', 1],
    ['assertNoPreviousResidue(files, target.identity, target.table, controlManifest(S1_CONTROL_TARGET))', 1],
    ['assertNoPreviousResidue(files, identity, table, controlManifest(HISTORY_CONTROL_TARGET))', 1],
    ['不接收调用方传入', 1],
  ]) {
    assert.equal(targetSource.split(needle).length - 1, times, 'must appear exactly ' + times + ': ' + needle)
  }
  for (const forbidden of ['S1_ASSEMBLY_RECEIPT', 'assembly-107', 'assembly-126', 'bplus-profile',
    'bpcheck116', 'bpcheck119', 'source-109', 'source-114', 'source-116', 'source-119', 'browser-35']) {
    assert.equal(targetSource.split(forbidden).length - 1, 0, 'must not appear: ' + forbidden)
  }
})
