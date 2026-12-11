import { spawnSync } from 'node:child_process'
import { symlinkSync, existsSync, writeFileSync } from 'node:fs'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
if(!existsSync('/work/node_modules'))symlinkSync('/work/browser-modules','/work/node_modules')
const here='/repo/backend/scripts/research/qqq-research/sealed_product/'
function run(args,name){const result=spawnSync(args[0],args.slice(1),{encoding:'utf8',maxBuffer:8*1024*1024});writeFileSync('/work/'+name+'.stdout',result.stdout||'');writeFileSync('/work/'+name+'.stderr',result.stderr||'');if(result.status!==0)throw Error(`${name} failed: ${result.status}; see /work/${name}.stderr`);console.log(name,'PASSED')}
run(['node','/repo/frontend/node_modules/typescript/bin/tsc','--noEmit','--jsx','react','--module','esnext','--moduleResolution','bundler','--target','es2022','--lib','es2022,dom,dom.iterable','--esModuleInterop','--skipLibCheck','/repo/frontend/src/qqq-research/main.tsx'],'types')
run(['node','--disable-wasm-trap-handler',here+'build.mjs'],'build')
if(process.argv[2]==='serve'){const {makeServer}=await import('./server.mjs');makeServer('/work/result','/work/build').listen(4187,'127.0.0.1',()=>console.log('Namespace-local sealed view http://127.0.0.1:4187; not a host/production endpoint'));}
else{
 run(['node',here+'checks.mjs'],'api')
 const affinity=spawnSync('python3',['-c','import os; print(min(os.sched_getaffinity(0)))'],{encoding:'utf8'});if(affinity.status!==0)throw Error('CPU_AFFINITY_PROBE_FAILED')
 run(['taskset','-c',affinity.stdout.trim(),'node',here+'browser_checks.mjs'],'browser')
 console.log('COMPLETE_ISOLATED_PRODUCT_CHECKS_PASSED')
}
