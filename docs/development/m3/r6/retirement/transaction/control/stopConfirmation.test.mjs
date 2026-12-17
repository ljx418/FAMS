// 包 C · 受限停止确认 v2 的确定性单测（仓库形态可直接跑：node --test <本文件>）
// 无真实进程、无定时器、无网络：全部事实由 probe 注入，时钟由测试推进。
// 含验收退回的四个误接纳负例：越界等待、活成员身份不可读、停止记录非本轮产生、被包裹的 cause。
import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import { confirmPendingStop, stopConfirmationProtocol } from './stopConfirmation.mjs'

const INFO = {
  pid: 269, uid: 0, startTime: '21971326', pgid: 269, cwd: '/work/C/app', exe: '/usr/bin/node',
  command: ['/usr/bin/node', 'scripts/fams-service-controller.mjs'],
}
const BOOT = { bootId: '8dcac1fc-df95-4e44-b51e-b0b328b934ae', network: 'net:[4026532230]' }
const EXPECTED = { info: INFO, members: [INFO], listeners: [] }
const IDENTITY_BYTES = JSON.stringify({ schemaVersion: 'fams.lifecycle.coordination.v1', side: 'controller',
  boot: BOOT, process: INFO, port: 4011 })
const STOPPING_BYTES = JSON.stringify({ schemaVersion: 'fams.lifecycle.coordination.v1', side: 'controller',
  boot: BOOT, process: INFO, port: 4011 })
const RECORDS_BEFORE = { pid: { bytes: '269\n' }, identity: { bytes: IDENTITY_BYTES }, stopping: null }
const pendingError = (extra = {}) => Object.assign(new Error('Previous SIGTERM is unconfirmed: controller'),
  { code: 'SERVICE_STOP_PENDING' }, extra)

function world(overrides = {}) {
  const state = {
    ports: [{ local: '0100007F:0FAB', inode: '1' }],
    members: [INFO],
    scan: [{ pid: 269, state: 'R', identity: INFO }],
    pidState: 'R',
    records: { pid: { bytes: '269\n' }, identity: { bytes: IDENTITY_BYTES }, stopping: { bytes: STOPPING_BYTES } },
    observe: null,
    fenceError: null,
    boot: BOOT,
    ...overrides,
  }
  const probe = {
    portRows: () => state.ports,
    groupMembers: () => state.members,
    scanGroup: () => state.scan,
    pidState: () => state.pidState,
    records: () => state.records,
    observe: () => state.observe,
    fence: () => { if (state.fenceError) throw state.fenceError },
    boot: () => state.boot,
  }
  return { state, probe }
}

function makeClock() {
  let time = 1000
  return { now: () => time, sleep: async ms => { time += ms }, at: () => time }
}

async function run({ error = pendingError(), expected = EXPECTED, recordsBefore = RECORDS_BEFORE, budget, probe, clock, pollMs } = {}) {
  const time = makeClock()
  try {
    const result = await confirmPendingStop({
      error, side: 'controller', port: 4011, expected, recordsBefore,
      budget: budget ?? { timeoutMs: 20000, startedAt: time.now() },
      probe, clock: clock ?? { now: time.now, sleep: time.sleep }, pollMs,
    })
    return { result, thrown: null, time }
  } catch (thrown) { return { result: null, thrown, time } }
}

function assertRefused(thrown, reason, originalError) {
  assert.ok(thrown, '必须抛出，不得静默通过')
  assert.equal(thrown.code, 'STOP_CONFIRMATION_REFUSED')
  assert.equal(thrown.reason, reason, '实际拒绝原因：' + thrown.reason)
  if (originalError) assert.equal(thrown.originalError, originalError, '必须保留原错对象')
}

// ---------- 成功（严格情形） ----------

test('成功：最终确认失败 + 同代有效 + 端口/成员/PID/observe 共同确认无进程', async () => {
  const { state, probe } = world()
  const time = makeClock()
  let sleeps = 0
  const sleep = async ms => {
    sleeps += 1
    await time.sleep(ms)
    if (sleeps === 2) {
      state.ports = []
      state.members = []
      state.scan = [{ pid: 269, state: 'Z', identity: null }]
      state.pidState = 'Z'
    }
  }
  const { result, thrown } = await run({ probe, clock: { now: time.now, sleep } })
  assert.equal(thrown, null)
  assert.equal(result.protocol, stopConfirmationProtocol)
  assert.equal(result.confirmed, true)
  assert.equal(result.mode, 'restricted-confirmation')
  assert.equal(result.originalError.code, 'SERVICE_STOP_PENDING')
  assert.equal(result.originalError.message, 'Previous SIGTERM is unconfirmed: controller')
  assert.equal(result.originalError.cause, null)
  assert.deepEqual(result.checks, { fence: true, records: true, boot: true, members: 0, liveMembers: 0, ports: 0, pidState: 'Z', lifecycleObserve: null })
  assert.ok(result.observedMs <= result.budgetMs, '确认必须在原总时限内')
})

test('成功：进程完全消失（无 /proc 条目）', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null })
  const { result, thrown } = await run({ probe })
  assert.equal(thrown, null)
  assert.equal(result.checks.pidState, null)
  assert.equal(result.confirmed, true)
})

test('成功：允许“Stop identity could not be verified”这一最终确认失败', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: 'Z' })
  const error = Object.assign(new Error('Stop identity could not be verified: controller'), { code: 'SERVICE_STOP_PENDING' })
  const { result, thrown } = await run({ error, probe })
  assert.equal(thrown, null)
  assert.equal(result.confirmed, true)
})

// ---------- 验收退回的四个误接纳 ----------

test('负例①：原预算 10ms，首次 ports 非空、50ms 后消失，也不得接纳（等待不得越界）', async () => {
  const { state, probe } = world()
  const time = makeClock()
  const sleep = async ms => {
    await time.sleep(ms)
    state.ports = []
    state.members = []
    state.scan = []
    state.pidState = null
  }
  const { result, thrown } = await run({
    probe, budget: { timeoutMs: 10, startedAt: time.now() }, clock: { now: time.now, sleep },
  })
  assert.equal(result, null, '不得接纳')
  assertRefused(thrown, 'budget_exhausted')
  assert.ok(time.at() - 1000 <= 10, '不得越过原截止')
})

test('负例②：已知 pid、R 态但身份不可读，其余结果为空，也不得接纳', async () => {
  const { probe } = world({ ports: [], members: [], scan: [{ pid: 269, state: 'R', identity: null }], pidState: null })
  const { result, thrown } = await run({ probe })
  assert.equal(result, null, '不得接纳')
  assertRefused(thrown, 'live_member_identity_unreadable')
})

test('负例③：recordsBefore.stopping 已存在（停止记录非本轮产生），不得接纳', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null })
  const { result, thrown } = await run({ probe, recordsBefore: { ...RECORDS_BEFORE, stopping: { bytes: STOPPING_BYTES } } })
  assert.equal(result, null, '不得接纳')
  assertRefused(thrown, 'stopping_record_not_fresh')
})

test('负例④：SERVICE_STOP_PENDING 包裹 UNKNOWN_GROUP_MEMBER cause，不得接纳', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null })
  const cause = Object.assign(new Error('UNKNOWN_GROUP_MEMBER'), { code: 'ERR_ASSERTION' })
  const error = Object.assign(new Error('SIGTERM exit or identity is unconfirmed: controller'),
    { code: 'SERVICE_STOP_PENDING', cause })
  const { result, thrown } = await run({ error, probe })
  assert.equal(result, null, '不得接纳')
  assertRefused(thrown, 'wrapped_cause_present', error)
  assert.equal(thrown.detail.cause.message, 'UNKNOWN_GROUP_MEMBER')
})

// ---------- 其余拒绝边界 ----------

test('拒绝：非 SERVICE_STOP_PENDING', async () => {
  const { probe } = world()
  const error = Object.assign(new Error('Unknown process, PID record or listener: controller'), { code: 'WAIT_QUIESCENCE' })
  const { thrown } = await run({ error, probe })
  assertRefused(thrown, 'not_service_stop_pending', error)
})

test('拒绝：被包裹的身份冲突 cause', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null })
  const error = Object.assign(new Error('SIGTERM exit or identity is unconfirmed: controller'),
    { code: 'SERVICE_STOP_PENDING', cause: Object.assign(new Error('PROCESS_IDENTITY_CONFLICT:cwd'), { code: 'ERR_ASSERTION' }) })
  const { thrown } = await run({ error, probe })
  assertRefused(thrown, 'wrapped_cause_present', error)
})

test('拒绝：被包裹的停止超时 cause', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null })
  const error = Object.assign(new Error('SIGTERM exit or identity is unconfirmed: controller'),
    { code: 'SERVICE_STOP_PENDING', cause: new Error('FRONTEND_STOP_NOT_CONFIRMED') })
  const { thrown } = await run({ error, probe })
  assertRefused(thrown, 'wrapped_cause_present', error)
})

test('拒绝：本轮 SIGTERM 并未发出', async () => {
  const { probe } = world()
  const error = pendingError({ signalStarted: false })
  const { thrown } = await run({ error, probe })
  assertRefused(thrown, 'signal_not_sent', error)
})

test('拒绝：未知失败消息（不得仅凭 code）', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null })
  const error = Object.assign(new Error('some other lifecycle failure: controller'), { code: 'SERVICE_STOP_PENDING' })
  const { thrown } = await run({ error, probe })
  assertRefused(thrown, 'unrecognised_stop_failure', error)
})

test('拒绝：停止记录缺失', async () => {
  const { probe } = world({ records: { pid: { bytes: '269\n' }, identity: { bytes: IDENTITY_BYTES }, stopping: null } })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'stopping_record_missing')
})

test('拒绝：停止记录与原代际不一致', async () => {
  const drifted = JSON.stringify({ schemaVersion: 'fams.lifecycle.coordination.v1', side: 'controller',
    boot: BOOT, process: { ...INFO, startTime: '99999999' }, port: 4011 })
  const { probe } = world({ records: { pid: { bytes: '269\n' }, identity: { bytes: IDENTITY_BYTES }, stopping: { bytes: drifted } } })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'stopping_record_mismatch')
})

test('拒绝：停止记录与身份记录的 boot 不一致', async () => {
  const other = JSON.stringify({ schemaVersion: 'fams.lifecycle.coordination.v1', side: 'controller',
    boot: { bootId: 'other', network: 'net:[1]' }, process: INFO, port: 4011 })
  const { probe } = world({ records: { pid: { bytes: '269\n' }, identity: { bytes: IDENTITY_BYTES }, stopping: { bytes: other } } })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'boot_mismatch')
})

test('拒绝：当前 boot 与身份记录不一致', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null, boot: { bootId: 'drifted', network: 'net:[2]' } })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'boot_mismatch')
})

test('拒绝：PID 记录漂移', async () => {
  const { probe } = world({ records: { pid: { bytes: '270\n' }, identity: { bytes: IDENTITY_BYTES }, stopping: { bytes: STOPPING_BYTES } } })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'pid_record_drift')
})

test('拒绝：身份记录漂移', async () => {
  const { probe } = world({ records: { pid: { bytes: '269\n' }, identity: { bytes: IDENTITY_BYTES + ' ' }, stopping: { bytes: STOPPING_BYTES } } })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'identity_record_drift')
})

test('拒绝：身份记录内容与原代际不一致', async () => {
  const identity = JSON.stringify({ schemaVersion: 'fams.lifecycle.coordination.v1', side: 'controller',
    boot: BOOT, process: { ...INFO, cwd: '/elsewhere' }, port: 4011 })
  const { probe } = world({ records: { pid: { bytes: '269\n' }, identity: { bytes: identity }, stopping: { bytes: STOPPING_BYTES } } })
  const { thrown } = await run({ probe, recordsBefore: { pid: { bytes: '269\n' }, identity: { bytes: identity }, stopping: null } })
  assertRefused(thrown, 'identity_record_invalid')
})

test('拒绝：缺少身份记录', async () => {
  const { probe } = world({ records: { pid: { bytes: '269\n' }, identity: null, stopping: { bytes: STOPPING_BYTES } } })
  const { thrown } = await run({ probe, recordsBefore: { pid: { bytes: '269\n' }, identity: null, stopping: null } })
  assertRefused(thrown, 'identity_record_missing')
})

test('拒绝：缺少 recordsBefore 快照', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: null })
  const { thrown } = await run({ probe, recordsBefore: null })
  assertRefused(thrown, 'records_before_missing')
})

test('拒绝：进程组出现未知成员', async () => {
  const { probe } = world({ scan: [{ pid: 269, state: 'R', identity: INFO }, { pid: 999, state: 'R', identity: { ...INFO, pid: 999 } }] })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'unknown_group_member')
})

test('拒绝：观察期间出现未知成员', async () => {
  const { state, probe } = world()
  const time = makeClock()
  const sleep = async ms => {
    await time.sleep(ms)
    state.scan = [{ pid: 269, state: 'R', identity: INFO }, { pid: 4242, state: 'R', identity: null }]
  }
  const { thrown } = await run({ probe, clock: { now: time.now, sleep } })
  assertRefused(thrown, 'unknown_group_member')
})

test('拒绝：活成员身份冲突', async () => {
  const { probe } = world({ scan: [{ pid: 269, state: 'R', identity: { ...INFO, command: ['/usr/bin/node', 'other.mjs'] } }] })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'group_member_identity_drift')
})

test('拒绝：生命周期锁丢失', async () => {
  const { probe } = world({ fenceError: Object.assign(new Error('lock not held'), { code: 'LIFECYCLE_LOCK_LOST' }) })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'lock_lost')
})

test('拒绝：原 lifecycle.observe 仍观察到该服务', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: 'Z', observe: EXPECTED })
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'lifecycle_still_observes')
})

test('拒绝：原 lifecycle.observe 自身报错', async () => {
  const { probe } = world({ ports: [], members: [], scan: [], pidState: 'Z' })
  probe.observe = () => { throw Object.assign(new Error('Unknown process, PID record or listener: controller'), { code: 'WAIT_QUIESCENCE' }) }
  const { thrown } = await run({ probe })
  assertRefused(thrown, 'lifecycle_observe_failed')
})

test('拒绝：有效活成员始终不退出 → 超时抛出（不得延长时限）', async () => {
  const { probe } = world()
  const time = makeClock()
  const { thrown } = await run({ probe, budget: { timeoutMs: 200, startedAt: time.now() }, clock: { now: time.now, sleep: time.sleep } })
  assertRefused(thrown, 'budget_exhausted')
  assert.equal(thrown.detail.where, 'wait')
  assert.equal(thrown.detail.liveMembers, 1)
})

test('拒绝：进入时原总时限已耗尽', async () => {
  const { probe } = world()
  const { thrown } = await run({ probe, budget: { timeoutMs: 0, startedAt: 1000 } })
  assertRefused(thrown, 'budget_exhausted')
  assert.equal(thrown.detail.where, 'entry')
})

test('拒绝：原代际预期不是自有进程组', async () => {
  const { probe } = world()
  const { thrown } = await run({ probe, expected: { info: { ...INFO, pgid: 1 }, members: [INFO], listeners: [] } })
  assertRefused(thrown, 'generation_invalid')
})

test('拒绝：预期成员组不含主进程', async () => {
  const { probe } = world()
  const { thrown } = await run({ probe, expected: { info: INFO, members: [{ ...INFO, pid: 300 }], listeners: [] } })
  assertRefused(thrown, 'lead_not_pinned')
})

test('受限确认全过程不得再发任何信号', () => {
  const source = fs.readFileSync(fileURLToPath(new URL('./stopConfirmation.mjs', import.meta.url)), 'utf8')
  assert.equal(source.includes('process.kill'), false, '模块不得发信号')
  assert.equal(/\.kill\(/.test(source), false, '模块不得调用任何 kill')
})
