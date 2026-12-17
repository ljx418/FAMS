import { createHash } from 'node:crypto'
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { entities, connections } from './panorama-spec.mjs'

const here = dirname(fileURLToPath(import.meta.url))
export const baseline = {
  'fams-architecture-panorama.html': '93ce901e504ef1a18f66326c78b4db19bf6d1380d68b15998bf9551f89d76c61',
  'panorama-spec.mjs': '8d9d1091a33bdac0588f41d0c1f840f3ebde32f1d00582c714d1b36ad362a0f3',
  'panorama-shell.html.in': 'a517bfff3119061e85928469785387b3fd26f847e91d23955b8f8e92c21ce420',
  'build-panorama.mjs': '9ceb09cd720026fd6fbb9f14c42207fc607428225d79c62b1ab8444b4fdd6d37'
}
const hash = bytes => createHash('sha256').update(bytes).digest('hex')
const fields = (row, required, optional = []) => {
  if (!row || required.some(key => typeof row[key] !== 'string' || !row[key].trim()) ||
      Object.keys(row).some(key => !required.includes(key) && !optional.includes(key))) throw Error('Unexpected or missing snapshot fields')
}
const indexed = rows => {
  if (!Array.isArray(rows)) throw Error('Expected snapshot list')
  const map = new Map(rows.map(row => [row.id, row]))
  if (map.size !== rows.length) throw Error('Duplicate snapshot ID')
  return map
}
const requireDate = (value, limit = value) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(value)) ||
      new Date(value).toISOString().slice(0,10) !== value || value > limit) throw Error('Invalid evidence date')
}
export function validate(snapshot) {
  fields(snapshot,['checkedAt','stopReason'],['lanes','stages','tasks','blockers','agents','assignments','roadmap','delivery'])
  requireDate(snapshot.checkedAt)
  const lanes = indexed(snapshot.lanes)
  const stages = indexed(snapshot.stages)
  if (!snapshot.roadmap || Object.keys(snapshot.roadmap).sort().join() !== [...lanes.keys()].sort().join()) throw Error('Invalid roadmap lanes')
  for (const entries of Object.values(snapshot.roadmap)) {
    indexed(entries)
    if (entries.filter(row=>row.current===true).length!==1) throw Error('Expected one current milestone per lane')
    for (const entry of entries) {
      fields(entry,['id','title','deliver','gap','accept'],['current','stages'])
      if (typeof entry.current!=='boolean' || !Array.isArray(entry.stages) || !entry.stages.length ||
          entry.stages.some(id=>!stages.has(id))) throw Error('Invalid roadmap milestone')
    }
  }
  const blockers = indexed(snapshot.blockers)
  const tasks=indexed(snapshot.tasks), agents=indexed(snapshot.agents)
  if (snapshot.delivery) {
    const {rows, current, sessions, observed} = snapshot.delivery
    if (!observed.startsWith(snapshot.checkedAt) || !rows.some(row=>row[0]===current)) throw Error('Stale delivery snapshot')
    for (const id of Object.keys(sessions)) if (!agents.has(id)) throw Error('Unknown delivery seat')
    const coverage = new Set()
    for (const row of rows) {
      if (row.length!==11 || !/^M[1-5]$/.test(row[0]) || !row[9] ||
          !/^S-[A-F] \d{3}(,\d{3})* E\d+(,E\d+)*$/.test(row[10]) ||
          row.slice(0,9).some(v=>typeof v!=='string'||!v.trim()) ||
          (row[9] && !tasks.has(row[9])) ||
          row[4].split(' ').some(id=>!entities.some(e=>e.id===id))) throw Error('Invalid delivery row')
      coverage.add(row[0])
      for (const key of row[10].split(/[ ,]/)) coverage.add(key)
    }
    const expected = ['S-A','S-B','S-C','S-D','S-E','S-F','M1','M2','M3','M4','M5',
      ...Array.from({length:28},(_,i)=>String(i+1).padStart(3,'0')),
      ...Array.from({length:10},(_,i)=>'E'+(i+1))]
    if (coverage.size!==expected.length || expected.some(id=>!coverage.has(id))) throw Error('Incomplete delivery coverage')
  }
  for (const agent of agents.values()) {
    fields(agent,['id','lane','name','scope','date'],['terminal'])
    requireDate(agent.date,snapshot.checkedAt)
    if (!lanes.has(agent.lane) || (agent.terminal && !/^term_[0-9a-f-]+$/.test(agent.terminal))) throw Error('Invalid seat')
  }
  for (const [task,agent] of Object.entries(snapshot.assignments)) {
    if (!tasks.has(task) || !agents.has(agent) || tasks.get(task).lane!==agents.get(agent).lane) throw Error('Invalid seat assignment')
  }
  if ([...lanes.keys()].sort().join() !== 'engineering,ops,research' ||
      [...stages.keys()].sort().join() !== 'S-A,S-B,S-C,S-D,S-E,S-F') throw Error('Incomplete domain or stage coverage')
  for (const lane of lanes.values()) {
    fields(lane,['id','title','owner','checkedAt'],['reverified'])
    requireDate(lane.checkedAt,snapshot.checkedAt)
    if (typeof lane.reverified !== 'boolean') throw Error('Missing lane verification status')
  }
  for (const stage of stages.values()) fields(stage,['id','goal','prd','gap','next'])
  for (const blocker of blockers.values()) {
    fields(blocker,['id','action','impact','root','certainty','owner','resume','authority','independent'],['options'])
    if (!Array.isArray(blocker.options) || !blocker.options.length) throw Error('Missing blocker options')
    for (const option of blocker.options) fields(option,['name','cost','risk'])
  }
  for (const task of snapshot.tasks) {
    fields(task,['id','lane','stage','title','owner','scope','write','state','date','evidence','next','accept'],
      ['nodes','edges','ref','blocker','proof'])
    requireDate(task.date,snapshot.checkedAt)
    if (!lanes.has(task.lane) || !stages.has(task.stage)) throw Error('Unknown domain or stage')
    if (!['blocked','planned','ready','sent','accepted','active','review','verified'].includes(task.state)) throw Error('Unknown task state')
    if (task.state === 'blocked' ? !blockers.has(task.blocker) : task.blocker !== undefined) {
      throw Error('Missing or inappropriate blocker')
    }
    if (!['nodes','edges'].every(key => Array.isArray(task[key]) && task[key].every(x => typeof x === 'string'))) throw Error('Invalid topology references')
    if (task.ref && !/^(?:task|msg|ctx)_[a-z0-9]+(?: \/ (?:task|msg|ctx)_[a-z0-9]+)*$/.test(task.ref)) throw Error('Invalid receipt reference')
    if (['sent','accepted','active','verified'].includes(task.state) && !task.ref) throw Error('Missing receipt')
    if (['accepted','active','verified'].includes(task.state)) {
      const expected = {accepted:'accepted',active:'started',verified:'verified'}[task.state]
      if (!task.ref.includes('msg_') || task.proof !== expected) throw Error('State lacks matching evidence type')
    }
  }
}

export function build(output = join(here,'fams-development-overview.html'), check = false) {
  const frozen = Object.entries(baseline).map(([file, expected]) => {
    const path = join(here,file)
    const bytes = readFileSync(path)
    if (hash(bytes) !== expected) throw Error('Frozen architecture changed: '+file)
    return {path,bytes,expected}
  })
  const checkpoint = readFileSync(join(here,'../../FAMS_PLATFORM_COORDINATION_CHECKPOINT.md'),'utf8')
  const match = [...checkpoint.matchAll(/<!-- FAMS_STATUS_BEGIN -->\r?\n```json\r?\n([\s\S]*?)\r?\n```\r?\n<!-- FAMS_STATUS_END -->/g)]
  if (match.length !== 1) throw Error('Expected one checkpoint snapshot')
  const snapshot = JSON.parse(match[0][1])
  validate(snapshot)
  const graph = {nodes:entities.map(({id})=>id),edges:connections.map(({id,from,to})=>({id,from,to}))}
  const payload = JSON.stringify({snapshot,graph,base:frozen[0].bytes.toString('base64')}).replaceAll('<','\\u003c')
  const template = readFileSync(join(here,'development-overview.html.in'),'utf8')
  const html = template.replace('/*__OVERVIEW_DATA__*/',()=>payload)
  if (check) {
    if (!existsSync(output) || readFileSync(output,'utf8') !== html) throw Error('Overview is stale')
    return
  }
  const temp = output+'.'+process.pid+'.tmp'
  try {
    writeFileSync(temp,html,{flag:'wx'})
    for (const {path,expected} of frozen) if (hash(readFileSync(path)) !== expected) throw Error('Frozen architecture changed before publication')
    renameSync(temp,output)
  } finally { rmSync(temp,{force:true}) }
}
if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  build(undefined,process.argv.includes('--check'))
}
