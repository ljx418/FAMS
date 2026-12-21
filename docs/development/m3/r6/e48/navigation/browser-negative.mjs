import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { read } from '../integration/plan.mjs'
import { browserReceipt, continuity, health, history } from './browser-audit.mjs'

const root=process.argv[2]
const reports=history(root)
function raw(dir) {
  const path=root+'/browser-'+dir+'/'
  const logs=readdirSync(path).filter(p=>p.endsWith('.log.pipe'))
  assert.equal(logs.length,1)
  return read(path+logs[0],reports[dir.slice(-2)].hash)
}
const live=raw('live-35')
const receipt=browserReceipt(live,'live')
const logs=receipt.rows('E48_TAB')
const idle=browserReceipt(raw('pre-34'),'pre').rows('E48_HEALTH')
let refused=0
function deny(fn) { assert.throws(fn); refused++ }
for (const update of [
  a=>a.pop(), a=>a.reverse(), a=>a.splice(0,1), a=>a.push(a.at(-1)),
  a=>a[0].doc=a[3].doc, a=>a[5].link=a[3].link, a=>a[7].held=false,
  a=>a[8].calls[0]=0, a=>a[3].health=0, a=>a[10].over=22, a=>a[15].width=390
]) {
  const copy=structuredClone(logs)
  update(copy)
  deny(()=>continuity({...receipt,rows:name=>name==='E48_TAB'?copy:receipt.rows(name)}))
}
for (const change of [a=>a[1].changed=[],a=>a[0].delta=1,a=>a[10].changed=['User.id'],a=>a.pop()]) {
  const copy=structuredClone(idle)
  change(copy)
  deny(()=>health(copy))
}
for (const change of [
  e=>e.left=1, e=>e.signal='SIGTERM', e=>e.summary.minInstallFree=0, e=>e.summary.minProfileFree=0,
  e=>e.summary.peakBrowserCount=0, e=>e.summary.firstRisk={}, e=>e.summary.dumpsSeen.push('unexpected.dmp')
]) {
  const bad=live.toString().replace(/^E48_B_EXIT (.*)$/m,(_,body)=>{
    const e=JSON.parse(body)
    change(e)
    return 'E48_B_EXIT '+JSON.stringify(e)
  })
  assert.notEqual(bad,live.toString())
  deny(()=>browserReceipt(Buffer.from(bad),'live'))
}
deny(()=>browserReceipt(raw('live-33'),'live'))
console.log(JSON.stringify({refused}))
