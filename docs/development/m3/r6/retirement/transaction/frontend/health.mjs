import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {isolation,start,vacant} from '../../r6switchServer.ts'
import {effects,seed,routes,drained} from '../../r6switchEvidence.ts'
import {watch} from './drift.mjs'

const version=process.argv[2]
assert(['C','R'].includes(version))
assert.equal(process.argv[3],'service')
assert.equal(process.cwd(),'/work/C/backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(s=>s.split(':')[0].trim()),['lo'])
const rows=fs.readFileSync(new URL('../rows.json',import.meta.url))
const sha=bytes=>createHash('sha256').update(bytes).digest('hex')
assert.equal(sha(rows),'2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401')
for(const {path,[version]:pin} of JSON.parse(rows)){
  if(!pin||!path.startsWith('backend/dist/'))continue
  const name=path.slice(13)
  const bytes=fs.readFileSync(version==='C'&&name==='phase-read-manifest.json'?new URL('../manifest.json',import.meta.url):'/work/inputs/'+version+'/'+name)
  assert.equal(sha(bytes),pin.sha256,name)
  fs.mkdirSync('/tmp/target/'+path.slice(0,path.lastIndexOf('/')),{recursive:true})
  fs.writeFileSync('/tmp/target/'+path,bytes,{flag:'wx'})
}
isolation('installed')
vacant()
await seed()
const before=effects()
const check=()=>assert.equal(effects(),before)
const live=await start(version==='C'?'C':'N',4000,check)
try{
  await routes(live)
  check()
  for(let i=1;i<=2;i++){
    const diff=watch()
    const health=await live.api('/health')
    assert.equal(health.schemaVersion,'fams.health.v1')
    diff(version+' health '+i)
  }
  drained()
  check()
}finally{await live.stop()}
