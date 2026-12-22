import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read } from '../../integration/plan.mjs'
import { rank } from '../../performance/statistics.mjs'
import { historyRecords, verifyFixture } from './history-read.mjs'
import { projections } from './history-prepare.mjs'

const positive = x => Number.isSafeInteger(x) && x > 0
const pathAt = i => (Math.floor(i/3)+i%3)%3
const hot = samples => samples.slice(33)
const sum = numbers => numbers.reduce((a,b)=>a+b,0)
const describe = numbers => [rank(numbers,0.5),rank(numbers,0.95)].map(x=>x/1e6)

export function analyze(records, parts, expected) {
  assert.equal(records.length,4)
  const {original} = verifyFixture(records[0],expected)
  assert.deepEqual(records[3],{completed:2,reads:246,original})
  const service = {}
  for (const [i,tree] of ['N','C'].entries()) {
    const run = records[i+1]
    assert.deepEqual([run.order,run.tree,run.original],['NC',tree,original])
    assert(positive(run.ready))
    let cursor = run.ready
    assert.equal(run.samples.length,123)
    for (const [j,row] of run.samples.entries()) {
      const [index,start,total,server] = row
      assert.equal(row.length,4)
      assert.equal(index,pathAt(j))
      assert(row.slice(1).every(positive) && start >= cursor)
      cursor = start+total
    }
    const warm = hot(run.samples)
    const edge = rank(warm.map(x=>x[2]),0.95)
    const tail = warm.filter(x=>x[2]>=edge)
    service[tree] = {
      client:describe(warm.map(x=>x[2])), server:describe(warm.map(x=>x[3])),
      tail:tail.length, tailServer:describe(tail.map(x=>x[3])),
      pairedTailServerShare:sum(tail.map(x=>x[3]))/sum(tail.map(x=>x[2])),
      serverLonger:warm.filter(x=>x[3]>x[2]).length,
    }
  }

  assert.equal(parts.length,123)
  const rows = parts.map((row,i)=>{
    const [index,before,schema,after,pre,detail,finish,writer] = row
    assert.equal(row.length,8)
    assert.equal(index,pathAt(i))
    assert(row.slice(1).every(positive) && writer <= before)
    const admission = before+schema+after
    const route = admission+pre+detail+finish
    assert(positive(route))
    return {route,admission,writer,schema,otherAdmission:admission-schema-writer,detail,rest:pre+finish}
  })
  const warm = hot(rows)
  const edge = rank(warm.map(x=>x.route),0.95)
  const tail = warm.filter(x=>x.route>=edge)
  const components = {}
  for (const key of Object.keys(rows[0])) {
    components[key] = {
      ms:describe(warm.map(x=>x[key])),
      tailShare:sum(tail.map(x=>x[key]))/sum(tail.map(x=>x.route)),
    }
  }
  return {original,service,tail:tail.length,components}
}

export function auditTrace(work,bytes) {
  const {lines,peak,candidate,raw,reports} = historyRecords(bytes,'C60')
  const tag = 'E48_HISTORY_PARTS '
  const parts = lines.filter(x=>x.startsWith(tag))
  assert.equal(parts.length,1)
  assert(!lines.some(x=>x.startsWith('E48_SCHEMA_CONTROL ')))
  return {raw,peak,candidate,...analyze(reports,JSON.parse(parts[0].slice(tag.length)),projections(work))}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  assert.equal(process.argv.length,4)
  console.log(JSON.stringify(auditTrace(process.argv[2],read(process.argv[3])),null,2))
}
