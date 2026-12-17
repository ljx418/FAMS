import assert from 'node:assert/strict'
import {reserve} from '../../r6switchServer.ts'
import {launchPreview} from './runtime.mjs'
import {verifyOutage} from './outage.mjs'

const ui=process.env.R6_BROWSER==='1'?await import('./browser.mjs'):null
// 包 B：独立监控（两个临时盘分区 + 真实浏览器进程）；首次风险即以退出码 70 退出
const monitor=process.env.R6_B_PARTITION==='1'
  ?(await import('./b-monitor.mjs')).createMonitor({reportPath:'/work/b-monitor.json'})
  :null
monitor?.start()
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
    monitor?.stop()
    monitor?.writeReport()
    if(monitor)console.log(JSON.stringify({bMonitor:'summary',...monitor.report().summary}))
    await server?.stop()
    await free()
  }
}

export function verify(){
  assert.deepEqual(sequence,['C','offline','R','offline','C','offline'])
}
