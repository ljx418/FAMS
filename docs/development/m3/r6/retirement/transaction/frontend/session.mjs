import assert from 'node:assert/strict'
import {reserve} from '../../r6switchServer.ts'
import {launchPreview} from './runtime.mjs'
import {verifyOutage} from './outage.mjs'

const ui=process.env.R6_BROWSER==='1'?await import('./browser.mjs'):null
let server,origin,index
const sequence=[]
async function free(){
  const slot=await reserve(3000)
  await slot.release()
}

export async function inspect(version,base,probe){
  if(!server){
    await free()
    origin=base
    server=await launchPreview(base)
  }
  assert.equal(base,origin)
  index=await server.inspect(version,probe)
  await ui?.exercise(version)
  sequence.push(version)
}

export async function offline(){
  const status=await verifyOutage(index)
  console.log(JSON.stringify({offlineAfter:sequence.at(-1),status}))
  sequence.push('offline')
}

export async function close(){
  try{await ui?.closeBrowser()}
  finally{
    await server?.stop()
    await free()
  }
}

export function verify(){
  assert.deepEqual(sequence,['C','offline','R','offline','C','offline'])
}
