import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { Script, runInNewContext } from 'node:vm'
import { baseline, build, validate } from './build-development-overview.mjs'

const here = dirname(fileURLToPath(import.meta.url))
const output = 'fams-development-overview.html'
const input = 'build-development-overview.mjs'
const checkpoint = readFileSync(join(here,'../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md'),'utf8')
const block = checkpoint.match(/<!-- FAMS_STATUS_BEGIN -->[\s\S]*?<!-- FAMS_STATUS_END -->/)[0]
const snapshot = () => JSON.parse(block.slice(block.indexOf('{'),block.lastIndexOf('}')+1))
test('delivery plan covers PRD, scenarios, original stages and real evidence references', () => {
  const state = snapshot()
  validate(state)
  for (const id of ['028','E10','S-F']) {
    const copy = structuredClone(state)
    for (const row of copy.delivery.rows) row[10] = row[10].replace(id, 'invalid')
    assert.throws(() => validate(copy))
  }
  const row = state.delivery.rows[0]
  row[9] = 'missing-task'
  assert.throws(() => validate(state), /Invalid delivery row/)
})

const withoutProof = (state, status) => {
  const task = state.tasks[0]
  delete task.blocker
  delete task.proof
  Object.assign(task, {state: status, ref: 'msg_000000000001'})
  return state
}

function embeddedData(script) {
  const line = script.split('\n', 1)[0]
  const prefix = 'const {snapshot,graph,base} = '
  assert.ok(line.startsWith(prefix) && line.endsWith(';'), 'missing overview declaration')
  return JSON.parse(line.slice(prefix.length, -1))
}

test('budget equations in the snapshot do not truncate the embedded JSON', () => {
  const data = {snapshot:{independent:'140,444 + 800 = 141,244 KiB'},graph:{},base:'x=='}
  assert.deepEqual(embeddedData('const {snapshot,graph,base} = ' + JSON.stringify(data) + ';\n'), data)
})

test('committed output matches source, embeds exact frozen bytes and valid viewer script',()=>{
  build(undefined,true)
  const script = readFileSync(join(here,output),'utf8').match(/<script>\n([\s\S]*?)<\/script>/)[1]
  new Script(script)
  const data = embeddedData(script)
  assert.deepEqual(data.snapshot, snapshot())
  assert.deepEqual(Buffer.from(data.base,'base64'),readFileSync(join(here,'fams-architecture-panorama.html')))
  const inner = Buffer.from(data.base,'base64').toString('utf8').match(/^const data = (.+);$/m)
  const svg = JSON.parse(inner[1]).view
  for(const {id} of data.graph.edges) assert.ok(svg.includes('data-edge-id="'+id+'"'),id)
})

test('duplicate, unproved running or verified, future evidence and dead blocker rejected',()=>{
  for(const mutate of [
    s=>s.tasks.push(s.tasks[0]),
    s=>{s.roadmap.ops.find(step=>!step.current).current=true},
    s=>withoutProof(s,'active'),
    s=>withoutProof(s,'verified'),
    s=>{s.assignments['ops-bind']='pp'},
    s=>{s.tasks[0].date='2999-01-01'},
    s=>{s.tasks[0].blocker='unregistered'}
  ]) {
    const s=snapshot();mutate(s);assert.throws(()=>validate(s))
  }
  const unmapped=snapshot()
  unmapped.tasks[0].nodes=['no-such-node']
  assert.doesNotThrow(()=>validate(unmapped))
})

test('overview starts on blockers; details, queues and stages do not stack',()=>{
  class Element {
    children=[]; dataset={}; handlers={}; value=''; hidden=false
    append(...children){this.children.push(...children)}
    replaceChildren(){this.children=[]}
    addEventListener(name,handler){this.handlers[name]=handler}
    click(){this.handlers.click()}
    setAttribute(){}
    focus(){}
  }
  const doc=new Element()
  const elements=new Map()
  doc.getElementById=id=>{
    if(!elements.has(id))elements.set(id,new Element())
    return elements.get(id)
  }
  const tabs=['attention','queues','stages'].map(pane=>Object.assign(new Element(),{dataset:{pane}}))
  doc.querySelectorAll=()=>tabs
  doc.createElement=()=>new Element()
  const script=readFileSync(join(here,output),'utf8').match(/<script>\n([\s\S]*?)<\/script>/)[1]
  const context=runInNewContext(script+'\n;({mountArchitectureSidebar})',{document:doc,TextDecoder,atob,requestAnimationFrame:()=>1})
  const by=doc.getElementById
  assert.equal(by('attention').hidden,false)
  assert.ok(by('queues').hidden && by('stages').hidden && by('focus').hidden)
  assert.equal(by('stages').children.filter(x=>x.className==='current-milestone'&&x.open).length,3)
  by('current-roadmap').click()
  assert.ok(!by('stages').hidden&&by('current-roadmap').hidden)
  tabs[0].click()
  by('attention').children[0].click()
  assert.ok(!by('focus').hidden && by('attention').hidden)
  assert.ok(by('task-detail').children[0].children.filter(x=>x.children[0]?.textContent==='证据、范围与验收').length)
  by('clear').click()
  assert.ok(!by('attention').hidden && by('focus').hidden)
  tabs[1].click()
  assert.ok(!by('queues').hidden && by('attention').hidden && by('stages').hidden)
  assert.equal(by('queues').children.filter(x=>x.open).length,1)
  const ops=by('queues').children[0]
  const state = snapshot()
  for (const id of ['position','volatility']) {
    const seat = state.agents.find(a=>a.id===id)
    const count = state.tasks.filter(t=>state.assignments[t.id]===id).length
    assert.ok(count>0, id)
    assert.ok(ops.children.some(x=>x.children[0]?.textContent?.startsWith(seat.name+'（'+count+'）')))
  }
  tabs[2].click()
  assert.ok(!by('stages').hidden && by('queues').hidden)
  const host=new Element(), nativeDetails=new Element(), nativeHeader=new Element(), viewer=new Element(), toolbar=new Element()
  viewer.querySelectorAll=()=>[toolbar]
  viewer.prepend=item=>viewer.children.unshift(item)
  const shell={head:new Element(),createElement:()=>new Element(),querySelector:()=>nativeHeader,
    getElementById:id=>({details:nativeDetails,viewer}[id])}
  nativeDetails.parentElement=host
  host.classList={add(){}}
  by('side').querySelectorAll=()=>[]
  by('page').classList={add(){}}
  context.mountArchitectureSidebar(shell)
  assert.ok(host.children.includes(by('side')))
  assert.ok(by('entity-drawer').children.includes(nativeDetails))
  assert.ok(!by('entity-drawer').open && !by('entity-drawer').hidden)
  const fold=viewer.children[0]
  assert.equal(fold.id,'fams-architecture-header')
  assert.ok(!fold.open && fold.children.includes(nativeHeader) && fold.children.includes(toolbar))
})

test('invalid snapshot and frozen baseline drift preserve last good output',()=>{
  const root=mkdtempSync(join(tmpdir(),'fams-overview-test-'))
  try {
    const docs=join(root,'docs'), dir=join(docs,'development','architecture')
    mkdirSync(dir,{recursive:true})
    for(const file of [...Object.keys(baseline),input,'development-overview.html.in']) copyFileSync(join(here,file),join(dir,file))
    const state=join(docs,'FAMS_PLATFORM_COORDINATION_CHECKPOINT.md')
    const target=join(dir,output)
    const run=()=>spawnSync(process.execPath,[join(dir,input)],{encoding:'utf8'})
    writeFileSync(state,block)
    assert.equal(run().status,0)
    const previous=readFileSync(target)
    const invalid = JSON.stringify(withoutProof(snapshot(),'active'))
    writeFileSync(state,block.replace(/\{[\s\S]*\}/,()=>invalid))
    assert.match(run().stderr,/State lacks matching evidence type/)
    assert.deepEqual(readFileSync(target),previous)
    writeFileSync(state,block)
    writeFileSync(join(dir,'fams-architecture-panorama.html'),'different bytes')
    assert.match(run().stderr,/Frozen architecture changed/)
    assert.deepEqual(readFileSync(target),previous)
  } finally {rmSync(root,{recursive:true,force:true})}
})
