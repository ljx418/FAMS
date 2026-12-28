// HIST 持仓停止确认分型与成功证据的纯自测：全部为合成值，不模拟任何真实运行，
// 不触浏览器、不发信号、不读任何目录，也不声称任何真实批次通过。
import assert from 'node:assert/strict'
import test from 'node:test'
import {
  HISTORY_POSITION_STOP_MIN_BATCH, applyHistoryPositionStop, checkStopEvidenceLines,
  e48StopKit, historyPositionStopBatch,
} from './history-position-stop.mjs'

const kit = e48StopKit()
const newTrace = (mainPid = null, limit = 8) => ({ entries: [], limit, seq: 0, mainPid })

// 三处原语按真实缩进：probe 6/8，confirm 6/8/8/6，final 8/8。
const source = [
  '      const probe = createStopConfirmation({',
  '        portRows, processIdentity, groupMembers,',
  '        records: (side) => LIFECYCLE.records(side),',
  '        observe: (side) => LIFECYCLE.observe(side),',
  '        fence: () => LIFECYCLE.fence(lock),',
  '        boot: () => LIFECYCLE.boot,',
  '      })',
  '      const confirmation = await confirmPendingStop({',
  "        error, side: 'controller', port: PORT, expected: observed, recordsBefore,",
  '        budget: { timeoutMs, startedAt }, probe,',
  '      })',
  '        const final = await stopController()',
  '        assert(final.stopped)',
].join('\n')

const first = {
  stopped: true, mode: 'first-attempt', pid: 9001, verifiedBy: 'lifecycle.stop',
  lifecycleStopError: null, confirmation: null, extra: 'must-not-leak',
}
const restricted = {
  stopped: true, mode: 'restricted-confirmation', pid: 9002,
  verifiedBy: 'restricted-confirmation',
  lifecycleStopError: { code: 'SERVICE_STOP_PENDING',
    message: 'Stop identity could not be verified: controller' },
  confirmation: {
    mode: 'restricted-confirmation', confirmed: true, protocol: 'fams.c46.stop-confirmation.v2',
    side: 'controller', port: 4011, pid: 9002, pgid: 9002, budgetMs: 20000, observedMs: 12,
    originalError: { code: 'SERVICE_STOP_PENDING', cause: null, signalStarted: true,
      message: 'Stop identity could not be verified: controller', stack: 'Error: raw-stack' },
    checks: { fence: true, records: true, boot: true, members: 0, liveMembers: 0, ports: 0,
      pidState: 'Z', lifecycleObserve: null },
  },
}
const stopLine = value => 'E48_POSITION_STOP ' + JSON.stringify(value)

test('批号闸门：只对 >= 133 的三位新批加诊断，131/132 与旧批保持原样', () => {
  assert.equal(HISTORY_POSITION_STOP_MIN_BATCH, 133)
  assert.equal(historyPositionStopBatch('133'), true)
  assert.equal(historyPositionStopBatch('134'), true)
  assert.equal(historyPositionStopBatch('999'), true)
  for (const id of ['132', '131', '130', '129', '107', '99', '0133', '1330', 'abc', '',
    133, null, undefined]) {
    assert.equal(historyPositionStopBatch(id), false, String(id))
  }
})

test('改写：三处原语按真实缩进各恰好一处，mainPid 取 observed.info.pid，成功形态不合法直接拒绝', () => {
  const out = applyHistoryPositionStop(source)
  for (const [needle, count] of [
    ['processIdentity: e48StopIdentity, groupMembers,', 1],
    ['const e48StopIdentity = e48StopObserver(processIdentity, e48StopTrace)', 1],
    ['mainPid: e48StopPid(observed && observed.info ? observed.info.pid : null)', 1],
    ["error, side: 'controller', port: PORT, expected: observed, recordsBefore,", 1],
    ['budget: { timeoutMs, startedAt }, probe,', 1],
    ['await confirmPendingStop({', 1],
    ['throw refusal', 1],
    ["console.log('E48_POSITION_STOP_DIAG ' + JSON.stringify(e48StopClassify(refusal, e48StopTrace)))", 1],
    ["assert(e48StopFinal !== null, 'E48_POSITION_STOP: 成功形态不合法')", 1],
    ["console.log('E48_POSITION_STOP ' + JSON.stringify(e48StopFinal))", 1],
    ['assert(final.stopped)', 1],
    ['function e48StopKit() {', 1],
    ['records: (side) => LIFECYCLE.records(side),', 1],
    ['boot: () => LIFECYCLE.boot,', 1],
  ]) {
    assert.equal(out.split(needle).length - 1, count, 'must appear exactly ' + count + ': ' + needle)
  }
  // 不得悄悄漏掉 STOP：没有条件输出，投影不合法即拒绝。
  assert.equal(out.includes('if (e48StopFinal !== null)'), false)
  assert(out.indexOf('assert(final.stopped)') < out.indexOf("console.log('E48_POSITION_STOP '"))
  for (const [label, broken] of [
    ['缺 probe', source.replace('      const probe = createStopConfirmation({', '')],
    ['缺 confirm', source.replace('      const confirmation = await confirmPendingStop({', '')],
    ['缺 final', source.replace('        const final = await stopController()', '')],
    ['重复 final', source + '\n        const final = await stopController()\n        assert(final.stopped)'],
    ['每行多两格', source.split('\n').map(line => '  ' + line).join('\n')],
  ]) {
    assert.throws(() => applyHistoryPositionStop(broken), /派生驱动必须恰好含一处/, label)
  }
  assert.throws(() => applyHistoryPositionStop(7), /派生驱动必须是文本/)
})

test('观测：只调注入函数一次、参数原样转发、成功不记录', () => {
  const seen = []
  const trace = newTrace(1)
  const observed = kit.e48StopObserver((...args) => { seen.push(args); return { pid: 1, state: 'Z' } }, trace)
  assert.deepEqual(observed('a', 'b', 'c'), { pid: 1, state: 'Z' })
  assert.deepEqual(seen, [['a', 'b', 'c']])
  assert.deepEqual(trace.entries, [])
})

test('观测：同 PID 只留最近一条；主进程取自 mainPid，不信任参数 role', () => {
  const same = newTrace(111)
  const sameObserved = kit.e48StopObserver(() => null, same)
  sameObserved(111)
  sameObserved(111)
  assert.equal(same.entries.length, 1)
  assert.deepEqual(same.entries[0], { pid: 111, role: 'main', kind: 'null', code: null, seq: 2 })

  // 无关 PID 首先失败，随后才是主进程：角色仍按 mainPid 判定。
  const mixed = newTrace(111)
  const mixedObserved = kit.e48StopObserver(() => null, mixed)
  mixedObserved(222)
  mixedObserved(111)
  assert.deepEqual(mixed.entries.map(e => [e.pid, e.role, e.kind]),
    [[222, 'member', 'null'], [111, 'main', 'null']])

  // 参数里的 role 不可信：显式给 main 也必须按 mainPid 判为成员。
  const tagged = newTrace(111)
  const taggedObserved = kit.e48StopObserver(() => null, tagged)
  taggedObserved({ pid: 333, role: 'main' })
  assert.deepEqual([tagged.entries[0].pid, tagged.entries[0].role], [333, 'member'])

  // mainPid 未知时不得臆断。
  const unknown = newTrace(null)
  kit.e48StopObserver(() => null, unknown)(111)
  assert.equal(unknown.entries[0].role, 'unknown')
})

test('观测：空值记录 kind=null，异常记录白名单错误码并原错重抛', () => {
  const nullTrace = newTrace(7)
  assert.equal(kit.e48StopObserver(() => null, nullTrace)(7), null)
  assert.equal(kit.e48StopObserver(() => undefined, newTrace(7))(7), undefined)
  assert.deepEqual([nullTrace.entries[0].kind, nullTrace.entries[0].code], ['null', null])

  const errorTrace = newTrace(4242)
  const boom = Object.assign(new Error('raw message must not leak'), { code: 'ESRCH' })
  const thrower = kit.e48StopObserver(() => { throw boom }, errorTrace)
  assert.throws(() => thrower(4242), thrown => thrown === boom)
  assert.deepEqual([errorTrace.entries[0].kind, errorTrace.entries[0].code], ['error', 'ESRCH'])

  const oddTrace = newTrace(4243)
  const odd = kit.e48StopObserver(() => { throw Object.assign(new Error('x'), { code: 'EWEIRD' }) }, oddTrace)
  assert.throws(() => odd(4243))
  assert.equal(oddTrace.entries[0].code, null, '非白名单错误码不得输出')
})

test('观测有界：超限的新 pid 不再新增，已有 pid 仍更新为最近一条', () => {
  const trace = newTrace(1, 2)
  const observed = kit.e48StopObserver(() => null, trace)
  for (const pid of [1, 2, 3, 4]) observed(pid)
  assert.deepEqual(trace.entries.map(e => e.pid), [1, 2])
  observed(1)
  assert.equal(trace.entries.length, 2)
  assert.equal(trace.entries[0].pid, 1)
  // 前四次只有 1、2 被记录（各一次），第五次更新 pid 1，故 seq 为 3。
  assert.equal(trace.entries[0].seq, 3)
})

test('拒绝分型：读 detail.state，只出安全技术分类，不带原错、argv 与原始消息', () => {
  const trace = newTrace(111)
  const observed = kit.e48StopObserver(pid => {
    if (pid === 555) throw Object.assign(new Error('secret argv --token=abc'), { code: 'EACCES' })
    return null
  }, trace)
  observed(999)
  assert.throws(() => observed(555))
  assert.deepEqual(trace.entries.map(e => [e.pid, e.role, e.kind]),
    [[999, 'member', 'null'], [555, 'member', 'error']])
  const refusal = {
    reason: 'member-identity-unreadable',
    detail: { where: 'scan.members', pid: 555, state: 'Z' },
    state: 'TOP-LEVEL-MUST-NOT-WIN',
    message: 'secret argv --token=abc',
    argv: ['--token=abc'],
    stack: 'Error: secret',
  }
  const row = kit.e48StopClassify(refusal, trace)
  assert.deepEqual(row, { reason: 'member-identity-unreadable', where: 'scan.members', state: 'Z',
    pid: 555, role: 'member', kind: 'error', code: 'EACCES' })
  assert.deepEqual(Object.keys(row).sort(), ['code', 'kind', 'pid', 'reason', 'role', 'state', 'where'])
  assert.equal(JSON.stringify(row).includes('secret'), false)
  assert.equal(JSON.stringify(row).includes('TOP-LEVEL'), false)
  // detail.state 缺失时不得回落顶层 state。
  assert.equal(kit.e48StopClassify({ reason: 'r', detail: { where: 'w', pid: 555 }, state: 'Z' }, trace).state,
    'UNLISTED')
  // 非安全形状一律 UNLISTED，绝不回落成原文。
  // pid 111 在本夹具中从未被观测：没有匹配记录，必须是 none，不得臆断为 null。
  const unsafe = kit.e48StopClassify({ reason: 'raw message with spaces',
    detail: { where: '/work/path', pid: 111, state: 'Z' } }, trace)
  assert.deepEqual([unsafe.reason, unsafe.where, unsafe.kind, unsafe.code],
    ['UNLISTED', 'UNLISTED', 'none', null])
  assert.equal(unsafe.role, 'unknown')
  assert.equal(JSON.stringify(unsafe).includes('raw message'), false)
  assert.equal(JSON.stringify(unsafe).includes('/work/path'), false)
  // pid 999 有空观测记录：最近一次空必须被匹配出来。
  const nullRow = kit.e48StopClassify({ reason: 'r', detail: { where: 'w', pid: 999, state: 'Z' } }, trace)
  assert.deepEqual([nullRow.pid, nullRow.role, nullRow.kind, nullRow.code],
    [999, 'member', 'null', null])
  assert.deepEqual(kit.e48StopClassify(null, trace).kind, 'none')
})

test('成功证据投影：只允许 verifyStop 支持的两种形态，原始异常字段不输出', () => {
  assert.deepEqual(kit.e48StopProjection(first), {
    stopped: true, mode: 'first-attempt', pid: 9001, verifiedBy: 'lifecycle.stop',
    lifecycleStopError: null, confirmation: null,
  })
  const projected = kit.e48StopProjection(restricted)
  assert.equal(projected.pid, 9002)
  assert.deepEqual(projected.lifecycleStopError,
    { code: 'SERVICE_STOP_PENDING', message: 'Stop identity could not be verified: controller' })
  assert.deepEqual(projected.confirmation.originalError, { code: 'SERVICE_STOP_PENDING', cause: null,
    signalStarted: true, message: 'Stop identity could not be verified: controller' })
  assert.deepEqual(projected.confirmation.checks, { fence: true, records: true, boot: true,
    members: 0, liveMembers: 0, ports: 0, pidState: 'Z', lifecycleObserve: null })
  const text = JSON.stringify(projected)
  assert.equal(text.includes('stack'), false)
  assert.equal(text.includes('raw-stack'), false)
  assert.equal(JSON.stringify(kit.e48StopProjection(first)).includes('must-not-leak'), false)
})

test('缺或伪成功：投影返回 null，注入点据此直接拒绝而非漏掉 STOP', () => {
  const base = restricted.confirmation
  const cases = [
    ['null', null], ['undefined', undefined], ['text', 'x'], ['number', 7], ['array', []],
    ['empty', {}], ['not-stopped', { ...first, stopped: false }],
    ['no-pid', { stopped: true }], ['zero-pid', { ...first, pid: 0 }],
    ['float-pid', { ...first, pid: 1.5 }], ['text-pid', { ...first, pid: '9001' }],
    ['unknown-mode', { ...first, mode: 'other' }], ['wrong-verifiedBy', { ...first, verifiedBy: 'x' }],
    ['stop-error', { ...first, lifecycleStopError: { code: 'x' } }],
    ['fake-confirmation', { ...first, confirmation: {} }],
    ['raw-message', { ...restricted, confirmation: { ...base,
      originalError: { ...base.originalError, message: 'raw text' } } }],
    ['raw-cause', { ...restricted, confirmation: { ...base,
      originalError: { ...base.originalError, cause: new Error('raw') } } }],
    ['members', { ...restricted, confirmation: { ...base,
      checks: { ...base.checks, members: 1 } } }],
    ['pid-mismatch', { ...restricted, confirmation: { ...base, pid: 1 } }],
    ['protocol', { ...restricted, confirmation: { ...base, protocol: 'other' } }],
    ['observedMs', { ...restricted, confirmation: { ...base, observedMs: 20000 } }],
  ]
  for (const [label, value] of cases) {
    assert.equal(kit.e48StopProjection(value), null, label)
  }
})

test('成功证据复判：唯一、无失败、无诊断并存、顺序与正整数 pid，且实际调用注入的 verifyStop', () => {
  const good = [
    'E48_OBSERVATION {"seq":1}',
    'E48_OBSERVATION {"seq":2}',
    stopLine(kit.e48StopProjection(first)),
    'E48_POSITION_EXIT {"stopped":true}',
  ]
  let verified = null
  const stop = checkStopEvidenceLines(good, true, value => { verified = value })
  assert.equal(verified, stop)
  assert.equal(stop.pid, 9001)

  const bare = ['E48_OBSERVATION {}', 'E48_POSITION_EXIT {}']
  assert.equal(checkStopEvidenceLines(bare, false, null), null)
  assert.throws(() => checkStopEvidenceLines(bare, true, null), /成功证据缺失/)
  // 诊断行不是成功证据。
  assert.equal(checkStopEvidenceLines(['E48_OBSERVATION {}',
    'E48_POSITION_STOP_DIAG {"reason":"x"}', 'E48_POSITION_EXIT {}'], false, null), null)
  // 诊断与成功证据不得并存。
  assert.throws(() => checkStopEvidenceLines(['E48_OBSERVATION {}',
    'E48_POSITION_STOP_DIAG {"reason":"x"}', stopLine(first), 'E48_POSITION_EXIT {}'], true, null),
    /不得与诊断并存/)
  assert.throws(() => checkStopEvidenceLines(['E48_OBSERVATION {}', stopLine(first),
    stopLine(first), 'E48_POSITION_EXIT {}'], true, null), /成功证据必须唯一/)
  assert.throws(() => checkStopEvidenceLines(['E48_OBSERVATION {}', 'E48_POSITION_FAILURE raw',
    stopLine(first), 'E48_POSITION_EXIT {}'], true, null), /不得与失败并存/)
  assert.throws(() => checkStopEvidenceLines([stopLine(first), 'E48_OBSERVATION {}',
    'E48_POSITION_EXIT {}'], true, null), /最后一次观察之后/)
  assert.throws(() => checkStopEvidenceLines(['E48_OBSERVATION {}', 'E48_POSITION_EXIT {}',
    stopLine(first)], true, null), /最后一次观察之后/)
  assert.throws(() => checkStopEvidenceLines(['E48_OBSERVATION {}', stopLine(first)], true, null),
    /先于 EXIT/)
  assert.throws(() => checkStopEvidenceLines(['E48_OBSERVATION {}',
    'E48_POSITION_STOP {"stopped":true,"mode":"first-attempt","pid":0}',
    'E48_POSITION_EXIT {}'], true, null), /pid 必须为正整数/)
  assert.throws(() => checkStopEvidenceLines('x', false, null), /证据行必须是数组/)
})
