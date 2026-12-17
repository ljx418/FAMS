import fs from 'node:fs'
import {execFileSync} from 'node:child_process'
import {dirname} from 'node:path'
import {fileURLToPath} from 'node:url'
import {createHash} from 'node:crypto'
import assert from 'node:assert/strict'

const work=process.argv[2]
assert.match(work,/^\/home\/administrator\/\.local\/state\/fams\/r2-replay\.[a-zA-Z0-9]{8}$/)
const dest=work+'/C/backend/tests/retire19/frontend'
const here=dirname(fileURLToPath(import.meta.url))
assert.equal(fs.realpathSync(dirname(dest)),dirname(dest))
const files=['preview.mjs','runtime.mjs','joint.mjs','session.mjs','browser.mjs','drift.mjs','health.mjs','cases.mjs','list-probe.mjs','list-check.mjs','compile.mjs','rebuild.mjs','pins-probe.mjs','check-delta.mjs','compose.mjs','lease-fix.mjs','lease-verify.mjs','health-fix.mjs','health-build.mjs','guard.mjs','outage.mjs','proxy.mjs','served.mjs','inputs.sha256',
  // 包 B 运行文件与必要测试（唯一增补；run.mjs 由仓库 D/prepare.mjs 逐字复制，不在此处改写）
  'b-partition.mjs','b-monitor.mjs','b-measure.mjs','b-guard-exit.mjs',
  'b-partition.test.mjs','b-monitor.test.mjs','b-measure.test.mjs','b-wiring.test.mjs','b-guard-exit.test.mjs'].map(f=>[here+'/'+f,f])
for(const name of ['compare.mjs','steps.mjs'])files.push([here+'/../../../scope/'+name,name])
for(const name of ['legacy.sha256','research.sha256'])files.push([work+'/'+name,name])
for(const row of fs.readFileSync(here+'/inputs.sha256','utf8').trim().split('\n')){
  const [hash,file]=row.split('  ')
  assert.match(file,/^(frontend|backend)\/[\w./-]+$/)
  if(file==='frontend/src/qqq-six-chart/main.tsx'){
    const ref='d8e122a2db4b25c7b46e5746a82daf314fd7bf34:'+file
    const original=execFileSync('git',['cat-file','blob',ref],{encoding:'utf8'})
    assert.equal(createHash('sha256').update(original).digest('hex'),'22c5a77a3746029d203586e36db37cd93fe7608e7af51551b941354dfd7e92b3')
    const accepted=original.replace('import {useEffect','import React,{useEffect')
      .replace('series:accounts.map((a:any)=>','series:accounts.map((a:any,i:number)=>')
    assert.equal(createHash('sha256').update(accepted).digest('hex'),hash)
    files.push([null,'inputs/'+file,accepted])
    continue
  }
  assert.equal(fs.realpathSync(file),process.cwd()+'/'+file)
  assert.equal(createHash('sha256').update(fs.readFileSync(file)).digest('hex'),hash,file)
  files.push([file,'inputs/'+file])
}
fs.mkdirSync(dest,{mode:0o700})
for(const [src,name,data] of files){
  fs.mkdirSync(dirname(dest+'/'+name),{recursive:true})
  if(src)fs.copyFileSync(src,dest+'/'+name,fs.constants.COPYFILE_EXCL)
  else fs.writeFileSync(dest+'/'+name,data,{flag:'wx'})
}
