// 实退驱动生成器定向自测：直接调用正式 withReturnDriver，不改 pin、不写替身、不起服务。
// 本机无 ../integration/plan.mjs 与已审补丁时整文件无法加载，只能过语法检查；
// 真实核查在 L0 隔离环境用已审补丁执行（../controller/... 两侧路径一致）。
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { withReturnDriver } from '../controller/return-driver.mjs'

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
