import {readFileSync,existsSync} from 'node:fs'
import {strict as assert} from 'node:assert'
import {components} from './r1-model.mjs'
import {contracts,journeys,byId,kinds} from './contracts.mjs'
import {entities,connections} from './panorama-spec.mjs'
const read=s=>readFileSync(new URL(s,import.meta.url),'utf8')
const base=JSON.parse(read('../m3/domains.architecture.json'))
const migration=JSON.parse(read('migration.json'))
const prd=read('../../FAMS_INVESTMENT_PLATFORM_PRD.md')
const testPlan=read('../m3/ROLLOUT.md')
const setEqual=(a,b)=>assert.deepEqual([...a].sort(),[...b].sort())
export function assemble(agents,blocks){
  const domains=base.components
  const packages=testPlan.split('\n').filter(row=>/^\| (R[2-6][a-z]|M[45]\.\d|波动（)/.test(row)).map(row=>{
    const cells=row.split('|').slice(1,-1).map(s=>s.trim().replaceAll('`',''))
    const stage=cells[0].startsWith('波动')?'M4':cells[0].slice(0,2)
    const nodes=Array.from(cells[1].matchAll(/([a-z]+):([a-z]+)/g),([,d,id])=>{
      assert.equal(byId[id]?.domain,d,id)
      if(!byId[id].phases.includes(stage))byId[id].phases.push(stage)
      return id
    })
    return {stage,cells,nodes}
  })
  setEqual([...new Set(packages.flatMap(p=>p.nodes))],components.map(c=>c.id))
  const ids=components.map(c=>c.id)
  assert.equal(ids.length,new Set(ids).size)
  assert.equal(domains.length,8)
  setEqual(migration.nodes.map(x=>x.id),entities.map(x=>x.id))
  setEqual(migration.edges.map(x=>x.id),connections.map(x=>x.from+'>'+x.to))
  const checkFile=f=>assert(f&&existsSync(new URL('../../../'+f,import.meta.url)),f)
  for(const x of [...migration.nodes,...migration.edges]){
    assert(x.targets.length&&x.targets.every(k=>byId[k])&&x.action&&x.test&&x.impact&&x.reason&&x.stage&&x.owner,x.id)
    checkFile(x.source)
  }
  const blockMap={'r6-rollback':'publish verify transaction archive','r6-ui-bplus':'web review position verify','r6-capacity':'publish verify','r6-m4-prompt':'publish verify','nav-unit':'fills cash transaction','ap-binding':'auth position runner','ap-nav':'performance position risk',samples:'rrg experiment backtest'}
  for(const b of blocks)assert(blockMap[b.id],b.id)
  for(const c of components){
    assert(domains.some(d=>d.id===c.domain)&&c.owners.every(x=>agents[x])&&c.error&&c.parts.length>=2,c.id)
    checkFile(c.source)
    c.blockers=blocks.filter(b=>blockMap[b.id].split(' ').includes(c.id)).map(b=>b.id)
    c.old=migration.nodes.filter(n=>n.targets.includes(c.id)).map(n=>n.id)
    c.status=c.blockers.length?'局部受阻':c.old.length?'有现状映射':'待补适配'
    c.target='R1/'+c.domain+'/'+c.id
  }
  const key=new Map(contracts.map(c=>[c.id,c]))
  assert.equal(key.size,contracts.length)
  for(const c of components)assert(contracts.some(e=>e.from===c.id||e.to===c.id),c.id)
  for(const j of journeys)assert(j.ids.every(i=>key.has(i)),j.title)
  for(const e of base.connections)assert(contracts.some(c=>byId[c.from].domain===e.from&&byId[c.to].domain===e.to),e.id)
  const scenarios=prd.split('\n').filter(s=>/^\| E\d+\S/.test(s)).map(s=>{
    const [,name,action,range]=s.split('|').map(x=>x.trim())
    return {name,action,ids:range.split('、').flatMap(x=>{const [a,b=a]=x.split('–').map(Number);return Array.from({length:b-a+1},(_,i)=>a+i)})}
  })
  assert.equal(scenarios.length,10)
  const trace=prd.split('\n').filter(s=>s.startsWith('| FIP-')).map(line=>{
    const [,id,goal,gate]=line.split('|').map(x=>x.trim())
    const number=Number(id.slice(4))
    const refs=contracts.filter(c=>c.fip.includes(number))
    const cases=scenarios.filter(s=>s.ids.includes(number)).map(s=>s.name)
    const row=testPlan.split('\n').find(s=>s.startsWith('| '+id+' |'))
    assert(refs.length&&cases.length&&row&&goal&&gate,id)
    return {id,goal,gate,cases,plan:row.split('|')[2].trim(),contracts:refs.map(c=>c.id)}
  })
  assert.equal(trace.length,28)
  for(const c of components)assert(contracts.some(x=>x.from===c.id||x.to===c.id))
  const relations=[]
  for(const e of contracts){
    const a=byId[e.from],b=byId[e.to]
    assert(a&&b&&kinds[e.kind]&&e.fip.every(n=>trace[n-1].contracts.includes(e.id)),e.id)
    if(a.domain===b.domain)continue
    const id=a.domain+'>'+b.domain
    let r=relations.find(r=>r.id===id)
    if(!r){
      r={id,from:a.domain,to:b.domain,ids:[],primary:base.connections.some(x=>x.from===a.domain&&x.to===b.domain)}
      relations.push(r)
    }
    r.ids.push(e.id)
  }
  setEqual(relations.flatMap(r=>r.ids),contracts.filter(e=>byId[e.from].domain!==byId[e.to].domain).map(e=>e.id))
  assert.equal(journeys.length,8)
  for(const c of components){
    c.internals=c.parts.map((label,i)=>({id:c.id+'.'+(i+1),label}))
    c.steward={ux:'只持视图，不改业务事实',flow:'运行与报告；事实交资产域',asset:'渠道账本；写经单事务',strategy:'策略版本与政策；执行只产候选',research:'隔离实验与封存，不写生产',model:'点时输入与模型证据，不改持仓',infra:'技术状态与事务，不拥有业务裁决',ops:'运维证据与安装版本，不写账'}[c.domain]
  }
  return {domains,components,contracts,relations,journeys,migration,trace,scenarios,kinds,packages}
}
