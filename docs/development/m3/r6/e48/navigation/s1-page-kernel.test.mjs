// 纯内核自测：批次数据全部是合成值，只锁定形状与反控，不得当作任何真实批次的证据。
import test from 'node:test'
import assert from 'node:assert/strict'
import {
  FORBIDDEN_PAGE_SOURCE, OLD_IDENTITIES, S1_BATCH_CONTROL_TOOLS, S1_INTENT_CHECK_OPTION,
  S1_INTENT_EXPECT, S1_LIVE_OPTIONS, S1_PAGE_CHECK_OPTION, S1_PAGE_EXPECT, S1_SHARED_MATERIAL,
  S1_STAGE_NAMES, assertTarget, assertToolSet, refuseS1Live, requiredPins, resolvePageOptions,
  sha, stalePins,
} from './s1-page-kernel.mjs'

const hex = text => sha(Buffer.from(text))
const TOOL_NAMES = ['bplus-assemble.mjs', 'bplus-check.sh', 'bplus-verify.mjs',
  'd47f-linkaudit.mjs', 'phase-read-manifest.json']

function makeTable(seed) {
  return {
    source: hex('source-' + seed),
    ledgerBefore: hex('ledgerBefore-' + seed),
    retainHash: hex('retain-' + seed),
    N: { files: 1 + seed, bytes: 1000 + seed, digest: hex('N-' + seed) },
    C: { files: 2 + seed, bytes: 2000 + seed, digest: hex('C-' + seed) },
    R: { files: 3 + seed, bytes: 3000 + seed, digest: hex('R-' + seed) },
    contract: { rows: { sha256: hex('rows-' + seed), bytes: 9000 + seed }, count: 100 + seed },
    slots: {
      N: { hash: hex('slotN-' + seed), files: 11 + seed, kib4: 100 + seed },
      C: { hash: hex('slotC-' + seed), files: 22 + seed, kib4: 200 + seed },
      R: { hash: hex('slotR-' + seed), files: 33 + seed, kib4: 300 + seed },
      add: { hash: hex('slotAdd-' + seed), files: 44 + seed, kib4: 400 + seed },
      save: { hash: hex('slotSave-' + seed), files: 55 + seed, kib4: 500 + seed },
    },
    budget: { kib: 7000 + seed, consolidated: 500 + seed, retained: 60 + seed,
      moves: [500 + seed, 600 + seed, 700 + seed] },
    web: { indexC: hex('indexC-' + seed), C: 8000 + seed, R: 9000 + seed },
  }
}

const IDENTITY = 'T126'

function makeBatch() {
  const table = makeTable(1)
  const previous = makeTable(2)
  const pins = requiredPins(IDENTITY, table)
  const stale = stalePins(previous)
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
    batch: 126,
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
    identity: IDENTITY,
    table,
    receipt,
    toolNames: [...TOOL_NAMES],
    rewritten: ['bplus-assemble.mjs', 'bplus-check.sh'],
    previous,
  }
  const files = { ...sealed, ...controls, 'handoff.sh': handoff }
  return { target, files, controls, handoff, driver, sealed, stale }
}

test('十一件本批工具正例', () => {
  const { target, files } = makeBatch()
  const digests = assertToolSet(files, target)
  assert.deepEqual(Object.keys(digests).sort(),
    [...new Set([...TOOL_NAMES, ...S1_BATCH_CONTROL_TOOLS])].sort())
  assert.equal(digests['handoff.sh'], sha(files['handoff.sh']))
})

test('空件、多件与缺件一律拒绝', () => {
  const { target, files } = makeBatch()
  const empty = { ...files, 'e48-h2.mjs': Buffer.alloc(0) }
  assert.throws(() => assertToolSet(empty, target), /空件/)
  const extra = { ...files, 'extra.mjs': Buffer.from('x\n') }
  assert.throws(() => assertToolSet(extra, target), /恰好是五件封存工具与六件本批控制件/)
  const missing = { ...files }
  delete missing['runtime-k11.mjs']
  assert.throws(() => assertToolSet(missing, target), /恰好是五件封存工具与六件本批控制件/)
})

test('回执摘要：未重写件必须逐字节相等，重写件必须已变', () => {
  const { target, files, sealed } = makeBatch()
  const moved = { ...files, 'bplus-verify.mjs': Buffer.from('verify2\n') }
  assert.throws(() => assertToolSet(moved, target), /逐字节等于回执摘要/)
  // 声明重写但字节未变：回执摘要被换成实算摘要时必须拒绝。
  const notRewritten = { ...target, receipt: { ...target.receipt,
    tools: { ...target.receipt.tools, 'bplus-assemble.mjs': sha(files['bplus-assemble.mjs']) } } }
  assert.throws(() => assertToolSet(files, notRewritten), /声明重写但字节未变/)
  assert.notEqual(sha(sealed['bplus-assemble.mjs']), target.receipt.tools['bplus-assemble.mjs'])
})

test('混版、缺钉与旧标签一律拒绝', () => {
  const { target, files, stale } = makeBatch()
  for (const [name, pin] of [['e48-control-k11.mjs', stale['e48-control-k11.mjs'][0]],
    ['runtime-k11.mjs', stale['runtime-k11.mjs'][0]],
    ['slots.mjs', stale['slots.mjs'][0]],
    ['compact-live.mjs', stale['compact-live.mjs'][0]]]) {
    const mixed = { ...files, [name]: Buffer.concat([files[name], Buffer.from('\n// ' + pin + '\n')]) }
    assert.throws(() => assertToolSet(mixed, target), /残留上一版内容|必须钉本批目标/)
  }
  const label = { ...files, 'handoff.sh': Buffer.concat([files['handoff.sh'], Buffer.from('# b107-input\n')]) }
  assert.throws(() => assertToolSet(label, target), /旧 107 标签/)
  const unpinned = { ...files, 'compact-live.mjs': Buffer.from('// nothing\n') }
  assert.throws(() => assertToolSet(unpinned, target), /必须钉本批目标/)
})

test('驱动与控制器互钉：缺钉或残留改写前摘要一律拒绝', () => {
  const { target, files, handoff } = makeBatch()
  const driver = { ...files, 'bplus-check.sh': Buffer.from('tools=x\n') }
  assert.throws(() => assertToolSet(driver, target), /驱动必须钉本批 handoff.sh/)
  const staleDriver = { ...files, 'bplus-check.sh': Buffer.concat([files['bplus-check.sh'],
    Buffer.from('\n# ' + target.receipt.tools['bplus-assemble.mjs'] + '\n')]) }
  assert.throws(() => assertToolSet(staleDriver, target), /驱动不得残留改写前的装配件摘要/)
  const controller = { ...files, 'handoff.sh': Buffer.from('# nothing\n') }
  assert.throws(() => assertToolSet(controller, target), /必须钉本批目标|本批控制器必须钉/)
  assert.ok(sha(handoff).length === 64)
})

test('目标形状与互钉：旧标识、混版账本与回执错位一律拒绝', () => {
  const { target } = makeBatch()
  assert.equal(assertTarget(target), target)
  for (const old of OLD_IDENTITIES) {
    assert.throws(() => assertTarget({ ...target, identity: old }), /旧目标标识/)
  }
  assert.throws(() => assertTarget({ ...target, identity: 'lower' }), /标识形状非法/)
  assert.throws(() => assertTarget({ ...target, previous: target.table }), /上一版账本不得等于本批账本/)
  const receipt = { ...target.receipt, result: { ...target.receipt.result, rows: 1 } }
  assert.throws(() => assertTarget({ ...target, receipt }), /回执行数必须等于目标表行数/)
  const ledger = { ...target.receipt, result: { ...target.receipt.result, ledger: hex('x') } }
  assert.throws(() => assertTarget({ ...target, receipt: ledger }), /回执账本必须等于目标表账本/)
  const slots = { ...target.table, slots: { ...target.table.slots } }
  delete slots.slots.save
  assert.throws(() => assertTarget({ ...target, table: slots }), /槽键序/)
  const budget = { ...target.table, budget: { ...target.table.budget, moves: [1, 2] } }
  assert.throws(() => assertTarget({ ...target, table: budget }), /预算形状非法/)
  assert.throws(() => assertTarget({ ...target, rewritten: ['not-a-tool.mjs'] }), /重写件必须是本批工具/)
  assert.throws(() => assertTarget(null), /必须是对象/)
})

test('固定期望数与固定共用底料不可调低', () => {
  assert.deepEqual(S1_PAGE_EXPECT, { checks: 54, history: 3 })
  assert.deepEqual(S1_INTENT_EXPECT, { checks: 54, history: 3, lookupLegs: 3 })
  assert.ok(Object.isFrozen(S1_PAGE_EXPECT) && Object.isFrozen(S1_INTENT_EXPECT))
  assert.throws(() => { S1_PAGE_EXPECT.checks = 1 }, TypeError)
  assert.deepEqual(S1_SHARED_MATERIAL.profile, 'browser-31')
  assert.deepEqual(S1_SHARED_MATERIAL.watch, 'browser-30')
  assert.match(S1_SHARED_MATERIAL.browser45, /^[0-9a-f]{64}$/)
  assert.deepEqual([...S1_SHARED_MATERIAL.mounts], [177, 186])
})

test('旧版本目录与旧票据禁用，固定共用底料不在禁用之列', () => {
  for (const old of ['source-109', 'source-114', 'source-116', 'source-119', 'browser-35',
    'bpcheck116-', 'bpcheck119-']) {
    assert.ok(FORBIDDEN_PAGE_SOURCE.test(old), old)
  }
  for (const shared of ['browser-30', 'browser-31']) {
    assert.ok(!FORBIDDEN_PAGE_SOURCE.test(shared), shared)
  }
})

test('派生副本限定名不得与本批原工具同名', () => {
  assert.deepEqual(Object.keys(S1_STAGE_NAMES).sort(),
    ['e48-control-k11.mjs', 'e48-h2.mjs', 'slots.mjs'])
  for (const [name, staged] of Object.entries(S1_STAGE_NAMES)) {
    assert.notEqual(name, staged)
    assert.match(staged, /^[a-z0-9-]+\.mjs$/)
    assert.ok(!S1_BATCH_CONTROL_TOOLS.includes(staged), staged)
  }
})

test('旧入口映射逐字保持，本批页面预检必须带本批回执驱动', () => {
  const names = { assembly: '--sealed-s1-assembly', handoff: '--sealed-s1-handoff',
    receipts: '--sealed-s1-receipts' }
  const plain = resolvePageOptions(undefined, names)
  assert.deepEqual([plain.pageMode, plain.sealedReceipts, plain.sealedHandoff, plain.s1Page,
    plain.sealedS1Receipts, plain.sealedS1Handoff], [undefined, false, false, false, false, false])
  const old = resolvePageOptions('--sealed-page-check', names)
  assert.deepEqual([old.pageMode, old.intents, old.sealedReceipts, old.sealedHandoff,
    old.sealedAssembly, old.s1Page], ['pre', false, true, true, true, false])
  const oldIntent = resolvePageOptions('--sealed-intent-check', names)
  assert.deepEqual([oldIntent.pageMode, oldIntent.intents], ['pre', true])
  for (const option of [S1_PAGE_CHECK_OPTION, S1_INTENT_CHECK_OPTION]) {
    const flags = resolvePageOptions(option, names)
    assert.deepEqual([flags.s1Page, flags.sealedS1Receipts, flags.sealedS1Handoff,
      flags.sealedS1Assembly, flags.pageMode, flags.intents, flags.sealedReceipts,
      flags.sealedHandoff], [true, true, true, true, undefined, false, false, false])
  }
  assert.equal(resolvePageOptions(S1_PAGE_CHECK_OPTION, names).s1PageCheck, true)
  assert.equal(resolvePageOptions(S1_INTENT_CHECK_OPTION, names).s1IntentCheck, true)
  for (const option of S1_LIVE_OPTIONS) {
    const flags = resolvePageOptions(option, names)
    assert.deepEqual([flags.s1Live, flags.s1Page, flags.sealedS1Receipts], [true, false, false])
    assert.throws(() => refuseS1Live(option), /REFUSE/)
  }
  assert.throws(() => refuseS1Live('--sealed-s1-page-check'), /不是本批 live 入口/)
})
