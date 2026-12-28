// HIST 持仓停止确认的分型诊断与成功证据（只对批号 >= 133 的派生驱动生效）。
// 本模块只做纯文本改写与纯判定：不读任何目录、不触浏览器、不发信号、不重试、不跳过、不延期、不改判。
// e48StopKit 是自足工厂：它的源码按 toString() 原样注入派生驱动，测试跑的就是同一份逻辑。
import assert from 'node:assert/strict'

export const HISTORY_POSITION_STOP_MIN_BATCH = 133

// 只认三位、无前导零且 >= 133 的批号；131/132 与旧批一律不加诊断，冻结生成物保持原样。
export function historyPositionStopBatch(id) {
  if (typeof id !== 'string' || !/^[1-9]\d{2}$/.test(id)) return false
  return Number(id) >= HISTORY_POSITION_STOP_MIN_BATCH
}

// 自足工厂：不得引用模块作用域的任何标识，只能用自身参数与内置对象。
export function e48StopKit() {
  function e48StopToken(value) {
    return typeof value === 'string' && /^[A-Za-z0-9_.:-]{1,64}$/.test(value) ? value : null
  }
  function e48StopPid(value) {
    return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null
  }
  function e48StopCode(error) {
    if (error === null || typeof error !== 'object') return null
    const allowed = ['EPERM', 'EACCES', 'ESRCH', 'ENOENT', 'EINVAL', 'ENOSYS', 'EIO',
      'ETIMEDOUT', 'ENOTDIR', 'EBADF', 'EPIPE', 'ENOMEM']
    const code = error.code
    return typeof code === 'string' && allowed.includes(code) ? code : null
  }
  // 主进程 pid 由建 probe 时从 stopController 已有的 observed.info.pid 取得；
  // 不得把第一个失败当主进程，也不得信任回调参数里的 role。
  function e48StopRole(trace, pid) {
    if (pid === null || trace.mainPid === null) return 'unknown'
    return pid === trace.mainPid ? 'main' : 'member'
  }
  // 只记空或异常；同 pid 只留最近一条；条目数有界。
  function e48StopRecord(trace, pid, kind, code) {
    const role = e48StopRole(trace, pid)
    const at = trace.entries.findIndex(entry => entry.pid === pid)
    if (at < 0 && trace.entries.length >= trace.limit) return
    const row = { pid, role, kind, code, seq: ++trace.seq }
    if (at >= 0) trace.entries[at] = row
    else trace.entries.push(row)
  }
  // 对注入的 processIdentity 做无额外读取的有界观测：原样返回、原错重抛。
  function e48StopObserver(identity, trace) {
    return function e48StopIdentity(...args) {
      const first = args.length > 0 ? args[0] : null
      const direct = e48StopPid(first)
      const pid = direct !== null ? direct
        : (first !== null && typeof first === 'object' ? e48StopPid(first.pid) : null)
      try {
        const result = identity(...args)
        if (result === null || result === undefined) e48StopRecord(trace, pid, 'null', null)
        return result
      } catch (error) {
        e48StopRecord(trace, pid, 'error', e48StopCode(error))
        throw error
      }
    }
  }
  // 拒绝时只出安全技术分类：reason、detail.where、detail.state 与该 pid 匹配的最近空或白名单错误码；
  // 不带原错、不带 argv、不带原始消息。
  function e48StopClassify(refusal, trace) {
    const source = refusal !== null && typeof refusal === 'object' ? refusal : {}
    const detail = source.detail !== null && typeof source.detail === 'object' ? source.detail : {}
    const fromDetail = e48StopPid(detail.pid)
    const pid = fromDetail !== null ? fromDetail : e48StopPid(source.pid)
    const row = pid === null ? null : trace.entries.find(entry => entry.pid === pid) || null
    return {
      reason: e48StopToken(source.reason) || 'UNLISTED',
      where: e48StopToken(detail.where) || 'UNLISTED',
      state: e48StopToken(detail.state) || 'UNLISTED',
      pid,
      role: row === null ? 'unknown' : row.role,
      kind: row === null ? 'none' : row.kind,
      code: row === null ? null : row.code,
    }
  }
  // 只允许 verifyStop 支持的两种成功形态；任何原始异常字段一律不输出。
  function e48StopProjection(final) {
    if (final === null || typeof final !== 'object' || Array.isArray(final)) return null
    if (final.stopped !== true) return null
    const pid = e48StopPid(final.pid)
    if (pid === null) return null
    if (final.mode === 'first-attempt') {
      if (final.verifiedBy !== 'lifecycle.stop') return null
      if (final.lifecycleStopError !== null) return null
      if (final.confirmation !== null) return null
      return { stopped: true, mode: 'first-attempt', pid,
        verifiedBy: 'lifecycle.stop', lifecycleStopError: null, confirmation: null }
    }
    if (final.mode !== 'restricted-confirmation') return null
    if (final.verifiedBy !== final.mode) return null
    const c = final.confirmation
    if (c === null || typeof c !== 'object' || Array.isArray(c)) return null
    if (c.mode !== final.mode || c.confirmed !== true) return null
    if (c.protocol !== 'fams.c46.stop-confirmation.v2') return null
    if (c.side !== 'controller' || c.port !== 4011) return null
    if (c.pid !== pid || c.pgid !== pid || c.budgetMs !== 20000) return null
    if (!Number.isSafeInteger(c.observedMs) || c.observedMs < 0 || c.observedMs >= c.budgetMs) return null
    const e = c.originalError
    if (e === null || typeof e !== 'object' || Array.isArray(e)) return null
    if (e.code !== 'SERVICE_STOP_PENDING' || e.cause !== null) return null
    if (!(e.signalStarted === true || e.signalStarted === null)) return null
    if (!['Previous SIGTERM is unconfirmed: controller',
      'Stop identity could not be verified: controller'].includes(e.message)) return null
    const lse = final.lifecycleStopError
    if (lse === null || typeof lse !== 'object' || Array.isArray(lse)) return null
    if (lse.code !== e.code || lse.message !== e.message) return null
    const k = c.checks
    if (k === null || typeof k !== 'object' || Array.isArray(k)) return null
    if (k.fence !== true || k.records !== true || k.boot !== true) return null
    if (k.members !== 0 || k.liveMembers !== 0 || k.ports !== 0) return null
    if (!(k.pidState === null || k.pidState === 'Z')) return null
    if (k.lifecycleObserve !== null) return null
    return {
      stopped: true, mode: final.mode, pid, verifiedBy: final.mode,
      lifecycleStopError: { code: e.code, message: e.message },
      confirmation: {
        mode: c.mode, confirmed: true, protocol: c.protocol, side: c.side, port: c.port,
        pid: c.pid, pgid: c.pgid, budgetMs: c.budgetMs, observedMs: c.observedMs,
        originalError: { code: e.code, cause: null, signalStarted: e.signalStarted, message: e.message },
        checks: { fence: true, records: true, boot: true, members: 0, liveMembers: 0, ports: 0,
          pidState: k.pidState, lifecycleObserve: null },
      },
    }
  }
  return { e48StopToken, e48StopPid, e48StopCode, e48StopRole, e48StopRecord,
    e48StopObserver, e48StopClassify, e48StopProjection }
}

// 三处原语按真实缩进逐行钉死：probe 6/8，confirm 6/8/8/6，final 8/8。
const ANCHOR_PROBE = [
  '      const probe = createStopConfirmation({',
  '        portRows, processIdentity, groupMembers,',
].join('\n')
const REPLACE_PROBE = [
  '      const { e48StopObserver, e48StopClassify, e48StopPid } = e48StopKit()',
  '      const e48StopTrace = { entries: [], limit: 8, seq: 0, mainPid: e48StopPid(observed && observed.info ? observed.info.pid : null) }',
  '      const e48StopIdentity = e48StopObserver(processIdentity, e48StopTrace)',
  '      const probe = createStopConfirmation({',
  '        portRows, processIdentity: e48StopIdentity, groupMembers,',
].join('\n')
const ANCHOR_CONFIRM = [
  '      const confirmation = await confirmPendingStop({',
  "        error, side: 'controller', port: PORT, expected: observed, recordsBefore,",
  '        budget: { timeoutMs, startedAt }, probe,',
  '      })',
].join('\n')
const REPLACE_CONFIRM = [
  '      let confirmation',
  '      try {',
  '        confirmation = await confirmPendingStop({',
  "          error, side: 'controller', port: PORT, expected: observed, recordsBefore,",
  '          budget: { timeoutMs, startedAt }, probe,',
  '        })',
  '      } catch (refusal) {',
  "        console.log('E48_POSITION_STOP_DIAG ' + JSON.stringify(e48StopClassify(refusal, e48StopTrace)))",
  '        throw refusal',
  '      }',
].join('\n')
const ANCHOR_FINAL = [
  '        const final = await stopController()',
  '        assert(final.stopped)',
].join('\n')
const REPLACE_FINAL = [
  '        const final = await stopController()',
  '        assert(final.stopped)',
  '        const { e48StopProjection } = e48StopKit()',
  '        const e48StopFinal = e48StopProjection(final)',
  "        assert(e48StopFinal !== null, 'E48_POSITION_STOP: 成功形态不合法')",
  "        console.log('E48_POSITION_STOP ' + JSON.stringify(e48StopFinal))",
].join('\n')

function once(text, from, to, label) {
  assert.equal(text.split(from).length, 2, '派生驱动必须恰好含一处: ' + label)
  return text.split(from).join(to)
}

// 三处原语必须各恰好一处；注入后原调用参数逐字保留，原错继续抛；
// 成功形态不合法时直接拒绝，不得悄悄漏掉 STOP。
export function applyHistoryPositionStop(source) {
  assert.equal(typeof source, 'string', '派生驱动必须是文本')
  let text = source
  text = once(text, ANCHOR_PROBE, REPLACE_PROBE, 'createStopConfirmation')
  text = once(text, ANCHOR_CONFIRM, REPLACE_CONFIRM, 'confirmPendingStop')
  text = once(text, ANCHOR_FINAL, REPLACE_FINAL, 'stopController')
  return text + '\n' + e48StopKit.toString() + '\n'
}

// 成功证据复判：唯一、无失败、无诊断并存、位于最后一次观察之后且先于 EXIT，pid 为正整数。
// verify 由调用方注入（正式路径传 controller/verify.mjs 的 verifyStop）。
export function checkStopEvidenceLines(lines, requireStop = false, verify = null) {
  assert(Array.isArray(lines), '证据行必须是数组')
  const stops = lines.filter(line => line.startsWith('E48_POSITION_STOP '))
  if (stops.length === 0) {
    assert.equal(requireStop, false, '本批成功证据缺失: E48_POSITION_STOP')
    return null
  }
  assert.equal(stops.length, 1, '成功证据必须唯一')
  assert.equal(lines.filter(line => line.startsWith('E48_POSITION_FAILURE')).length, 0,
    '成功证据不得与失败并存')
  assert.equal(lines.filter(line => line.startsWith('E48_POSITION_STOP_DIAG ')).length, 0,
    '成功证据不得与诊断并存')
  const at = lines.indexOf(stops[0])
  const observations = lines.filter(line => line.startsWith('E48_OBSERVATION '))
  const lastObservation = observations.length === 0 ? -1
    : lines.lastIndexOf(observations[observations.length - 1])
  const exitAt = lines.findIndex(line => line.startsWith('E48_POSITION_EXIT '))
  assert(exitAt >= 0, '成功证据必须先于 EXIT')
  assert(lastObservation < at && at < exitAt, '成功证据必须位于最后一次观察之后、EXIT 之前')
  const stop = JSON.parse(stops[0].slice('E48_POSITION_STOP '.length))
  if (verify !== null) verify(stop)
  assert(Number.isSafeInteger(stop.pid) && stop.pid > 0, '成功证据 pid 必须为正整数')
  return stop
}
