import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {createHash} from 'node:crypto'
import {execFileSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {compare} from './compare.mjs'
import {steps} from './steps.mjs'
import {checkDelta} from './check-delta.mjs'
import {leaseFix} from './lease-fix.mjs'

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
export function routes(trees,rows){
  const current=new Map(trees.N)
  const plans=[]
  for(const [from,to] of [['N','C'],['C','R'],['R','C']]){
    const {actions,retain}=steps(rows,from,to)
    const changes=[],reuse=[]
    for(const op of actions){
      const existing=current.get(op.path)??null
      if(!op.before && existing && op.path.startsWith('frontend/dist/assets/')){
        assert.deepEqual(existing,op.after)
        reuse.push(op.path)
        continue
      }
      assert.deepEqual(existing,op.before)
      if(op.after) current.set(op.path,op.after)
      else current.delete(op.path)
      changes.push(op)
    }
    for(const [name,pin] of trees[to]) assert.deepEqual(current.get(name),pin,name)
    for(const name of current.keys()) assert(trees[to].has(name)||retain.includes(name),name)
    plans.push({from,to,changes,reuse,retain})
  }
  return plans
}

// 正式重编 + C/R 安装校验 + 三段重算；不含最终摘要固定断言，供 report-only 探针取数。
export function build(){
  assert.equal(process.cwd(),'/work/C/backend')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  const raw=readFileSync(new URL('../rows.json',import.meta.url))
  assert.equal(sha(raw),'2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401')
  const original=JSON.parse(raw)
  const trees=Object.fromEntries(['N','C','R'].map(v=>[v,new Map(original.filter(r=>r[v]).map(r=>[r.path,r[v]]))]))
  assert.deepEqual(compare(trees),original)
  const digest=leg=>sha(JSON.stringify(leg))
  assert.deepEqual(routes(trees,original).map(digest),[
    'ae1af98e9e7d84aee00baf1b36088a8d57a057133fbf0da07a61fcc51ebcdf79',
    'bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8',
    '3dc873406947c2914b400215d1a884f065e4a25435d0495ba6f9d1dcc64b48a9'])
  const changes=JSON.parse(execFileSync(process.execPath,['--max-old-space-size=2600',
    fileURLToPath(new URL('./compile.mjs',import.meta.url)),'--pipe'],
    {stdio:['ignore','pipe','inherit'],maxBuffer:2*1024*1024,timeout:150000}))
  const files=new Map()
  function set(version,path,bytes){
    assert(trees[version].has(path))
    trees[version].set(path,{sha256:sha(bytes),bytes:bytes.length})
    files.set(version+'/'+path,bytes)
  }
  for(const [name,encoded] of Object.entries(changes)){
    const path='backend/dist/'+name
    set('C',path,Buffer.from(encoded,'base64'))
    if(name.endsWith('.js'))set('R',path,leaseFix('R',name,readFileSync('/work/inputs/R/'+name)))
  }
  const rows=compare(trees),delta=checkDelta(original,rows)
  for(const version of ['C','R']){
    const data=readFileSync(version==='C'?new URL('../manifest.json',import.meta.url):'/work/inputs/R/phase-read-manifest.json')
    assert.equal(sha(data),trees[version].get('backend/dist/phase-read-manifest.json').sha256)
    const manifest=JSON.parse(data)
    for(const item of [...manifest.dependencies,...manifest.artifacts]){
      assert.equal(trees[version].get(item.path)?.sha256,item.sha256,item.path)
    }
  }
  const plans=routes(trees,rows)
  const pins={rows:digest(rows),legs:plans.map(digest),counts:plans.map(p=>p.changes.length)}
  return {rows,plans,files,pins,delta}
}

export function rebuild(){
  const {rows,plans,files,pins,delta}=build()
  // 租约修复正式接入后的三段摘要（由 pins-probe.mjs 取得，N 不变、R 仅兼容回退）
  assert.deepEqual(pins,{
    "rows": "8da8a3eb83fa30bbfedace1efc191a5a95134ef26191eb1806c424ce14f559d9",
    "legs": [
      "39702bc6992f25fd7fd7473402380374f9d2d3f1d1f04013a9ea820cdee7310f",
      "d68a2bc575e1d8f922242f96c914166b529d3043c757f25aabaa995db705bee6",
      "c213b3f653c385ce7e35c1270c5a1b8ab2f9a1295ffbf75121f329303eb6f37d"
    ],
    "counts": [
      1963,
      1921,
      1921
    ]
  })
  console.log(JSON.stringify({delta,pins}))
  return {rows,plans,files,pins}
}
if(process.argv[1]===fileURLToPath(import.meta.url))rebuild()
