import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import {spawnSync} from 'node:child_process'
import {build} from '/repo/frontend/node_modules/vite/dist/node/index.js'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const types=spawnSync('node',['/repo/frontend/node_modules/typescript/bin/tsc','--noEmit','--jsx','react','--module','esnext','--moduleResolution','bundler','--target','es2022','--lib','es2022,dom,dom.iterable','--esModuleInterop','--skipLibCheck','/repo/frontend/src/qqq-six-chart/main.tsx'],{encoding:'utf8'});fs.writeFileSync('/work/types.log',(types.stdout||'')+(types.stderr||''));if(types.status!==0)throw Error('SIX_TYPECHECK_FAILED');console.log('SIX_TYPES_PASSED')
const root='/work/six-ui';fs.mkdirSync(root,{recursive:true});for(const [name,target] of [['src','/repo/frontend/src/qqq-six-chart'],['node_modules','/repo/frontend/node_modules']])if(!fs.existsSync(root+'/'+name))fs.symlinkSync(target,root+'/'+name)
fs.writeFileSync(root+'/index.html','<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><link rel="icon" href="data:,"><title>美股指数研究 · FAMS 3.2</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
const output=process.env.SIX_BUILD_OUT||'/work/six-build';if(!output.startsWith('/work/'))throw Error('OUTPUT_SCOPE')
await build({configFile:false,root,cacheDir:'/work/six-vite-cache',build:{outDir:output,emptyOutDir:true},logLevel:'warn'});const files={}
function walk(dir,prefix=''){for(const f of fs.readdirSync(dir,{withFileTypes:true})){const name=prefix+f.name;if(f.isDirectory())walk(path.join(dir,f.name),name+'/');else{const b=fs.readFileSync(path.join(dir,f.name));files[name]={bytes:b.length,sha256:crypto.createHash('sha256').update(b).digest('hex')}}}}walk(output);fs.writeFileSync(output+'/build-manifest.json',JSON.stringify({schema:'qqq.six.build.v1',files},null,2)+'\n');console.log('SIX_BUILD_PASSED',Object.keys(files).length)
