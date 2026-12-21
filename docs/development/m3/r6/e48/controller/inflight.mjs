// Injected only into the pinned isolation driver. No early SIGTERM: the
// controller owns signals, its lifecycle lock and the normal command ledger.
async function restartOnce(cookie,version) {
  const key = randomUUID()
  if (version!=='C' || wrote) return postCommand(cookie,'backend','restart',key)
  const unchanged = effects()
  const handle = acquireGate(APP_DB)
  let refused
  try {
    handle.verify()
    assert.equal(gateState().probe.busy,true)
    refused = await postCommand(cookie,'backend','restart',key)
    assert.equal(refused.status,409)
    assert.equal(refused.body.status,'busy')
    assert.equal(refused.body.error,'writer_admission_busy')
    assert.equal(refused.body.retryable,true)
    assert.equal(refused.body.requestId,key)
    const conflict = await postCommand(cookie,'backend','stop',key)
    assert.equal(conflict.status,409)
    assert.equal(conflict.body.error,'request_id_conflict')
    assert.equal(LIFECYCLE.observe('backend'),null)
    assert.equal(backendProcesses().length,0)
    assert.deepEqual(backendPort(),[])
    assert.equal(writerRecord().present,false)
    assert.equal(effects(),unchanged)
    handle.verify()
    console.log('E48_DRAIN '+JSON.stringify({point:'held',status:refused.status,error:refused.body.error,
      commandId:refused.body.commandId,conflict:conflict.body.error,writer:false,unchanged:true}))
  } finally {
    handle.release()
  }
  assert.equal(gateState().probe.busy,false)
  const start = await postCommand(cookie,'backend','restart',key)
  assert.equal(start.status,202)
  assert.equal(start.body.commandId,refused.body.commandId)
  assert.equal(start.body.requestId,key)
  assert.equal(start.body.retryable,false)
  console.log('E48_DRAIN '+JSON.stringify({point:'released',status:start.status,commandId:start.body.commandId}))
  return start
}

async function settleWithTraffic(cookie,review,key,expected,expectedPid) {
  let stopped
  const ownership = () => {
    const held=writerRecord()
    assert(held.present && held.record.nonce && held.nlink==='1')
    assert.equal(held.record.pid,expectedPid)
    assert.equal(gateState().probe.busy,true)
    return {pid:held.record.pid,nonce:held.record.nonce,inode:held.ino}
  }
  const report = value => console.log('E48_DRAIN '+JSON.stringify(value))
  const r = {
    port:BACKEND_PORT,ownership,
    stop:async()=>{
      assert(!stopped)
      stopped=await stopVersion(cookie,'C-before-R')
    },
    log:value=>{
      // The upstream fixture also serves a lost-reply test. This leg proves
      // backpressure and two complete responses, not lost commit recovery.
      if (value.phase) report({point:value.phase,...value})
      else report({point:'responses',pending:value.pendingBytes,bytes:value.drainedBytes,
        review:value.review,denied:value.denied})
    },
  }
  await drain(r,{base:BACKEND},{id:review,key})
  assert.equal(stopped.previousPid,expectedPid)
  assert.equal(effects(),expected)
  report({point:'settled',unchanged:true,commandId:stopped.commandId,pid:expectedPid})
  return stopped
}

export const routines = [restartOnce,settleWithTraffic].map(fn=>fn.toString()).join('\n')
