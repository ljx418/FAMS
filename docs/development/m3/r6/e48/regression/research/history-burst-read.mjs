import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read } from '../../integration/plan.mjs'
import { rank } from '../../performance/statistics.mjs'
import { historyRecords, verifyFixture } from './history-read.mjs'
import { projections } from './history-prepare.mjs'

export function evaluateBurst(reports, expected) {
  assert.equal(reports.length,6)
  const fixture = verifyFixture(reports[0],expected)
  const ids = [...expected.map(x=>x.id),'scheduler']
  assert.deepEqual(ids,['classic','v3','v4','scheduler'])
  assert.deepEqual(reports.at(-1),{completed:4,reads:2096,original:fixture.original})
  const starts = [], summary = [], groups = {NC:{},CN:{}}
  for (const order of ['NC','CN']) for (const tree of order) {
    const run = reports[starts.length+1]
    assert.deepEqual([run.order,run.tree,run.original],[order,tree,fixture.original])
    assert(Number.isSafeInteger(run.ready) && run.ready>0)
    assert.equal(run.samples.length,131)
    const rows = groups[order][tree] = ids.map(()=>[])
    let cursor = run.ready
    for (const [round,sample] of run.samples.entries()) {
      assert.equal(sample.length,4)
      const ends = []
      for (const [i,v] of sample.entries()) {
        assert.equal(v.length,3)
        const [index,start,elapsed] = v
        assert.equal(index,(i+round)%4)
        assert(Number.isSafeInteger(start) && start>=cursor)
        assert(Number.isSafeInteger(elapsed) && elapsed>0 && Number.isSafeInteger(start+elapsed))
        cursor = start
        ends.push(start+elapsed)
        if (round>=11) rows[index].push(elapsed/1e6)
      }
      // All four client intervals must be open at the last dispatch.
      assert(cursor<Math.min(...ends),'no four-way overlap')
      cursor = Math.max(...ends)
      if (round===0) starts.push({order,tree,ready:run.ready/1e6,lastCold:cursor/1e6,ok:cursor<=3e9})
    }
  }
  for (const order of ['NC','CN','combined']) for (const [i,id] of ids.entries()) {
    const keys = order==='combined'?['NC','CN']:[order]
    const p95 = tree=>rank(keys.flatMap(k=>groups[k][tree][i]),0.95)
    const n = p95('N'), c = p95('C')
    summary.push({order,id,n,c,ratio:c/n,ok:c<=1.2*n && c<=1000})
  }
  return {...fixture,reads:2096,starts,summary,withinTarget:starts.every(x=>x.ok)&&summary.every(x=>x.ok)}
}

export function auditBurst(work,bytes,target='C69') {
  assert(['C69','C73'].includes(target))
  const {raw,peak,candidate,lines,reports} = historyRecords(bytes,target)
  assert(!lines.some(s=>/^E48_(SCHEMA_CONTROL|LEASE_CONTROL|HISTORY_PARTS|SCHEDULER_WINDOW) /.test(s)))
  return {raw,peak,candidate,...evaluateBurst(reports,projections(work))}
}

// Local request boundaries contain event-loop and ORM waits, not SQL time alone.
export function schedulerTiming(rows) {
  assert.equal(rows.length,176)
  const solo=[], mixed=[]
  for (const [i,row] of rows.entries()) {
    const [n,slot,writers,entry,schema,after,pre,lease,finish] = row
    assert.equal(row.length,9)
    assert.equal(n,Math.floor(i/2))
    const concurrent = i%2!==n%2
    assert.equal(slot,concurrent?3-n%4:0)
    assert.equal(writers,concurrent?4:1)
    assert(row.slice(3).every(x=>Number.isSafeInteger(x) && x>0))
    const admission = entry+schema+after
    const total = admission+pre+lease+finish
    assert(Number.isSafeInteger(total))
    if (n>=8) (concurrent?mixed:solo).push({entry,schema,admission,lease,other:pre+finish,total})
  }
  const keys = Object.keys(solo[0])
  function describe(group) {
    const p = (key,q)=>rank(group.map(x=>x[key]),q)
    const high = p('total',0.95)
    const tail = group.filter(x=>x.total>=high)
    const sum = key=>tail.reduce((s,x)=>s+x[key],0)
    return {tail:tail.length,parts:Object.fromEntries(keys.map(key=>[key,{
      p50:p(key,0.5)/1e6,p95:p(key,0.95)/1e6,share:sum(key)/sum('total'),
    }]))}
  }
  const slower = Object.fromEntries(keys.map(k=>[k,mixed.filter((m,i)=>m[k]>solo[i][k]).length]))
  return {pairs:solo.length,solo:describe(solo),mixed:describe(mixed),slower}
}

export function auditScheduler(work,bytes) {
  const {raw,peak,candidate,lines,reports} = historyRecords(bytes,'C69')
  assert.equal(reports.length,2)
  const {original} = verifyFixture(reports[0],projections(work))
  assert.deepEqual(reports[1],{completed:0,reads:0,original})
  assert(!lines.some(s=>/^E48_(SCHEMA_CONTROL|HISTORY_PARTS) /.test(s)))
  const tag = 'E48_SCHEDULER_WINDOW '
  const events = lines.filter(x=>x.startsWith(tag))
  assert.equal(events.length,1)
  return {raw,peak,candidate,...schedulerTiming(JSON.parse(events[0].slice(tag.length)))}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  assert(process.argv.length===4 || (process.argv.length===5 && ['--scheduler','C73'].includes(process.argv[4])))
  const [,,work,pipe,mode] = process.argv
  const result = mode==='--scheduler' ? auditScheduler(work,read(pipe)) : auditBurst(work,read(pipe),mode)
  console.log(JSON.stringify(result,null,2))
  if (result.withinTarget===false) process.exitCode = 2
}
