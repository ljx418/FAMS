import test from 'node:test'
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'

const load=name=>JSON.parse(readFileSync(new URL(name,import.meta.url)))
const script=fileURLToPath(new URL('./check-perf.mjs',import.meta.url))
function check(change,code){
  const rows=load('./api.json')
  change(rows,rows.find(r=>r.tree==='C'&&r.hotMs))
  const r=spawnSync(process.execPath,[script],{input:JSON.stringify(rows),encoding:'utf8'})
  assert.equal(r.status,code,r.stdout+r.stderr)
}
test('sealed HTTP samples and incomplete or inconsistent controls',()=>{
  check(()=>{},0)
  check(rows=>rows.pop(),2)
  check(rows=>rows.push({}),2)
  check((rows,c)=>{
    c.hotMs.fill(6)
    c.p95Ms=6
    const cmp=rows.find(r=>r.name===c.name&&!r.tree)
    Object.assign(cmp,{cP95Ms:6,ratio:6/cmp.nP95Ms,relativePass:false})
  },1)
  check((rows,c)=>rows.push(c),2)
  check((_,c)=>c.hotMs.pop(),2)
  check((_,c)=>c.hotMs.fill(100),2)
  check((_,c)=>c.failedSamples.push('hot:0'),2)
})
test('paired navigation receipts: same fixtures, three budgets',()=>{
  const [n,c]=load('./navigation.json')
  assert.equal(n.version,'Nbaseline')
  assert.equal(c.version,'Cguard')
  assert.equal(n.synthetic,c.synthetic)
  assert.equal(n.browser,c.browser)
  const paths=Object.keys(n.warm)
  assert.equal(paths.length,3)
  for(const r of [n,c]){
    assert.deepEqual(r.errors,[])
    assert.deepEqual(Object.keys(r.warm),paths)
    for(const k of paths){
      assert(r.cold[k]>0&&r.cold[k]<=3000)
      assert.equal(r.warm[k].length,30)
      assert(r.warm[k].every(t=>Number.isFinite(t)&&t>0))
      assert.equal(r.warm[k].sort((a,b)=>a-b)[28],r.p95[k])
      assert(r.p95[k]<=1000&&r.p95[k]<=n.p95[k]*1.2)
    }
  }
})
