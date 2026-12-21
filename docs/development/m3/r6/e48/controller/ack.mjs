// These functions run only inside the disposable controller namespace.
// The manual request is distinct from the H2 request and from trade execution.
async function discardReply(known) {
  assert.deepEqual(known.findings,[])
  const before=effects()
  const row=await lost(BACKEND_PORT)
  assert.equal(row.key,'round-no-ack')
  assert(row.id && row.operationId)
  assert.notEqual(row.id,known.projectionExpectation.reviewId)
  assert.notEqual(row.operationId,known.projectionExpectation.operationId)
  const after=effects()
  assert.notEqual(before,after)
  console.log('E48_ACK '+JSON.stringify({point:'committed',...row,consumed:false,before,after}))
  return row
}

async function continueOnce(version,row,expected) {
  assert(['C','R'].includes(version))
  assert.equal(effects(),expected)
  const calls=[]
  const live={
    tree:version==='C'?'C':'N',base:BACKEND,
    api:async(p,status=200,body)=>{
      assert(p.startsWith('/api/v1/'))
      const method=body?'POST':'GET'
      if(body) assert(p===P+'run' && body.idempotencyKey===row.key)
      const result=await http(BACKEND,method,p,body)
      assert.equal(result.status,status,method+' '+p)
      calls.push([method,p,status])
      return result.json
    },
  }
  // The original R reads old records but does not serve C's v1 workflow API.
  await routes(live)
  const legacy=calls.splice(0)
  await duplicate(live,row)
  assert.deepEqual(calls,[['GET',P+encodeURIComponent(row.id)+'?userId=default',200],['POST',P+'run',200]])
  const conflict=await changedPayload(live,row)
  assert.deepEqual(conflict,{tree:live.tree,status:409,code:'CONFLICT',reused:false,blocked:true})
  assert.equal(effects(),expected)
  console.log('E48_ACK '+JSON.stringify({point:'continued',version,...row,legacy,calls,conflict,unchanged:expected}))
}
export const recovery = [discardReply,continueOnce].map(fn=>fn.toString()).join('\n')
