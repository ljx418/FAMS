import assert from 'node:assert/strict'
import fs from 'node:fs'
import {createHash} from 'node:crypto'
import {dirname} from 'node:path'
import {spawn} from 'node:child_process'
import {setTimeout as delay} from 'node:timers/promises'
import {verifyServed} from './served.mjs'

import {proxyApi} from './proxy.mjs'

export async function launchPreview(base){
  assert.equal(process.cwd(),'/work/C/backend')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.deepEqual(fs.readFileSync('/proc/net/dev','utf8').trim().split('\n').slice(2).map(s=>s.split(':')[0].trim()),['lo'])
  if(process.env.R6_B_PARTITION==='1'){
    // 包 B：两个分区必须是独立 tmpfs 且容量与裁决方案一致
    const {assertPartition}=await import('./b-monitor.mjs')
    assertPartition({exact:true})
  }
  const read=name=>fs.readFileSync(new URL(name,import.meta.url))
  const sha=data=>createHash('sha256').update(data).digest('hex')
  const root=fs.mkdtempSync('/work/web-')
  const cwd=root+'/frontend'
  const dist=base?'/tmp/target/frontend/dist':cwd+'/dist'
  function put(path,data,hash){
    assert.equal(sha(data),hash,path)
    fs.mkdirSync(dirname(path),{recursive:true})
    fs.writeFileSync(path,data,{flag:'wx'})
  }
  for(const row of read('inputs.sha256').toString().trim().split('\n')){
    const [hash,path]=row.split('  ')
    put(root+'/'+path,read('inputs/'+path),hash)
  }
  fs.symlinkSync('/work/C/frontend/node_modules',cwd+'/node_modules')
  if(base){
    assert.match(base,/^http:\/\/127\.0\.0\.1:\d+$/)
    fs.symlinkSync(dist,cwd+'/dist')
  }
  const manifest=read('../rows.json')
  assert.equal(sha(manifest),'2f17d527c92f0b7299e856349af491d127bb2f6eabbb885c8534c2ca72999401')
  const plan=JSON.parse(read('../plans.json'))[1]
  assert.equal(sha(JSON.stringify(plan)),'bc00cf47145d33f9857e3a7eec42817aef3bd038b1c4aa86d748e04c165dcab8')
  function assets(version){
    assert(['C','R'].includes(version))
    const extra=version==='C'?plan.reuse:plan.retain
    const paths=[]
    for(const row of JSON.parse(manifest)){
      if(!row.path.startsWith('frontend/dist/'))continue
      if(!row[version]&&!extra.includes(row.path))continue
      const name=row.path.slice('frontend/dist/'.length)
      const side=row[version]?version:version==='C'?'R':'C'
      if(base)assert.equal(sha(fs.readFileSync(dist+'/'+name)),row[side].sha256,name)
      else put(dist+'/'+name,fs.readFileSync('/work/inputs/'+(side==='C'?'new':'old')+'/'+name),row[side].sha256)
      paths.push(name)
    }
    assert.equal(paths.length,version==='C'?101:97)
    return paths
  }
  const standalone=base?null:assets(process.argv[2])
  const child=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','3000','--strictPort'],{
    cwd,stdio:'inherit',env:{PATH:'/usr/bin:/bin',HOME:'/tmp',...(base?{VITE_API_PROXY_TARGET:base,VITE_WS_PROXY_TARGET:base.replace('http:','ws:')}:{}),FAMS_RESEARCH_SANDBOX:'platform-candidate-v1'}
  })
  const ended=new Promise((resolve,reject)=>child.once('error',reject).once('exit',(code,signal)=>resolve({code,signal})))
  async function stop(){
    if(child.exitCode===null&&child.signalCode===null)child.kill('SIGTERM')
    const {code,signal}=await ended
    assert(code===0||signal==='SIGTERM')
  }
  async function inspect(version,probe){
    const paths=standalone??assets(version)
    const result=await verifyServed(dist,paths)
    if(base)await probe(proxyApi)
    assert.equal(child.signalCode,null)
    assert.equal(child.exitCode,null)
    console.log(JSON.stringify({version,pid:child.pid,proxy:!!base,...result,index:sha(fs.readFileSync(dist+'/index.html'))}))
    return fs.readFileSync(dist+'/index.html')
  }
  try{
    for(let i=0;i<100;i++){
      assert.equal(child.exitCode,null,'preview exited before ready')
      try{const r=await fetch('http://127.0.0.1:3000/',{signal:AbortSignal.timeout(1000)});await r.arrayBuffer();return {inspect,stop}}
      catch(e){if(e.cause?.code!=='ECONNREFUSED')throw e;await delay(100)}
    }
    throw new Error('preview readiness timeout')
  }catch(error){
    await stop()
    throw error
  }
}
