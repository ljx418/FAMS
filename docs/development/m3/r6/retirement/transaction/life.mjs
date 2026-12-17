import {lstatSync,readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'
import { isolation, reserve, start, vacant, refused } from '../r6switchServer.ts'
import { drained, effects, identity, routes, seed, submit, duplicate, changedPayload } from '../r6switchEvidence.ts'

// R6a lifecycle: isolation('installed') -> seed -> capture identity+effects -> reserve, then release the port.
export async function lifecycle(overlap=false,prior=null) {
  const web=process.env.R6_JOINT==='1'?await import('./frontend/session.mjs'):null
  const wire=overlap?await import('../r6transactionDrain.ts'):null
  isolation('installed')
  vacant()
  if(!prior){
    await seed()
    if(wire)await wire.pad()
  }
  const ledger = identity()
  let baseline = effects()
  let receipt=prior?.receipt
  function snapshot(){
    vacant()
    drained()
    const file='/work/C/test.db'
    const st=lstatSync(file,{bigint:true})
    assert(st.isFile()&&st.nlink===1n)
    assert.deepEqual(identity(),ledger)
    assert.equal(effects(),baseline)
    assert(receipt?.key && receipt.id && receipt.operationId)
    return {ledger,baseline,receipt,ino:String(st.ino),sha:createHash('sha256').update(readFileSync(file)).digest('hex')}
  }
  if(prior)assert.deepEqual(snapshot(),prior,'previous ledger or request changed')
  const resumed=[]
  const slot = await reserve(process.env.R6_BROWSER==='1'?4000:0)
  const port = slot.port
  await slot.release()

  let active
  const check = () => {
    assert.deepEqual(identity(), ledger, 'database identity changed')
    assert.equal(effects(), baseline, 'business effects changed')
    drained()
  }
  // Synchronous: no tracked service and no writer record may remain.
  function vacantCheck() {
    assert.equal(active, undefined, 'service still running')
    vacant()
  }
  async function boot(version) {
    const tree = { N: 'N', C: 'C', R: 'N' }[version]
    assert(tree, 'unsupported version: ' + String(version))
    vacantCheck()
    try {
      active = await start(tree, port, check)
      await routes(active) // dual-route readback: history on both trees, workflow contracts on C
      check()
      if(web){
        await web.inspect(version,active.base,api=>routes({tree,api}))
        check()
      }
      if(process.env.R6_LIST==='1'){
        const {probeList}=await import('./frontend/list-probe.mjs')
        await probeList(version,active.api)
        check()
      }
      if(receipt){
        await duplicate(active,receipt)
        const conflict=await changedPayload(active,receipt)
        assert(conflict.blocked)
        resumed.push({version,duplicate:'same receipt',changed:conflict.status})
        check()
      }
    } catch (e) {
      await active?.cleanup()
      active = undefined
      throw e
    }
    return active
  }
  async function stop() {
    assert(active, 'no service to stop')
    check()
    const live = active
    try {
      await live.stop()
    } catch (e) {
      await live.cleanup()
      throw e
    } finally {
      active = undefined
    }
    vacantCheck()
    if(web)await web.offline()
    check()
  }
  async function loseResponse(){
    assert.equal(active.tree,'C')
    assert(!receipt)
    receipt=wire?await wire.lost(port):await submit(active,'r6-installed-discard',true)
    const updated=effects()
    assert.notEqual(updated,baseline)
    baseline=updated
    check()
  }
  async function drain(){
    assert(wire&&receipt&&active.tree==='C')
    const {readFileSync}=await import('node:fs')
    const ownership=()=>{
      const {pid,nonce,databasePath}=JSON.parse(readFileSync('/work/C/test.db.writer.lock','utf8'))
      assert(databasePath==='/work/C/test.db'&&nonce&&Number.isInteger(pid))
      return {pid,nonce}
    }
    await wire.drain({port,stop,ownership,log:event=>console.error(JSON.stringify(event))},active,receipt)
    vacantCheck()
  }
  async function rejectC(){
    vacantCheck()
    const busy=await reserve(port)
    try{
      check()
      await refused('C',port,/EADDRINUSE/)
      vacantCheck()
      check()
    }finally{await busy.release()}
  }
  return { snapshot, boot, stop, vacantCheck, loseResponse, resumed, drain, rejectC }
}
