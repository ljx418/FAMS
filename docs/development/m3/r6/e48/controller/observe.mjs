// Observe the client side of the isolated N -> C -> R -> C diagnostic.
// These samples are not a first-admission-stop timestamp or proof of readiness.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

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
