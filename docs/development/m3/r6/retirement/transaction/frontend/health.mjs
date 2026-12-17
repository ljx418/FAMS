import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {isolation,start,vacant} from '../../r6switchServer.ts'
import {effects,seed,routes,drained} from '../../r6switchEvidence.ts'
import {watch} from './drift.mjs'

const lease=process.argv[3]==='lease'
const fixed=lease||process.argv[3]==='fixed'
const healthFix=lease?(await import('./lease-fix.mjs')).leaseFix:(await import('./health-fix.mjs')).healthFix
const version=process.argv[2]
assert(['C','R'].includes(version))
assert.equal(process.argv[fixed?4:3],'service')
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
  fs.writeFileSync('/tmp/target/'+path,fixed?healthFix(version,name,bytes):bytes,{flag:'wx'})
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
    if(lease){
      const {normalizeHealth}=await import('/work/C/scripts/fams-lifecycle-coordination.mjs')
      const status=health.schedulers.alipayResearchWorkflow
      assert.equal(status.config,null)
      assert.equal(status.snapshotAuthorization,null)
      assert.equal(status.lease,null)
      const normalized=normalizeHealth(health,'/work/C/test.db')
      assert.equal(normalized.busy,false)
      const missing=structuredClone(health)
      missing.schedulers.alipayResearchWorkflow=null
      assert.throws(()=>normalizeHealth(missing,'/work/C/test.db'),/Scheduler status unknown: alipayResearchWorkflow/)
    }else if(fixed)assert.equal(health.schedulers.alipayResearchWorkflow,null)
  }
  drained()
  check()
}finally{await live.stop()}

if(fixed){
  vacant()
  const {verifyProfiles}=await import('./cases.mjs')
  const root='/work/'+(version==='C'?'C':'N')+'/backend/dist/'
  const {alipayResearchWorkflowService:service}=await import(root+'services/review/alipayResearchWorkflowService.js')
  const {prisma}=await import(root+'db/prisma.js')
  if(lease){
    const {normalizeHealth}=await import('/work/C/scripts/fams-lifecycle-coordination.mjs')
    const name='alipay_complete_research:default'
    const store=prisma.schedulerLease
    const active=await store.create({data:{name,leaseOwner:'synthetic',leaseExpiresAt:new Date(Date.now()+120000)}})
    const hash=effects()
    const server=await start(version==='C'?'C':'N',4000,()=>assert.equal(effects(),hash))
    try{
      const health=await server.api('/health')
      const row=health.schedulers.alipayResearchWorkflow
      assert.equal(row.config,null)
      assert.equal(row.lease.leaseOwner,'synthetic')
      assert.equal(normalizeHealth(health,'/work/C/test.db').busy,true)
      assert.equal(effects(),hash)
    }finally{await server.stop()}
    assert.deepEqual(await store.findUnique({where:{name}}),active)
    await store.delete({where:{name}})
    console.log({version,idle:true,busy:true,missingRejected:true})
  }
  let config
  try{
    const table=prisma.analysisWorkflowProfile
    config=await service.getConfig('default')
    const where={userId:'default',workflowKey:config.workflowKey}
    const original=await table.findFirstOrThrow({where})
    const read=async rows=>{
      await table.updateMany({where,data:{isActive:false}})
      for(const [i,row] of rows.entries()){
        const data={isActive:true,schedulerEnabled:row.schedulerEnabled,snapshotAuthorizationJson:row.snapshotAuthorizationJson,
          contractHash:row.contractHash==='hash'?original.contractHash:row.contractHash,
          contractJson:row.contractJson==='{}'?original.contractJson:row.contractJson}
        if(i===0&&row.profileVersion==='1')await table.update({where:{id:original.id},data})
        else await table.create({data:{...where,...data,profileVersion:'old-'+i+'-'+row.profileVersion}})
      }
      const hash=effects()
      try{return await service.readHealthConfig('default')}
      finally{assert.equal(effects(),hash)}
    }
    const count=await verifyProfiles(read,assert)
    assert.equal(count,8)
    console.log({version,count})
  }finally{await prisma.$disconnect()}
  const hash=effects()
  const active=await start(version==='C'?'C':'N',4000,()=>assert.equal(effects(),hash))
  try{
    const status=(await active.api('/health')).schedulers.alipayResearchWorkflow
    assert.deepEqual(status.config,config.scheduler)
    assert.equal(status.snapshotAuthorization.valid,false)
    assert.equal(effects(),hash)
  }finally{await active.stop()}
}
