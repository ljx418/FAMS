import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { controlManifest, decodeAssembly } from '../../controller/verify.mjs'
import { rank } from '../../performance/statistics.mjs'
import { read } from '../../integration/plan.mjs'
import { projections } from './history-prepare.mjs'

const ns = n => Number.isSafeInteger(n) && n >= 0
const digest = /^[a-f0-9]{64}$/

export function evaluate(reports, expected) {
  assert.equal(reports.length,6)
  const [{installed,original,expected:seen,backup,bytes}] = reports
  assert.match(original,digest)
  assert.match(backup,digest)
  assert(Number.isSafeInteger(bytes) && bytes > 0)
  assert.deepEqual(seen,expected)
  assert.equal(installed.mode,'installed')
  assert.deepEqual(installed.artifacts.map(x=>[x.tree,x.origin]),[['N','/N/backend/dist'],['C','/build.ready']])
  for (const a of installed.artifacts) for (const k of ['entrySha256','wrapperSha256','dailyReviewSha256'])
    assert.match(a[k],digest)
  assert.deepEqual(reports.at(-1),{completed:4,reads:3732,original})
  const starts = [], groups = {NC:{},CN:{}}
  const layout = [['NC','N'],['NC','C'],['CN','C'],['CN','N']]
  for (const [i, pair] of layout.entries()) {
    const run = reports[i+1]
    const {order,tree,ready,samples} = run
    assert.deepEqual([order,tree],pair)
    assert.equal(run.original,original)
    assert(ns(ready) && ready > 0)
    assert.equal(samples.length,933)
    const rows = groups[order][tree] = [[],[],[]]
    let cursor = ready
    for (const [pos, v] of samples.entries()) {
      assert.equal(v.length,3)
      const [path, start, duration] = v
      const round = Math.floor(pos / 3)
      assert.equal(path, (round + pos % 3) % 3)
      assert(ns(start) && start >= cursor && ns(duration) && duration > 0)
      cursor = start+duration
      if (round >= 11) rows[path].push(duration/1e6)
    }
    const first = (samples[0][1]+samples[0][2])/1e6
    const cold = samples.slice(0,3).map(x=>x[2]/1e6)
    starts.push({order,tree,ready:ready/1e6,first,cold,ok:Math.max(ready/1e6,first,...cold)<=3000})
  }
  const summary = []
  for (const order of ['NC','CN','combined']) for (const [i,{id}] of expected.entries()) {
    const p95 = tree => rank((order === 'combined' ? ['NC','CN'] : [order]).flatMap(k=>groups[k][tree][i]),0.95)
    const n = p95('N'), c = p95('C')
    summary.push({order,id,n,c,ratio:c/n,ok:c<=n*1.2 && c<=1000})
  }
  return {original,backup,bytes,reads:3732,starts,summary,withinTarget:starts.every(x=>x.ok)&&summary.every(x=>x.ok)}
}

export function audit(work, bytes) {
  const {lines,peak,raw} = decodeAssembly(bytes,'C60')
  const prefix = 'D47E_LAYERS '
  const layers = lines.filter(x=>x.startsWith(prefix))
  assert.equal(layers.length,1)
  const {candidate,rollback,n} = JSON.parse(layers[0].slice(prefix.length))
  assert(candidate===1 && rollback===0 && n.ok)
  const {N,C} = controlManifest('C60')
  assert.equal(n.digest,N.digest)
  const tag = 'E48_HISTORY_HTTP '
  const reports = lines.filter(x=>x.startsWith(tag)).map(x=>JSON.parse(x.slice(tag.length)))
  return {raw,peak,candidate:C.digest,...evaluate(reports,projections(work))}
}

if (process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) {
  const [,,work,pipe] = process.argv
  const result = audit(work,read(pipe))
  console.log(JSON.stringify(result,null,2))
  if (!result.withinTarget) process.exitCode = 2
}
