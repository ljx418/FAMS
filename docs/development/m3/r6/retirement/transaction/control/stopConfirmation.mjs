// 包 C · 受限停止确认 v2（供后续 E/F 直接复用同一实现，不得各自重写）
//
// 只在“同一已发 SIGTERM 的最终确认失败”这一严格情形下，于**原总时限内**、**不再发任何信号**地继续观察，
// 并要求端口、进程组成员、PID 与原 lifecycle.observe 四者同时确认退出。
// 拒绝优先：任何其他错误、被包裹的 cause、信号未发出、未知/失配的消息、记录非本轮产生、代际或 boot 失效、
// 活成员身份不可读或冲突、未知组成员、失锁、漂移、越界等待与超时，一律抛出并保留原错。
//
// 纯策略模块：全部外部事实由 probe 注入，可在仓库形态下做确定性单测（无进程、无定时器）。
import fs from 'node:fs'

export const stopConfirmationProtocol = 'fams.c46.stop-confirmation.v2'

const PINNED_KEYS = ['pid', 'uid', 'startTime', 'pgid', 'cwd', 'exe', 'command']
const sameValue = (left, right) => JSON.stringify(left) === JSON.stringify(right)
const sameGeneration = (left, right) => Boolean(left && right) &&
  PINNED_KEYS.every(key => sameValue(left[key], right[key]))
const validBoot = boot => Boolean(boot) && typeof boot.bootId === 'string' && boot.bootId.length > 0 &&
  typeof boot.network === 'string' && boot.network.length > 0
// boot 身份按语义字段比较（bootId + network），不受序列化键序影响
const sameBoot = (left, right) => validBoot(left) && validBoot(right) &&
  left.bootId === right.bootId && left.network === right.network
// 仅接受生命周期“最终确认”阶段的两种无 cause 失败；其余（含被包裹的 cause）一律拒绝
const finalVerificationPatterns = side => [
  new RegExp('^Previous SIGTERM is unconfirmed: ' + side + '$'),
  new RegExp('^Stop identity could not be verified: ' + side + '$'),
]

// 真实探针适配：只读观测，不新增写操作、不发信号
export function createStopConfirmation({ portRows, processIdentity, groupMembers, records, observe, fence, boot }) {
  const rawState = pid => {
    try {
      const stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8')
      return stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/\s+/)[0]
    } catch (error) {
      if (error.code === 'ENOENT' || error.code === 'ESRCH') return null
      throw error
    }
  }
  // 原始进程组扫描：保留僵尸与身份不可读的成员（groupMembers 会把它们过滤掉，不能单独用于判定）
  const scanGroup = pgid => {
    const entries = []
    for (const name of fs.readdirSync('/proc')) {
      if (!/^\d+$/.test(name)) continue
      const pid = Number(name)
      let stat = null
      try { stat = fs.readFileSync('/proc/' + pid + '/stat', 'utf8') }
      catch (error) { if (error.code === 'ENOENT' || error.code === 'ESRCH') continue; throw error }
      const fields = stat.slice(stat.lastIndexOf(') ') + 2).trim().split(/\s+/)
      if (Number(fields[2]) !== pgid) continue
      let identity = null
      try { identity = processIdentity(pid) } catch { identity = null }
      entries.push({ pid, state: fields[0], identity })
    }
    return entries.sort((left, right) => left.pid - right.pid)
  }
  return { portRows, processIdentity, groupMembers, records, observe, fence, boot, scanGroup, pidState: rawState }
}

export async function confirmPendingStop({ error, side, port, expected, recordsBefore, budget, probe, clock = {}, pollMs = 50 }) {
  const now = clock.now ?? Date.now
  const sleep = clock.sleep ?? (ms => new Promise(resolve => setTimeout(resolve, ms)))
  const describe = value => ({ code: value?.code ?? null, message: String(value?.message ?? value).slice(0, 200) })
  const refused = (reason, detail = {}) => {
    const failure = new Error('stop confirmation refused (' + reason + '): ' + (error?.code ?? 'unknown') + ' ' +
      String(error?.message ?? '').slice(0, 200))
    failure.code = 'STOP_CONFIRMATION_REFUSED'
    failure.reason = reason
    failure.originalError = error
    failure.detail = detail
    throw failure
  }

  // —— A. 原错形态：不得仅凭 code ——
  if (typeof side !== 'string' || !/^[a-z]+$/.test(side)) refused('side_invalid', { side: String(side) })
  if (error?.code !== 'SERVICE_STOP_PENDING') refused('not_service_stop_pending')
  if (error.cause !== undefined && error.cause !== null) refused('wrapped_cause_present', { cause: describe(error.cause) })
  if (error.signalStarted === false) refused('signal_not_sent')
  if (!finalVerificationPatterns(side).some(pattern => pattern.test(String(error.message ?? '')))) {
    refused('unrecognised_stop_failure', { message: String(error.message ?? '').slice(0, 200) })
  }

  // —— B. 原代际预期必须有效且自有进程组 ——
  const info = expected?.info
  if (!info || !Number.isSafeInteger(info.pid) || info.pgid !== info.pid || !Array.isArray(info.command)) {
    refused('generation_invalid', { info: info ?? null })
  }
  if (!Array.isArray(expected.members) || expected.members.length === 0) refused('expected_members_invalid')
  const pinned = new Map()
  for (const member of expected.members) {
    if (!member || !Number.isSafeInteger(member.pid) || member.pgid !== info.pgid) {
      refused('expected_members_invalid', { member: member ?? null })
    }
    pinned.set(member.pid, member)
  }
  if (!pinned.has(info.pid)) refused('lead_not_pinned')

  // —— C. 原总时限：进入、每次观察后、返回前都必须仍在截止内；等待不得越界 ——
  const startedAt = budget?.startedAt ?? now()
  const deadline = startedAt + (budget?.timeoutMs ?? 0)
  const withinDeadline = where => {
    const current = now()
    if (!(current < deadline)) refused('budget_exhausted', { where, deadline, now: current })
    return current
  }
  withinDeadline('entry')

  // —— D. 锁 ——
  const checkFence = where => {
    try { probe.fence() }
    catch (fenceError) { refused('lock_lost', { where, fenceError: describe(fenceError) }) }
  }

  // —— E. 记录：停止记录必须本轮产生；PID/身份记录不得漂移；实际身份与 boot 必须有效且同代 ——
  if (!recordsBefore || typeof recordsBefore !== 'object') refused('records_before_missing')
  const checkRecords = where => {
    if (recordsBefore.stopping !== undefined && recordsBefore.stopping !== null) refused('stopping_record_not_fresh', { where })
    const current = probe.records(side)
    if ((current.pid?.bytes ?? null) !== (recordsBefore.pid?.bytes ?? null)) refused('pid_record_drift', { where })
    if ((current.identity?.bytes ?? null) !== (recordsBefore.identity?.bytes ?? null)) refused('identity_record_drift', { where })
    if (!current.pid || !current.identity) refused('identity_record_missing', { where })
    if (Number(String(current.pid.bytes).trim()) !== info.pid) refused('pid_record_mismatch', { where })
    let identity = null
    try { identity = JSON.parse(current.identity.bytes) } catch { refused('identity_record_unreadable', { where }) }
    if (identity.side !== side || identity.port !== port || !sameGeneration(identity.process, info)) {
      refused('identity_record_invalid', { where })
    }
    if (!validBoot(identity.boot)) refused('boot_invalid', { where })
    if (!current.stopping) refused('stopping_record_missing', { where })
    let stopping = null
    try { stopping = JSON.parse(current.stopping.bytes) } catch { refused('stopping_record_unreadable', { where }) }
    if (stopping.side !== side || stopping.port !== port || !sameGeneration(stopping.process, info)) {
      refused('stopping_record_mismatch', { where, stopping })
    }
    if (!sameBoot(stopping.boot, identity.boot)) refused('boot_mismatch', { where })
    if (typeof probe.boot === 'function' && !sameBoot(probe.boot(), identity.boot)) refused('boot_mismatch', { where, live: true })
    return { identity, stopping }
  }

  // —— F. 进程组：未知成员、活成员身份不可读或冲突，一律拒绝（不得降级为“已退出”）——
  const checkMembers = where => {
    for (const entry of probe.scanGroup(info.pgid)) {
      const pin = pinned.get(entry.pid)
      if (!pin) refused('unknown_group_member', { where, pid: entry.pid, state: entry.state })
      if (entry.state !== 'Z' && !entry.identity) refused('live_member_identity_unreadable', { where, pid: entry.pid, state: entry.state })
      if (entry.identity && !sameGeneration(entry.identity, pin)) refused('group_member_identity_drift', { where, pid: entry.pid })
    }
  }

  checkFence('entry')
  checkRecords('entry')
  checkMembers('entry')

  for (;;) {
    const scanned = probe.scanGroup(info.pgid)
    checkMembers('observe')
    const live = scanned.filter(entry => entry.state !== 'Z')
    const members = probe.groupMembers(info.pgid)
    const ports = probe.portRows(port)
    const state = probe.pidState(info.pid)
    withinDeadline('observation')
    if (members.length === 0 && live.length === 0 && ports.length === 0 && (state === null || state === 'Z')) {
      checkFence('confirm')
      checkRecords('confirm')
      checkMembers('confirm')
      let residual = null
      try { residual = probe.observe(side) }
      catch (observeError) { refused('lifecycle_observe_failed', { observeError: describe(observeError) }) }
      if (residual !== null) refused('lifecycle_still_observes', { pid: residual?.info?.pid ?? null })
      const confirmedAt = withinDeadline('return')
      return {
        protocol: stopConfirmationProtocol,
        side, port, pid: info.pid, pgid: info.pgid,
        confirmed: true,
        mode: 'restricted-confirmation',
        observedMs: confirmedAt - startedAt,
        budgetMs: budget?.timeoutMs ?? 0,
        originalError: { code: error.code, message: String(error.message ?? '').slice(0, 300), signalStarted: error.signalStarted ?? null, cause: null },
        checks: { fence: true, records: true, boot: true, members: 0, liveMembers: 0, ports: 0, pidState: state, lifecycleObserve: null },
      }
    }
    const remaining = deadline - now()
    if (!(remaining > pollMs)) {
      refused('budget_exhausted', {
        where: 'wait', deadline, now: now(), remaining,
        members: members.length, liveMembers: live.length, ports: ports.length, pidState: state,
      })
    }
    await sleep(pollMs)
  }
}
