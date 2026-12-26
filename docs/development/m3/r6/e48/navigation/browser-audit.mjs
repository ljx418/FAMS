// Evidence only. Reread the private pipes, not the public status summary.
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { read, sha } from '../integration/plan.mjs'
import { audit } from './proxy-audit.mjs'
import { k11Identity } from '../release/identity.mjs'
import { pages } from './guard.mjs'

const roles = ['N','C','R','C']
const MiB = 1024**2
const prefixes = {
  28: ['pre', '8cdb9e61ca80e247e9596b206d8bbbd38f4297f4883e2555cda3650d68901bc2','ERR_MODULE_NOT_FOUND'],
  29: ['pre', '35f21ca2742a49dab3dd396184d238e7c0bc6ca8b55c12d90f92522cff24f1ae','at switchWeb'],
  30: ['pre', '2c21d863c6db99ba379f9508d4b2da3e20a8c348b26d356860c657fdfd1eeafd'],
  31: ['pre', '23444373a40f776aa641b9056f8d1541f78fa6c3552ffb4bb757e2c1ba696043'],
  32: ['live', 'c0f74c0f7ad9364b979cbf9f68c33850c8290f9f7cc62f761e459608dfeabc0d','denied GET fetch http://localhost:4000/health'],
  33: ['live', '154dd89a73f67f33922d3d0711a4115e0cc8ae1fc9f2cc1230bb85f237ceb674','proxy read changed the synthetic database'],
  34: ['pre', '90bb18b04d63f7ed12e2fc938c03f2bd4799190c7ea30e63bc38a23431181d80'],
  35: ['live','6a58210d2aca4a560bccf18d4935f3c09b279773076609aa4b80fa61dabf7c50']
}

function pipe(root, id) {
  const [kind,pin,failed]=prefixes[id]
  const dir=root+'/browser-'+kind+'-'+id+'/'
  const files=readdirSync(dir).filter(f=>f.endsWith('.log.pipe'))
  assert.equal(files.length,1)
  const bytes=read(dir+files[0],pin)
  return browserReceipt(bytes,kind,failed)
}

export function browserReceipt(bytes,kind,failed) {
  const result=browserMonitor(bytes,kind,failed)
  if (failed) assert.throws(()=>audit(bytes))
  else assert.equal(audit(bytes).checks,54)
  return result
}

export function browserMonitor(bytes,kind,failed) {
  assert(['pre','live'].includes(kind))
  const log=bytes.toString()
  const rows=tag=>log.split(/\r?\n/).filter(l=>l.startsWith(tag+' ')).map(l=>JSON.parse(l.slice(tag.length+1)))
  const one=tag=>{ const items=rows(tag);assert.equal(items.length,1);return items[0] }
  const profile=kind==='pre'?'preflight':'chromium'
  const start=one('E48_B_START'), end=one('E48_B_EXIT')
  for (const e of [start,end]) assert.equal(e.profile,profile)
  assert.equal(start.parts.install.size,176*MiB)
  assert.equal(start.parts.profile.size,96*MiB)
  assert.equal(start.parts.profile.used,0)
  assert.equal(end.signal,null)
  assert.equal(end.code,failed?1:0)
  assert.equal(end.left,0)
  const s=end.summary
  assert.equal(s.firstRisk,null)
  assert.deepEqual(s.dumpsSeen,[])
  assert(!log.includes('"bMonitor":"first-risk"'))
  assert(s.samples>=2 && s.minInstallFree>=12*MiB && s.minProfileFree>=8*MiB)
  assert(s.peakBrowserRssBytes<2048*MiB)
  if (kind==='live') {
    assert(s.peakBrowserCount>0 && s.peakBrowserRssBytes>0)
    assert.deepEqual(s.browserPeak.exes,['/work/chrome/chrome-headless-shell'])
  } else assert.equal(s.peakBrowserCount,0)
  if (failed) {
    assert(log.includes(failed))
    assert.match(log,/code=exited\/status=1/)
  }
  return { rows, one, report:{ hash:sha(bytes), profile, code:end.code, samples:s.samples,
    minInstallFree:s.minInstallFree,minProfileFree:s.minProfileFree,peakBrowserRssBytes:s.peakBrowserRssBytes } }
}

export function health(rows) {
  assert.equal(rows.length,12)
  for (const [i,e] of rows.entries()) {
    const seq=Math.floor(i/3)
    const delta=seq===0?i:0
    assert.deepEqual(e,{role:roles[seq],seq,label:['idle','first','second'][i%3],tables:100,
      changed:delta?['AnalysisWorkflowProfile.updatedAt']:[],delta})
  }
}

export function continuity(evidence) {
  return checkVisits(evidence,evidence.one('E48_K11L_CONTROL').projectionExpectation)
}

export function checkVisits({rows,one},receipt) {
  const hash=/^[a-f0-9]{64}$/
  const guide=one('E48_GUIDE')
  assert.equal(guide.client,'N')
  assert(guide.assets>1)
  assert.match(guide.doc,hash)
  assert.match(guide.trace,hash)
  const tabs=rows('E48_TAB')
  const documents=new Set([guide.doc])
  const widths=[1440,390,768,1440]
  let retained=guide.doc
  let i=0
  for (const seq of [1,2,3]) {
    const visit=(p,held)=>{
      const e=tabs[i++]
      assert.equal(e.seq,seq)
      assert.equal(e.path,pages[p])
      assert.equal(e.server,roles[seq])
      assert.equal(e.client,roles[held?seq-1:seq])
      assert.equal(e.held,held)
      assert.equal(e.width,widths[held?seq-1:seq])
      assert.equal(e.over,0)
      assert(e.bytes>0)
      for(const h of [e.doc,e.shot,e.trace]) assert.match(h,hash)
      const expected=p===4?[receipt.reviewId,receipt.operationId]:p===2?['vol','op-vol']:['buy','op-buy']
      assert.equal(e.link,sha(JSON.stringify(expected)))
      assert.equal(e.calls.length,p===3?4:3)
      assert(e.calls.every(n=>Number.isInteger(n)&&n>=1))
      if (held) assert.equal(e.doc,retained)
      else {
        assert(e.assets>1 && e.health>0 && !documents.has(e.doc))
        documents.add(e.doc)
        retained=e.doc
      }
    }
    if(seq===1) visit(1,true)
    for(const p of [2,1]) visit(p,true)
    for(const p of [2,3,4,1]) visit(p,false)
  }
  assert.equal(tabs.length,i)
  assert.deepEqual(rows('E48_TAB_OFFLINE'),[true,true,true,false].map(held=>({held})))
  return {visits:i,held:tabs.filter(t=>t.held).length,documents:documents.size}
}

export function profiles(rows, ledger=k11Identity().ledger) {
  assert.equal(rows.length,16)
  for (const [i,e] of rows.entries()) {
    const seq=Math.floor(i/4), page=pages[1+i%4]
    assert.deepEqual(e,{seq,role:roles[seq],page,ledger,reads:i%4===2?4:3,
      resourceType:i%4===2?'xhr':'fetch',match:i%4===1?'vol':i%4===3&&seq?'committed':'buy'})
  }
}

export function history(root) {
  const list=Object.fromEntries(Object.keys(prefixes).map(n=>[n,pipe(root,n)]))
  const direct=list[30].rows('E48_B_API')
  assert.equal(direct.length,40)
  for (const [i,r] of direct.entries()) {
    assert.equal(r.seq,Math.floor(i/10))
    assert.equal(r.role,roles[r.seq])
    assert.equal(r.idx,i%10)
    assert.equal(r.status,200)
    assert.equal(r.cors,'http://localhost:3000')
  }
  for (const n of [31,34]) profiles(list[n].rows('E48_READ'))
  health(list[34].rows('E48_HEALTH'))
  assert.equal(list[33].rows('E48_TAB').length,8)
  Object.assign(list[35].report,continuity(list[35]))
  return Object.fromEntries(Object.entries(list).map(([n,r])=>[n,r.report]))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  console.log(JSON.stringify(history(process.argv[2])))
