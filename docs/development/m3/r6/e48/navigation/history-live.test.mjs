// 默认纯内核与接线自测。可选原始预检只读，不发起装配、页面或持仓运行。
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import {
  HISTORY_LIVE_EXPECT, HISTORY_LIVE_MATERIAL, HISTORY_LIVE_MIN_BATCH, HISTORY_LIVE_OPTIONS,
  HISTORY_LIVE_PENDING, HISTORY_LIVE_PREFLIGHT, HISTORY_LIVE_SUPPORTED_OPTIONS, HISTORY_LIVE_TAB_CALLS,
  HISTORY_LIVE_TAB_TOTALS, HISTORY_PAGE_MIN_BATCH, S1_INTENT_EXPECT, assertHistoryLiveBatch,
  assertHistoryLivePreflight, assertHistoryLiveResult, assertHistoryLiveTabCalls, historyLiveTabCalls,
  pendingReadTotals, refuseHistoryLive, resolveHistoryPageOptions,
} from './s1-page-kernel.mjs'

const read = name => {
  const path = fileURLToPath(new URL(name, import.meta.url))
  return existsSync(path) ? readFileSync(path, 'utf8') : ''
}
const liveSource = read('./history-live.mjs')
const intentsSource = read('./bplus-intents.mjs')
const positionSource = read('./bplus-position.mjs')
const positionAuditSource = read('./bplus-position-audit.mjs')
const pagesSource = read('./bplus-pages.mjs')
const verifySource = read('../controller/verify.mjs')
const checkSource = read('../release/bplus-check.mjs')
const SKIP = source => source ? false : '兄弟件不在本目录，正式布局实跑留总控'
const times = (source, needle) => source.split(needle).length - 1

// Optional local receipts exercise the complete parser without starting a browser.
test('137 与 144 预检等长但不可交换；持仓入口拒绝旧批号', {
  skip: !process.env.E48_CAPTURE_ROW_WORK && '需要 141 和 147 的原始预检',
}, async t => {
  const { checkCaptureLivePreflight, checkCaptureLive } = await import('./history-live.mjs')
  const { withCapturePositionSession } = await import('./bplus-position.mjs')
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const work = process.env.E48_CAPTURE_ROW_WORK
  const older = checkCaptureLivePreflight(work)
  const current = checkCaptureLivePreflight(work, 'CAP144')
  assert.equal(older.bytes, current.bytes)
  assert.notEqual(older.sha, current.sha)
  assert.deepEqual(checkCaptureLivePreflight(work, 'CAP137'), older)
  const dir = mkdtempSync(join(tmpdir(), 'capture-row-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'e48'))
  for (const [target, expected, other] of [['CAP137', older, current], ['CAP144', current, older]]) {
    const bytes = readFileSync(join(work, 'e48', other.file))
    writeFileSync(join(dir, 'e48', expected.file), bytes)
    assert.throws(() => checkCaptureLivePreflight(dir, target), assert.AssertionError)
    assert.throws(() => checkCaptureLive(bytes, target))
  }
  for (const target of ['HIST', 'cap144', '__proto__', null]) {
    assert.throws(() => checkCaptureLivePreflight(work, target), /unknown capture preflight/)
    assert.throws(() => withCapturePositionSession(work, {}, '149', target), /unknown capture position/)
  }
  assert.throws(() => withCapturePositionSession(work, {}, '148', 'CAP144'), assert.AssertionError)
  assert.throws(() => withCapturePositionSession(work, {}, '155', 'CAP151'), assert.AssertionError)
  assert.throws(() => withCapturePositionSession(work, {}, '179', 'CAP175'), assert.AssertionError)
  assert.throws(() => withCapturePositionSession(work, {}, '190', 'CAP185'), assert.AssertionError)
  assert.throws(() => withCapturePositionSession(work, {}, '248', 'CAP242'), assert.AssertionError)
})

for (const [latest, previous] of [['CAP151', 'CAP144'], ['CAP175', 'CAP151'], ['CAP185', 'CAP175'], ['CAP242', 'CAP185']])
test(latest + ' 与 ' + previous + ' 预检不互认：重命名不改变来源', {
  skip: !process.env.E48_CHANNEL_WORK && '需要 147、154、178、189 和 247 的原始预检',
}, async t => {
  const { checkCaptureLivePreflight, checkCaptureLive } = await import('./history-live.mjs')
  const { mkdtempSync, mkdirSync, rmSync, writeFileSync } = await import('node:fs')
  const { join } = await import('node:path')
  const { tmpdir } = await import('node:os')
  const work = process.env.E48_CHANNEL_WORK
  const dir = mkdtempSync(join(tmpdir(), 'channel-preflight-'))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  mkdirSync(join(dir, 'e48'))
  const current = checkCaptureLivePreflight(work, latest)
  const prior = checkCaptureLivePreflight(work, previous)
  assert.notEqual(current.sha, prior.sha)
  for (const [target, expected, other] of [[latest, current, prior], [previous, prior, current]]) {
    const bytes = readFileSync(join(work, 'e48', other.file))
    writeFileSync(join(dir, 'e48', expected.file), bytes)
    assert.throws(() => checkCaptureLivePreflight(dir, target), assert.AssertionError)
    assert.throws(() => checkCaptureLive(bytes, target))
  }
})

const pendingLine = value => 'E48_PENDING ' + JSON.stringify(value)
const reloadEvent = seq => pendingLine({ point: 'reload', seq, channel: 'alipay', key: 'k',
  focus: 'verify', overflow: 0, wrong: false, retained: true })
const resolvedEvent = (seq, reads = [1, 1, 1, 2, 1, 1, 1, 1]) => pendingLine({ point: 'resolved', seq,
  client: 'C', channel: 'alipay', key: 'k', reviewId: 'r', operationId: 'o',
  sameDocument: true, cleared: true, reads })
const pendingPipe = (events = [
  reloadEvent(1), resolvedEvent(1), reloadEvent(1), resolvedEvent(2), reloadEvent(2),
  reloadEvent(3), resolvedEvent(3), reloadEvent(3), reloadEvent(3),
]) => ['E48_B_START {}', ...events, 'E48_B_EXIT {}'].join('\n')

const liveResult = (over = {}) => ({
  hash: 'a'.repeat(64), profile: 'chromium', code: 0, samples: 2, minInstallFree: 1, minProfileFree: 1,
  peakBrowserRssBytes: 1, visits: 19, held: 7, documents: 13, identities: 2, lookupLegs: 3,
  reloads: 6, resolved: 3, crossChannelLocked: 2, rollbackFocus: 'verify', ...over,
})

test('保留页必须等本次读取齐全；空队列、部分读取及页面错误都不能冒充就绪', async () => {
  const { bindVisitReads } = await import('./history-live.mjs')
  const { runInNewContext } = await import('node:vm')
  const tab = bindVisitReads(read('./live-tab.mjs'))
  const flush = tab.slice(tab.indexOf('  async function flush('), tab.indexOf('  async function still()'))
  assert.match(tab, /await flush\(visit\.calls\)\n    assert\(visit\.calls\.every/)
  function run(onTick, clean = () => {}) {
    let now = 0
    const calls = [0, 0, 0]
    const seen = new Map()
    return runInNewContext('(async () => {' + flush + '; await flush(calls); return Date.now() })()', {
      calls, seen, clean, tasks: new Set(), Date: { now: () => now },
      delay(ms) { now += ms; onTick(now, calls, seen) },
    }, { timeout: 500 })
  }
  const late = (now, calls, seen) => {
    if (now === 160) calls[0]++
    if (now === 240) calls[1]++
    if (now === 320) { calls[2]++; seen.set('pending', true) }
    if (now === 400) seen.clear()
  }
  assert.equal(await run(late), 400)
  await assert.rejects(run(() => {}), /unresolved responses.*calls=\[0,0,0\]/)
  await assert.rejects(run((now, calls) => { calls[0] = 1 }), /calls=\[1,0,0\]/)
  await assert.rejects(run(late, () => assert.fail('page error')), /page error/)
})

test('live 常量：批号下限、支持入口、固定预检钉与固定底料', () => {
  assert.equal(HISTORY_LIVE_MIN_BATCH, 131)
  assert.equal(HISTORY_PAGE_MIN_BATCH, 129)
  assert.deepEqual([...HISTORY_LIVE_SUPPORTED_OPTIONS],
    ['--sealed-history-intents', '--sealed-history-position-session'])
  // 三个 live 入口里只有两个被支持：冗余的页面入口继续拒绝。
  assert.deepEqual([...HISTORY_LIVE_OPTIONS],
    ['--sealed-history-pages', '--sealed-history-intents', '--sealed-history-position-session'])
  assert.equal(HISTORY_LIVE_SUPPORTED_OPTIONS.includes('--sealed-history-pages'), false)
  for (const option of HISTORY_LIVE_OPTIONS) assert.throws(() => refuseHistoryLive(option), /REFUSE/)
  assert.equal(HISTORY_LIVE_PREFLIGHT.tag, 'bpcheck130-')
  assert.equal(HISTORY_LIVE_PREFLIGHT.sha,
    '764f2430f0cf37ad04fa4b748695a8e362ea6f0149a4eb546cc8682130367f9e')
  assert.equal(HISTORY_LIVE_PREFLIGHT.bytes, 124996)
  assert.deepEqual(HISTORY_LIVE_PREFLIGHT.result, { groups: 16, reads: 52, identities: 2, lookupLegs: 3 })
  assert.equal(HISTORY_LIVE_MATERIAL.live, 'browser-35')
  assert.match(HISTORY_LIVE_MATERIAL.browser45, /^[0-9a-f]{64}$/)
  assert.deepEqual([...HISTORY_LIVE_MATERIAL.mounts], [177, 186])
  assert.deepEqual(HISTORY_LIVE_EXPECT, { visits: 19, held: 7, documents: 13, identities: 2, lookupLegs: 3,
    reloads: 6, resolved: 3, crossChannelLocked: 2 })
  assert.deepEqual(HISTORY_LIVE_PENDING, { events: 9, resolved: 3, slots: 24, reads: 27 })
  assert.ok(Object.isFrozen(HISTORY_LIVE_EXPECT) && Object.isFrozen(HISTORY_LIVE_PENDING))
  assert.ok(Object.isFrozen(HISTORY_LIVE_PREFLIGHT) && Object.isFrozen(HISTORY_LIVE_MATERIAL))
  assert.deepEqual(S1_INTENT_EXPECT, { checks: 54, history: 3, lookupLegs: 3 })
})

test('live 入口映射：两个支持入口不触发旧页面模式、旧交接与 S1 入口', () => {
  for (const option of HISTORY_LIVE_SUPPORTED_OPTIONS) {
    const flags = resolveHistoryPageOptions(option)
    assert.deepEqual([flags.historyLive, flags.historyPage, flags.historyPageCheck, flags.historyIntentCheck],
      [true, false, false, false], option)
    assert.deepEqual([flags.pageMode, flags.intents, flags.sealedReceipts, flags.sealedHandoff,
      flags.s1Page, flags.s1Live], [undefined, false, false, false, false, false], option)
  }
  for (const option of ['--sealed-history-page-check', '--sealed-history-intent-check']) {
    const flags = resolveHistoryPageOptions(option)
    assert.deepEqual([flags.historyPage, flags.historyLive], [true, false], option)
  }
})

test('live 批号闸门：只放行三位、无前导零且 >= 131 的新批', () => {
  for (const id of ['131', '132', '500', '999']) assert.equal(assertHistoryLiveBatch(id), id)
  for (const id of ['130', '129', '128', '127', '126', '107', '100', '99', '0131', '1310', 'abc', '',
    131, null, undefined]) {
    assert.throws(() => assertHistoryLiveBatch(id), /history live batch id/, String(id))
  }
})

test('130 预检判定：四项逐项等于固定期望，任何偏差一律拒', () => {
  const good = { groups: 16, reads: 52, identities: 2, lookupLegs: 3, hash: 'x' }
  assert.equal(assertHistoryLivePreflight(good), good)
  for (const [key, value] of [['groups', 15], ['groups', 17], ['reads', 51], ['reads', 53],
    ['identities', 1], ['identities', 3], ['lookupLegs', 2], ['lookupLegs', 4]]) {
    assert.throws(() => assertHistoryLivePreflight({ ...good, [key]: value }),
      /本批预检必须逐项等于固定期望/, key + '=' + value)
  }
  for (const key of ['groups', 'reads', 'identities', 'lookupLegs']) {
    const missing = { ...good }
    delete missing[key]
    assert.throws(() => assertHistoryLivePreflight(missing), /本批预检必须逐项等于固定期望/, 'missing ' + key)
  }
  for (const bad of [null, undefined, 'x', 7, []]) {
    assert.throws(() => assertHistoryLivePreflight(bad), /必须是对象/, String(bad))
  }
})

test('未决读取统计：九个事件、三个 resolved、八位读取位与二十七次读取', () => {
  assert.deepEqual(pendingReadTotals(pendingPipe()), { events: 9, resolved: 3, slots: 24, reads: 27 })
  assert.deepEqual(pendingReadTotals(Buffer.from(pendingPipe())),
    { events: 9, resolved: 3, slots: 24, reads: 27 })
  // 少一个事件即偏出固定形状。
  assert.deepEqual(pendingReadTotals(pendingPipe([
    reloadEvent(1), resolvedEvent(1), reloadEvent(1), resolvedEvent(2), reloadEvent(2),
    reloadEvent(3), resolvedEvent(3), reloadEvent(3),
  ])), { events: 8, resolved: 3, slots: 24, reads: 27 })
  // 读取位或读取次数变了都必须被统计抓到。
  assert.deepEqual(pendingReadTotals(pendingPipe([
    reloadEvent(1), resolvedEvent(1), reloadEvent(1), resolvedEvent(2), reloadEvent(2),
    reloadEvent(3), resolvedEvent(3, [1, 1, 1, 1, 1, 1, 1, 1]), reloadEvent(3), reloadEvent(3),
  ])), { events: 9, resolved: 3, slots: 24, reads: 26 })
  assert.throws(() => pendingReadTotals(pendingPipe([
    reloadEvent(1), resolvedEvent(1), reloadEvent(1), resolvedEvent(2), reloadEvent(2),
    reloadEvent(3), resolvedEvent(3, [1, 0, 1, 1, 1, 1, 1, 1]), reloadEvent(3), reloadEvent(3),
  ])), /读取计数必须为正整数/)
  const noReads = pendingLine({ point: 'resolved', seq: 3, client: 'C', channel: 'alipay', key: 'k',
    reviewId: 'r', operationId: 'o', sameDocument: true, cleared: true })
  assert.throws(() => pendingReadTotals(pendingPipe([
    reloadEvent(1), resolvedEvent(1), reloadEvent(1), resolvedEvent(2), reloadEvent(2),
    reloadEvent(3), noReads, reloadEvent(3), reloadEvent(3),
  ])), /resolved 事件必须带读取数组/)
})

test('live 复判：判定结果与读取统计都必须逐项等于固定形状', () => {
  const totals = { events: 9, resolved: 3, slots: 24, reads: 27 }
  const good = liveResult()
  assert.equal(assertHistoryLiveResult(good, totals), good)
  for (const key of Object.keys(HISTORY_LIVE_EXPECT)) {
    assert.throws(() => assertHistoryLiveResult({ ...good, [key]: HISTORY_LIVE_EXPECT[key] + 1 }, totals),
      /live 判定结果必须逐项等于固定期望/, key)
    const missing = { ...good }
    delete missing[key]
    assert.throws(() => assertHistoryLiveResult(missing, totals),
      /live 判定结果必须逐项等于固定期望/, 'missing ' + key)
  }
  for (const focus of ['absent', 'verify', 'elsewhere']) {
    assert.equal(assertHistoryLiveResult(liveResult({ rollbackFocus: focus }), totals).rollbackFocus, focus)
  }
  for (const focus of ['hint', 'verify2', '', null, undefined]) {
    assert.throws(() => assertHistoryLiveResult(liveResult({ rollbackFocus: focus }), totals),
      /回滚焦点必须来自已核集合/, String(focus))
  }
  for (const bad of [{ events: 8 }, { resolved: 2 }, { slots: 23 }, { reads: 26 }, { reads: 72 }, null, 'x']) {
    assert.throws(() => assertHistoryLiveResult(good, bad),
      /未决读取统计必须逐项等于固定期望|未决读取统计必须是对象/, JSON.stringify(bad))
  }
  for (const bad of [null, undefined, 'x', 7, []]) {
    assert.throws(() => assertHistoryLiveResult(bad, totals), /live 判定结果必须是对象/, String(bad))
  }
})

test('live 模块接线（源码核）：130 预检、browser-35 底料、封存派生件与 chromium 档',
  { skip: SKIP(liveSource) }, () => {
    for (const [needle, count] of [
      ['export const HISTORY_LIVE_INTENT_PLAN = intentPlan(HISTORY_LIVE_PREFLIGHT)', 1],
      ["tag: 'bpcheck141-', sha: '0f30b5b1974fe726ccf9dc4550aeccab2387552fd55c0734f22ef19b7d4ba2ce', bytes: 126103", 1],
      ["tag: 'bpcheck147-', sha: '43ffbda400a33a17ac73944919b7cc996aba4e3a72951a76c755907880b08914', bytes: 126103", 1],
      ['return checkPreflight(work, target, capturePreflights[target])', 1],
      ['return checkLive(bytes, target)', 1],
      ['initialGate: isCaptureTarget(identity)', 1],
      ['export function checkHistoryLivePreflight(work) {', 1],
      ['export function checkHistoryLive(bytes) {', 1],
      ['export function withHistoryLive(work, files, { intents = false } = {}) {', 1],
      ['\n  checkHistoryLivePreflight(work)\n', 1],
      ['const sources = profileInputs(work, HISTORY_LIVE_MATERIAL.live)', 1],
      ["delete sources['entry.sh']", 1],
      ["sources['slots.mjs'] = files['slots.mjs']", 1],
      ['adapt(sources, ledger, identity)', 1],
      ['plan: isCaptureTarget(identity) ? intentPlan(capturePreflights[identity]) : HISTORY_LIVE_INTENT_PLAN', 1],
      ['target: identity, stage: S1_STAGE_NAMES', 1],
      ["const result = checkIntentDetails(bytes, 'pre', target, S1_INTENT_EXPECT)", 1],
      ["const result = checkIntentDetails(bytes, 'live', target, S1_INTENT_EXPECT)", 1],
      ['assertHistoryLiveResult(result, pendingReadTotals(bytes))', 1],
      ['node /work/e48-tools/browser-watch.mjs chromium /work/e48-tools/e48-control-k11.mjs', 1],
      ['$3 = chromium && $4 = /work/e48-tools/e48-control-k11.mjs', 1],
      ['E48_PROBE="$dispatch" E48_PAGES="$dispatch"', 1],
      ['assertHistoryLivePreflight, assertHistoryLiveResult, assertHistoryLiveTabCalls, pendingReadTotals,', 1],
      ['assertHistoryLiveTabCalls(bytes)', 1],
    ]) {
      assert.equal(times(liveSource, needle), count, 'must appear exactly ' + count + ': ' + needle)
    }
    // 本入口不得借旧版本目录、旧预检或旧回执。
    for (const forbidden of ['bpcheck116', 'bpcheck119', 'source-109', 'source-114', 'source-116',
      'source-117', 'source-119', 'source-121', 'assembly-107', 'assembly-126', 'S1_ASSEMBLY_RECEIPT',
      'bplus-profile', 'browser-31', 'browser-30']) {
      assert.equal(times(liveSource, forbidden), 0, 'must not appear: ' + forbidden)
    }
  })

test('意图驱动：封存 live 分支只取本批内存原件，旧计划与旧分支逐字保留',
  { skip: SKIP(intentsSource) }, () => {
    for (const [needle, count] of [
      ['target = \'B107\', plan = OLD_PLAN, originals = null, stage = null, sealed = false, initialGate = false }) {', 1],
      ['if (originals !== null && !sealed) {', 1],
      ["  if (sealed) {\n    assert.equal(live, true, '封存派生件只用于 live 生成')", 1],
      ['    if (sealed) {\n      assert.deepEqual({ groups: result.groups, reads: result.reads,', 1],
      ["assert.equal(live, true, '封存派生件只用于 live 生成')", 1],
      ["assert.equal(plan.originals, null, '封存派生件不得读版本目录原件')", 1],
      ["assert.equal(plan.live, null, '封存派生件不得读版本目录运行期件')", 1],
      ["if (live && !sealed) read(root + plan.live + '/' + name, sha(script))", 1],
      ["'本批内存原件只用于预检生成'", 1],
      ["tag: 'bpcheck119-'", 1],
      ["originals: 'source-114'", 1],
      ["live: 'source-119'", 1],
    ]) {
      assert.equal(times(intentsSource, needle), count, 'must appear exactly ' + count + ': ' + needle)
    }
  })

test('持仓入口：HIST 目标、限定暂存名、不读旧 117/121/122，旧入口逐字保留',
  { skip: SKIP(positionSource) }, () => {
    for (const [needle, count] of [
      ["function rebind(script, target, name = 'B107', phase = 'e48-positions-b107') {", 1],
      ["const HISTORY_POSITION_STAGE = 'history-'", 1],
      ['export function withPositionSession(work,files) {', 1],
      ['export function withHistoryPositionSession(work, files, id = null) {', 1],
      ["read(root+'source-117/'+name,sha(files[name]))", 1],
      ["read(root+'source-121/'+name,sha(data))", 1],
      ['controlManifest(target)', 1],
      ["import { applyHistoryPositionStop, historyPositionStopBatch } from './history-position-stop.mjs'", 1],
      ['if (historyPositionStopBatch(id)) text = applyHistoryPositionStop(text)', 1],
      ["'e48-positions-hist'", 1],
      ["const staged = (capture ? 'capture-' : HISTORY_POSITION_STAGE) + name", 1],
      ["assert(!Object.hasOwn(files, staged), '派生件不得覆盖本批原工具: ' + staged)", 1],
      ['files[staged] = data', 1],
      ["'src=\"$E48_PAGES/' + staged + '\"'", 1],
    ]) {
      assert.equal(times(positionSource, needle), count, 'must appear exactly ' + count + ': ' + needle)
    }
    const at = positionSource.indexOf('export function withHistoryPositionSession(work, files, id = null) {')
    assert(at >= 0)
    const region = positionSource.slice(at)
    for (const forbidden of ['source-117', 'source-121', 'source-122', 'C84', 'B107']) {
      assert.equal(times(region, forbidden), 0, 'must not appear in the HIST position entry: ' + forbidden)
    }
  })

test('持仓审计与解码闸门：目标参数化，原 B107 缺省与原闸门语义保留',
  { skip: SKIP(positionAuditSource) && SKIP(verifySource) }, () => {
    if (positionAuditSource) {
      assert.equal(times(positionAuditSource, "export function checkPositions(bytes, target = 'B107') {"), 1)
      assert.equal(times(positionAuditSource, "import { controlManifest, decodeAssembly, verifyStop } from '../controller/verify.mjs'"), 1)
      assert.equal(times(positionAuditSource, "import { checkStopEvidenceLines } from './history-position-stop.mjs'"), 1)
      assert.equal(times(positionAuditSource, "!l.startsWith('E48_POSITION_STOP ')"), 1)
      assert.equal(times(positionAuditSource, "const capture = ['CAP323','CAP328','CAP331','CAP340'].includes(target) || isCaptureTarget(target)"), 1)
      assert.equal(times(positionAuditSource, "checkStopEvidenceLines(lines, target === 'HIST' || capture, verifyStop)"), 1)
      assert.equal(times(positionAuditSource, "assert.deepEqual(one('E48_PAGE_CONTROLLER'), { pid: stop.pid })"), 1)
      assert.equal(times(positionAuditSource, "decodeAssembly(bytes, target, 'positions')"), 1)
      assert.equal(times(positionAuditSource, 'controlManifest(target)'), 1)
      assert.equal(times(positionAuditSource, "decodeAssembly(bytes,'B107','positions')"), 0)
      assert.equal(times(positionAuditSource, "controlManifest('B107')"), 0)
    }
    if (verifySource) {
      assert.equal(times(verifySource,
        "assert(entry === 'boot' || (['CAP185','CAP242'].includes(target) && ['matrix','navigation'].includes(entry)) ||\n" +
        "    (['CAP331','CAP340'].includes(target) && entry === 'navigation') ||\n" +
        "    ((Object.hasOwn(builds, target) || target === 'B107' || target === HISTORY_CONTROL_TARGET || isCaptureTarget(target)) && entry === 'positions'))"), 1)
      assert.equal(times(verifySource,
        "assert(entry === 'boot' || (target === 'B107' && entry === 'positions'))"), 0)
    }
  })

test('主驱动接线：两个 live 入口各走本批交接一次，冗余页面入口继续拒绝',
  { skip: SKIP(checkSource) }, () => {
    for (const [needle, count] of [
      ['async function runHistoryLive(work, space, files, option, id) {', 1],
      ['const historyLiveSupported = historyLive && historyPageGate.HISTORY_LIVE_SUPPORTED_OPTIONS.includes(option)', 1],
      ['if (historyLive && !historyLiveSupported) historyPageGate.refuseHistoryLive(option)', 1],
      ['if (historyLiveSupported) historyPageGate.assertHistoryLiveBatch(id)', 1],
      ['if (historyLiveSupported) await runHistoryLive(work, space, files, option, id)', 1],
      ['if (sealedHistoryHandoff && !historyPage && !historyLiveSupported) {', 1],
      ["'--sealed-history-intents', '--sealed-history-position-session']", 1],
      ["live.withHistoryLive(work, files, { intents: option === '--sealed-history-intents' })", 1],
      ['withHistoryPositionSession(work, files, id)', 1],
      ['const sealedHistoryReceipts = option === HISTORY_RECEIPTS_OPTION || historyPage || historyLiveSupported', 1],
    ]) {
      assert.equal(times(checkSource, needle), count, 'must appear exactly ' + count + ': ' + needle)
    }
    // 本批交接三处互斥调用：非页面入口、页面入口与 live 入口各一处。
    assert.equal(times(checkSource, 'joinHistoryHandoff(work, space, files'), 3)
    assert.equal(times(checkSource, 'joinS1Handoff(work, space, files'), 2)
  })

test('页面模块：只导出共用 once / adapt，生成逻辑逐字不变', { skip: SKIP(pagesSource) }, () => {
  assert.equal(times(pagesSource, 'export function once(source, before, after) {'), 1)
  assert.equal(times(pagesSource, 'export function adapt(sources, ledger, identity) {'), 1)
  assert.equal(times(pagesSource, 'function withBatchPages(work, files, { intents, identity, ledger, toolNames, initialGate = false }) {'), 1)
  assert.equal(times(pagesSource,
    'node /work/e48-tools/browser-watch.mjs preflight /work/e48-tools/e48-control-k11.mjs'), 1)
})

// 普通页面读取（E48_TAB）：全部为合成行，只锁定逐次序列判定，不模拟任何真实页面运行。
const tabLine = calls => 'E48_TAB ' + JSON.stringify({ seq: 1, calls })
const tabPipe = (patch = {}) => HISTORY_LIVE_TAB_CALLS
  .map((row, index) => tabLine(patch[index] ? [...patch[index]] : [...row])).join('\n')
const tabPipeWithoutCalls = () => HISTORY_LIVE_TAB_CALLS
  .map((row, index) => index === 0 ? 'E48_TAB {"seq":1}' : tabLine([...row])).join('\n')

test('普通页面读取常量：已核 19 次 60 位 72 次序列固定', () => {
  assert.deepEqual(HISTORY_LIVE_TAB_CALLS.map(row => row.join('')).join(' '),
    '111 111 111 111 2111 222 111 111 111 111 2111 222 111 111 111 111 2111 222 111')
  assert.deepEqual(HISTORY_LIVE_TAB_TOTALS, { visits: 19, positions: 60, reads: 72 })
  const positions = HISTORY_LIVE_TAB_CALLS.reduce((n, row) => n + row.length, 0)
  const reads = HISTORY_LIVE_TAB_CALLS.reduce((n, row) => n + row.reduce((m, v) => m + v, 0), 0)
  assert.deepEqual({ visits: HISTORY_LIVE_TAB_CALLS.length, positions, reads },
    { ...HISTORY_LIVE_TAB_TOTALS })
  // 四个读取位只出现在三次 p===3 的访问上：第 5、11、17 次。
  assert.deepEqual(HISTORY_LIVE_TAB_CALLS.map((row, i) => row.length === 4 ? i + 1 : 0).filter(Boolean),
    [5, 11, 17])
  assert.ok(Object.isFrozen(HISTORY_LIVE_TAB_CALLS) && Object.isFrozen(HISTORY_LIVE_TAB_TOTALS))
})

test('普通页面读取：正例逐次放行，加一、减一、等和错位一律拒绝', () => {
  const good = tabPipe()
  assert.deepEqual(historyLiveTabCalls(good), HISTORY_LIVE_TAB_CALLS.map(row => [...row]))
  assert.deepEqual(assertHistoryLiveTabCalls(good), { visits: 19, positions: 60, reads: 72 })
  assert.deepEqual(assertHistoryLiveTabCalls(Buffer.from(good)), { visits: 19, positions: 60, reads: 72 })
  // E48_TAB_OFFLINE 不是普通页面访问行，不得计入。
  assert.deepEqual(assertHistoryLiveTabCalls(good + '\nE48_TAB_OFFLINE {"held":true}'),
    { visits: 19, positions: 60, reads: 72 })
  // 加一：第 1 次访问 111 -> 112，读取总数 72 -> 73。
  assert.throws(() => assertHistoryLiveTabCalls(tabPipe({ 0: [1, 1, 2] })),
    /第 1 次访问的逐次读取必须等于已核序列/)
  // 减一：第 6 次访问 222 -> 221，读取总数 72 -> 71。
  assert.throws(() => assertHistoryLiveTabCalls(tabPipe({ 5: [2, 2, 1] })),
    /第 6 次访问的逐次读取必须等于已核序列/)
  // 等和错位（同一访问内换序）：第 5 次访问 2111 -> 1112，位与总数都不变。
  assert.throws(() => assertHistoryLiveTabCalls(tabPipe({ 4: [1, 1, 1, 2] })),
    /第 5 次访问的逐次读取必须等于已核序列/)
  // 等和错位（同一访问内换值）：第 6 次访问 222 -> 321，位与总数都不变。
  assert.throws(() => assertHistoryLiveTabCalls(tabPipe({ 5: [3, 2, 1] })),
    /第 6 次访问的逐次读取必须等于已核序列/)
  // 等和错位（跨访问搬移）：第 5 次 2111 -> 2211、第 6 次 222 -> 122，总位与总数都不变。
  assert.throws(() => assertHistoryLiveTabCalls(tabPipe({ 4: [2, 2, 1, 1], 5: [1, 2, 2] })),
    /第 5 次访问的逐次读取必须等于已核序列/)
  // 读取位个数变化但总数不变：第 1 次访问 111 -> 3。
  assert.throws(() => assertHistoryLiveTabCalls(tabPipe({ 0: [3] })),
    /第 1 次访问的逐次读取必须等于已核序列/)
  // 访问次数变化。
  assert.throws(() => assertHistoryLiveTabCalls(good + '\n' + tabLine([1, 1, 1])),
    /普通页面访问次数必须等于已核 19 次/)
  assert.throws(() => assertHistoryLiveTabCalls(good.split('\n').slice(1).join('\n')),
    /普通页面访问次数必须等于已核 19 次/)
  // 缺读取数组。
  assert.throws(() => assertHistoryLiveTabCalls(tabPipeWithoutCalls()),
    /第 1 次访问必须带读取数组/)
})
