import assert from 'node:assert/strict'
import {randomUUID} from 'node:crypto'
import {once} from 'node:events'
import {mkdtempSync,writeFileSync,unlinkSync} from 'node:fs'
import {createServiceController} from '../../scripts/fams-service-controller.mjs'
import {lockLifecycle,normalRuntime} from '../../scripts/fams-lifecycle-coordination.mjs'

assert.equal(process.cwd(),'/work/C/backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
const runtime=mkdtempSync('/work/C/runtime-')
const lease=runtime+'/maintenance'
const port=4011
const life=normalRuntime('/work/C',{port,runtime,lease,admissionDatabase:'/work/C/test.db'})
// Deliberately omit service mutation methods: an unexpected 202 fails closed.
const server=createServiceController({
  port,runtime,block:life.block,boot:life.boot,fence:life.fence,
  admission:life.admission,bindAdmission:life.bindAdmission
},{})
const base='http://127.0.0.1:'+port
const origin='http://localhost:3000'
server.listen(port,'127.0.0.1')
await once(server,'listening')
try {
  const session=await fetch(base+'/session',{headers:{origin}})
  assert.equal(session.status,200)
  const cookie=session.headers.get('set-cookie').split(';')[0]
  await session.arrayBuffer()
  const body=JSON.stringify({target:'all',action:'restart',requestId:randomUUID()})
  async function denied(error) {
    const res=await fetch(base+'/commands',{method:'POST',body,headers:{origin,cookie,'content-type':'application/json'}})
    assert.equal(res.status,409)
    const result=await res.json()
    assert.equal(result.status,'busy')
    assert.equal(result.retryable,true)
    assert.equal(result.error,error)
    assert(result.commandId)
    return result.commandId
  }
  const lock=lockLifecycle(runtime)
  let id
  try {
    id=await denied('lifecycle_busy')
    lock.verify()
    writeFileSync(lease,'synthetic',{flag:'wx',mode:0o600})
  } finally { lock.release() }
  assert.equal(await denied('maintenance_lease_present_or_pending_recovery'),id)
  unlinkSync(lease)
  const next=lockLifecycle(runtime)
  try { life.fence(next) } finally { next.release() }
  console.log(JSON.stringify({lock:409,lease:409,sameCommand:true,reacquired:true}))
} finally {
  server.close()
  server.closeAllConnections()
}
