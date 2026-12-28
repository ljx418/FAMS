// Observe the client side of the isolated N -> C -> R -> C diagnostic.
// These samples are not a first-admission-stop timestamp or proof of readiness.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'

export const driverPin = '66321496a3b9b46c8505cd28c315099ba32be904e98a7fc7ac4044b1b288645d'
export const drainPin = '00075b73260c9ac3779485a4555fe64eba69e18391a89c5068428cf362873033'
const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function once(source, before, after) {
  const parts = source.split(before)
  assert.equal(parts.length, 2, before)
  return parts.join(after)
}

// Emitted inline in the private driver. Preserve partial traces on exceptions.
// Decimal nanoseconds avoid both wall-clock jumps and JSON number rounding.
export function switchClock(emit) {
  let seq = 0
  return (leg, event, evidence) => {
    const ns = process.hrtime.bigint().toString()
    emit('E48_OBSERVATION ' + JSON.stringify({ seq: ++seq, ns, leg, event, evidence }))
  }
}

export function withClock(driver, fixture) {
  assert.equal(sha(driver), driverPin, 'controller driver preimage')
  assert.equal(sha(fixture), drainPin, 'inflight fixture preimage')
  // Keep the wire checks and the stop promise separate; neither implies the other.
  const drain = once(fixture.toString(), '    assert.equal(offset,bytes.length)\n    await stopping',
    "    assert.equal(offset,bytes.length)\n    r.log({phase:'wire-checked',bytes:offset})\n    await stopping")
  let code = once(driver.toString(), drainPin, sha(drain))
  const edit = (a, b) => { code = once(code, a, b) }
  const after = (anchor, extra) => edit(anchor, anchor + '\n' + extra)
  after('const mark = () => Math.ceil(performance.now())',
    'const observe = (' + switchClock.toString() + ')(line => console.log(line))')
  after('    log:value=>{', `      if (value.phase === 'listener-closed')
        observe('C-before-R', 'listener-sample', {listening:value.listening, sameOwner:value.sameOwner, pending:value.server.tx})
      if (value.phase === 'wire-checked')
        return observe('C-before-R', 'wire-checked', {bytes:value.bytes})`)
  after("  const before = LIFECYCLE.observe('backend')",
    "  observe(label, 'stop-request', {pid:before?.info?.pid})")
  after("  const command = await postCommand(cookie, 'backend', 'stop', randomUUID())",
    "  observe(label, 'stop-reply', {http:command.status, id:command.body?.commandId})")
  after("  singleWriter('stop:' + label)", "  observe(label, 'writer-vacant', {id:command.body.commandId})")
  edit('  return { label, previousPid:', `  observe(label, 'stopped', {id:command.body.commandId, pid:before.info.pid})
  return { label, previousPid:`)
  after("  report({point:'settled',unchanged:true,commandId:stopped.commandId,pid:expectedPid})",
    "  observe('C-before-R', 'drain-checked', {id:stopped.commandId})")
  edit('async function startVersion(cookie, version) {', 'async function startVersion(cookie, version, leg) {')
  for (const [name, version, leg] of [
    ['nStart', 'N', 'initial'], ['cStart', 'C', 'N-before-C'],
    ['rStart', 'R', 'C-before-R'], ['cStart2', 'C', 'R-before-C'],
  ]) {
    const start = "    const " + name + " = await startVersion(cookie, '" + version + "'"
    edit(start + ')', start + ", '" + leg + "')")
  }
  edit('  const loaded = mountDist(version)', `  if (leg !== 'initial') {
    drained()
    observe(leg, 'ledger-idle', {version})
  }
  observe(leg, 'mount-request', {version})
  const loaded = mountDist(version)
  observe(leg, 'mounted', {version, digest:loaded.digest})`)
  after('  const command = await restartOnce(cookie,version)',
    "  observe(leg, 'start-reply', {http:command.status, id:command.body?.commandId})")
  after("  assert(loaded.mountOptions.split(',').includes('ro'))",
    "  observe(leg, 'writer-checked', {id:command.body.commandId, pid:observed.info.pid, version})")
  return { driver: Buffer.from(code), fixture: Buffer.from(drain) }
}

// Only consume alongside an independently verified controller and in-flight
// receipt. A writer check is not a workflow readiness or handoff SLA.
export function observedLegs(bytes, lifecycle, inflight, profile) {
  const prefix = 'E48_OBSERVATION '
  const lines = bytes.toString().split(/\r?\n/)
  const end = lines.findIndex(s=>s.startsWith('E48_'+profile+'_CONTROL '))
  assert(end > 0 && !lines.slice(end).some(s=>s.startsWith(prefix)), 'missing or late observation')
  const rows = []
  const positions = []
  const attachments = []
  const drain = {}
  for (const [i, line] of lines.entries()) {
    if (line.startsWith(prefix)) {
      rows.push(JSON.parse(line.slice(prefix.length)))
      positions.push(i)
    } else if (line.startsWith('E48_COMPACT ')) {
      const item = JSON.parse(line.slice(12))
      if (item.point === 'attached') attachments.push(i)
    } else if (line.startsWith('E48_DRAIN ')) {
      drain[JSON.parse(line.slice(10)).point] = i
    }
  }
  assert.equal(attachments.length, 4)
  let seq = 0, last = -1n
  function take(leg, event, evidence) {
    const row = rows[seq++]
    assert(row, 'missing event: ' + event)
    assert.match(row.ns, /^[1-9]\d{0,19}$/)
    const ns = BigInt(row.ns)
    assert(ns >= last, 'monotonic time reversed')
    last = ns
    assert.deepEqual(row, {seq, ns:row.ns, leg, event, evidence})
    return ns
  }
  const legs = []
  assert.equal(lifecycle.length, 8)
  let request, released
  for (let i = 0; i < lifecycle.length; i += 2) {
    const {version, pid, commandId:id, loaded} = lifecycle[i]
    const leg = i ? lifecycle[i-1].label : 'initial'
    if (i) take(leg,'ledger-idle',{version})
    const mount = take(leg,'mount-request',{version})
    const attached = attachments[i/2]
    assert(positions[seq-1] < attached && attached < positions[seq], 'detached mount sample')
    take(leg,'mounted',{version,digest:loaded.digest})
    take(leg,'start-reply',{http:202,id})
    const acquired = take(leg,'writer-checked',{id,pid,version})
    if (i) {
      assert(acquired > request)
      legs.push({leg, requestToVacantMs:Number(released-request)/1e6,
        requestToMountMs:Number(mount-request)/1e6, requestToWriterCheckMs:Number(acquired-request)/1e6})
    }
    const {label,commandId} = lifecycle[i+1]
    request = take(label,'stop-request',{pid})
    take(label,'stop-reply',{http:202,id:commandId})
    if (label === 'C-before-R') {
      assert(drain['before-SIGTERM'] < positions[seq-2])
      take(label,'listener-sample',{listening:false,sameOwner:true,pending:inflight.queuedAtClose})
      assert(positions[seq-1] < drain['listener-closed'] && drain['listener-closed'] < positions[seq])
      take(label,'wire-checked',{bytes:inflight.wireBytes})
      assert(positions[seq-1] < drain.responses)
    }
    released = take(label,'writer-vacant',{id:commandId})
    take(label,'stopped',{id:commandId,pid})
    if (label === 'C-before-R') {
      assert(drain.settled < positions[seq])
      take(label,'drain-checked',{id:commandId})
    }
  }
  assert.equal(seq,rows.length, 'unexpected observation')
  return {samples:seq, legs}
}
// 首次 C 接管前双路历史保全：只在 mounted 分支接入；嵌入体可直接单测。
// 小事件只记模式、阶段与单调时间十进制串，不含账户、详情或凭据，
// 也不构成首次停接、业务就绪、SLA 或 windows 的正式证据与授权。
export const HISTORY_GUARD_MARK = 'E48_HISTORY_GUARD_BEGIN'
const HISTORY_GUARD_ANCHORS = {
  stop: "const nStop = await stopVersion(cookie, 'N-before-C')",
  handoff: "const cStart = await startVersion(cookie, 'C', 'N-before-C')",
  normal: "await readReceiptHistory('C1',cStart.pid)",
  ticket: "const ticket = returnTicket(world, { manifest: manifest, prepared: prepared, signal: signal })",
  drift: "assert.deepEqual(returnAfter, returnBefore, 'REVIEW_DRIFT')",
  buy: "buy: assertReviewContract(await readReview(BACKEND, 'buy'), 'buy'),",
  vol: "vol: assertReviewContract(await readReview(BACKEND, 'vol'), 'vol'),",
}

// 嵌入体必须自足：只引用目标件已有的 assert / process / console，不引用本模块常量。
export function guardClock(emit) {
  return (mode, phase) => {
    emit('E48_HISTORY_GUARD ' + JSON.stringify({ mode, phase, ns: process.hrtime.bigint().toString() }))
  }
}

// 退回 N 后逐路时点：先完成现有 GET 与原校验，再发事件，最后返回同一对象；不重复读取、不推迟到组后。
export async function routeReadback(guard, read) {
  const row = await read()
  guard('return', 'route-readback')
  return row
}

export async function historyGuard(mode, readReview, BACKEND, effects, history, emit, given) {
  assert(mode === 'normal' || mode === 'return', 'HISTORY_GUARD_MODE')
  const before = effects()
  const rows = []
  if (mode === 'normal') {
    for (const id of ['buy', 'vol']) {
      rows.push(await readReview(BACKEND, id))
      emit(mode, 'route-readback')
    }
  } else {
    rows.push(given.buy, given.vol)
  }
  assert(Array.isArray(history) && history.length === 2, 'HISTORY_SHAPE')
  assert.deepEqual(history.map(row => row && row.id), ['buy', 'vol'], 'HISTORY_ORDER')
  assert.deepEqual(rows.map(row => row && row.id), ['buy', 'vol'], 'HISTORY_ROUTE')
  for (const [i, id] of ['buy', 'vol'].entries()) {
    const row = rows[i]
    assert(row && typeof row === 'object', 'HISTORY_ROW')
    assert.equal(row.http, 200, 'HISTORY_HTTP')
    assert.equal(row.id, id, 'HISTORY_ID')
    assert.equal(row.reviewId, id, 'HISTORY_REVIEW_ID')
    assert.equal(row.reportReviewId, id, 'HISTORY_REPORT_ID')
    assert.equal(row.userId, 'default', 'HISTORY_USER')
    assert.equal(row.operationId, 'op-' + id, 'HISTORY_OPERATION')
    assert.equal(row.status, 'completed', 'HISTORY_STATUS')
    assert.equal(row.operationStatus, 'completed', 'HISTORY_OPERATION_STATUS')
    assert.equal(row.hasOneClickWorkflow, true, 'HISTORY_WORKFLOW')
    assert.equal(row.error, null, 'HISTORY_ERROR')
    assert.deepEqual(row, history[i], 'HISTORY_DRIFT')
  }
  assert.deepEqual(effects(), before, 'HISTORY_EFFECT_CHANGED')
  emit(mode, 'group-review')
}

export function historyGuardUpdates(updates) {
  const name = 'e48-control-k11.mjs'
  const item = updates[name]
  assert(item !== undefined && item !== null, 'HISTORY_GUARD_ITEM ' + name)
  const source = item.toString()
  assert(!source.includes(HISTORY_GUARD_MARK), 'HISTORY_GUARD_REENTRY')
  const lines = source.split('\n')
  const bare = line => line.endsWith('\r') ? line.slice(0, -1) : line
  const hits = anchor => lines.map((line, i) => bare(line).trim() === anchor ? i : -1).filter(i => i >= 0)
  const only = anchor => {
    const found = hits(anchor)
    assert.equal(found.length, 1, 'HISTORY_GUARD_ANCHOR ' + anchor)
    return found[0]
  }
  const stop = only(HISTORY_GUARD_ANCHORS.stop)
  const handoff = only(HISTORY_GUARD_ANCHORS.handoff)
  const normalHits = hits(HISTORY_GUARD_ANCHORS.normal).length
  const ticketHits = hits(HISTORY_GUARD_ANCHORS.ticket).length
  const driftHits = hits(HISTORY_GUARD_ANCHORS.drift).length
  let mode
  if (normalHits === 1 && ticketHits === 0 && driftHits === 0) mode = 'normal'
  else if (normalHits === 0 && ticketHits === 1 && driftHits === 1) mode = 'return'
  else throw new Error('HISTORY_GUARD_BRANCH')
  const before = new Map()
  const after = new Map()
  const push = (map, at, extra) => { map.set(at, (map.get(at) || []).concat(extra)) }
  const rewrite = new Map()
  const wrapRoute = (line, id) => {
    const cr = line.endsWith('\r') ? '\r' : ''
    const body = cr ? line.slice(0, -1) : line
    const at = body.indexOf('assertReviewContract(')
    assert(at > 0, 'HISTORY_GUARD_ROUTE_EXPR ' + id)
    const tail = body.slice(at)
    const comma = tail.endsWith(',')
    const expr = comma ? tail.slice(0, -1) : tail
    assert(expr.includes("await readReview(BACKEND, '" + id + "')"), 'HISTORY_GUARD_ROUTE_EXPR ' + id)
    return body.slice(0, at) + 'await e48RouteReadback(e48Guard, async () => ' + expr + ')' + (comma ? ',' : '') + cr
  }
  const defs = [
    '    // ' + HISTORY_GUARD_MARK,
    '    const e48Guard = (' + guardClock.toString() + ')(line => console.log(line))',
    '    const e48HistoryGuard = ' + historyGuard.toString(),
  ]
  if (mode === 'return') defs.push('    const e48RouteReadback = ' + routeReadback.toString())
  push(before, stop, defs.concat(["    e48Guard('" + mode + "', 'stop-before')"]))
  push(after, stop, ["    e48Guard('" + mode + "', 'stop-after')"])
  push(before, handoff, ["    e48Guard('" + mode + "', 'handoff-before')"])
  if (mode === 'normal') {
    const at = only(HISTORY_GUARD_ANCHORS.normal)
    assert(handoff < at, 'HISTORY_GUARD_ORDER')
    push(before, at, ["    await e48HistoryGuard('normal', readReview, BACKEND, effects, history, e48Guard, null)"])
  } else {
    const ticket = only(HISTORY_GUARD_ANCHORS.ticket)
    const drift = only(HISTORY_GUARD_ANCHORS.drift)
    const buy = only(HISTORY_GUARD_ANCHORS.buy)
    const vol = only(HISTORY_GUARD_ANCHORS.vol)
    assert(handoff < ticket && ticket < buy && buy < vol && vol < drift, 'HISTORY_GUARD_ORDER')
    push(before, ticket, ["    e48Guard('return', 'return-decision')"])
    rewrite.set(buy, wrapRoute(lines[buy], 'buy'))
    rewrite.set(vol, wrapRoute(lines[vol], 'vol'))
    push(after, drift, ["    await e48HistoryGuard('return', readReview, BACKEND, effects, history, e48Guard, returnAfter)"])
  }
  assert(stop < handoff, 'HISTORY_GUARD_ORDER')
  const out = []
  for (const [i, line] of lines.entries()) {
    for (const extra of before.get(i) || []) out.push(extra)
    out.push(rewrite.has(i) ? rewrite.get(i) : line)
    for (const extra of after.get(i) || []) out.push(extra)
  }
  const text = out.join('\n')
  execFileSync(process.execPath, ['--input-type=module', '--check'], { input: text })
  return { [name]: Buffer.from(text, 'utf8') }
}
