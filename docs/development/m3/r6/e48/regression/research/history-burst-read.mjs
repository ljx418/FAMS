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

export function auditBurst(work,bytes) {
  const {raw,peak,candidate,lines,reports} = historyRecords(bytes,'C69')
  assert(!lines.some(s=>/^E48_(SCHEMA_CONTROL|HISTORY_PARTS) /.test(s)))
  return {raw,peak,candidate,...evaluateBurst(reports,projections(work))}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length,4)
  const result = auditBurst(process.argv[2],read(process.argv[3]))
  console.log(JSON.stringify(result,null,2))
  if (!result.withinTarget) process.exitCode = 2
}
