// R6a · 正式产物安装校验：安装 rebuild() 重编出的 C/R（不是临时探针改写的输入），
// 再验证租约语义：健康只读、缺配置不创建、真实状态与租约可见、未知调度器拒绝维护。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {isolation,start,vacant} from '../../r6switchServer.ts'
import {effects,seed,routes,drained} from '../../r6switchEvidence.ts'

const version=process.argv[2]
assert(['C','R'].includes(version))
assert.equal(process.argv[3],'service')
assert.equal(process.cwd(),'/work/C/backend')
assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(s=>s.split(':')[0].trim()),['lo'])

const sha=bytes=>createHash('sha256').update(bytes).digest('hex')

// 正式重编 + C/R 安装校验 + 三段固定摘要
const {rebuild}=await import('./rebuild.mjs')
const built=rebuild()
const scheduler='backend/dist/services/review/alipayResearchWorkflowScheduler.js'

// 正式产物必须携带租约修复：与 health-fix 临时探针产物逐字节不同
const {healthFix}=await import('./health-fix.mjs')
const schedName=scheduler.slice(13)
const formalC=built.files.get('C/'+scheduler)
const formalR=built.files.get('R/'+scheduler)
assert.ok(formalC,'正式重编应产生调度器 C 产物')
assert.ok(formalR,'正式安装应产生调度器 R 产物')
assert.notEqual(sha(formalC),sha(healthFix('C',schedName,fs.readFileSync('/work/inputs/C/'+schedName))),'正式 C 仍是 health-fix 探针产物')
assert.notEqual(sha(formalR),sha(healthFix('R',schedName,fs.readFileSync('/work/inputs/R/'+schedName))),'正式 R 仍是 health-fix 探针产物')
const rText=formalR.toString()
assert.ok(rText.includes('config?.scheduler ?? null'),'R 产物缺少租约修复（scheduler 可空）')
assert.ok(rText.includes('config?.snapshotAuthorization ?? null'),'R 产物缺少租约修复（snapshotAuthorization 可空）')
assert.ok(!rText.includes('if (!config) return null'),'R 产物仍保留缺配置提前返回')

// 安装正式产物：重编变化的文件取 overlay，其余取固定输入；逐项核对重算后的 pin
const source=name=>version==='C'&&name==='phase-read-manifest.json'
  ?new URL('../manifest.json',import.meta.url)
  :'/work/inputs/'+version+'/'+name
for(const row of built.rows){
  if(!row[version]||!row.path.startsWith('backend/dist/'))continue
  const name=row.path.slice(13)
  const bytes=built.files.get(version+'/'+row.path)??fs.readFileSync(source(name))
  assert.equal(sha(bytes),row[version].sha256,name)
  assert.equal(bytes.length,row[version].bytes,name)
  fs.mkdirSync('/tmp/target/'+row.path.slice(0,row.path.lastIndexOf('/')),{recursive:true})
  fs.writeFileSync('/tmp/target/'+row.path,bytes,{flag:'wx'})
}

isolation('installed')
vacant()
await seed()
const before=effects()
const check=()=>assert.equal(effects(),before)
const tree=version==='C'?'C':'N'
const live=await start(tree,4000,check)
let idle,missingRejected
try{
  await routes(live)
  check()
  const health=await live.api('/health')
  assert.equal(health.schemaVersion,'fams.health.v1')
  const status=health.schedulers.alipayResearchWorkflow
  // 缺配置：只读可见，不创建配置
  assert.equal(status.config,null)
  assert.equal(status.snapshotAuthorization,null)
  assert.equal(status.lease,null)
  const {normalizeHealth}=await import('/work/C/scripts/fams-lifecycle-coordination.mjs')
  assert.equal(normalizeHealth(health,'/work/C/test.db').busy,false)
  idle=true
  // 未知调度器状态：拒绝维护
  const missing=structuredClone(health)
  missing.schedulers.alipayResearchWorkflow=null
  assert.throws(()=>normalizeHealth(missing,'/work/C/test.db'),/Scheduler status unknown: alipayResearchWorkflow/)
  missingRejected=true
  drained()
  check()
}finally{await live.stop()}

// 真实租约可见，且读取不产生副作用
const root='/work/'+tree+'/backend/dist/'
const {alipayResearchWorkflowService:service}=await import(root+'services/review/alipayResearchWorkflowService.js')
const {prisma}=await import(root+'db/prisma.js')
const {normalizeHealth}=await import('/work/C/scripts/fams-lifecycle-coordination.mjs')
const name='alipay_complete_research:default'
const store=prisma.schedulerLease
const active=await store.create({data:{name,leaseOwner:'synthetic',leaseExpiresAt:new Date(Date.now()+120000)}})
const leaseHash=effects()
const server=await start(tree,4000,()=>assert.equal(effects(),leaseHash))
let busy
try{
  const health=await server.api('/health')
  const row=health.schedulers.alipayResearchWorkflow
  assert.equal(row.config,null)
  assert.equal(row.lease.leaseOwner,'synthetic')
  assert.equal(normalizeHealth(health,'/work/C/test.db').busy,true)
  assert.equal(effects(),leaseHash)
  busy=true
}finally{await server.stop()}
assert.deepEqual(await store.findUnique({where:{name}}),active)
await store.delete({where:{name}})

// 画像读取契约：空数组返回 null，旧版/错哈希/错 JSON/两条活跃一律拒绝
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
    const snapshot=effects()
    try{return await service.readHealthConfig('default')}
    finally{assert.equal(effects(),snapshot)}
  }
  const {verifyProfiles}=await import('./cases.mjs')
  const count=await verifyProfiles(read,assert)
  assert.equal(count,8)
}finally{await prisma.$disconnect()}

const finalHash=effects()
const final=await start(tree,4000,()=>assert.equal(effects(),finalHash))
try{
  const status=(await final.api('/health')).schedulers.alipayResearchWorkflow
  assert.deepEqual(status.config,config.scheduler)
  assert.equal(status.snapshotAuthorization.valid,false)
  assert.equal(effects(),finalHash)
}finally{await final.stop()}

console.log(JSON.stringify({version,formal:true,idle,busy,missingRejected,count:8}))
