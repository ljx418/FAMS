import { mkdirSync, writeFileSync, readdirSync, readFileSync, symlinkSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { build } from '/repo/frontend/node_modules/vite/dist/node/index.js'
import { hash, RESULT_HASH } from './store.mjs'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const root='/work/ui';mkdirSync(root,{recursive:true})
if(!existsSync(root+'/src'))symlinkSync('/repo/frontend/src/qqq-research',root+'/src')
if(!existsSync(root+'/node_modules'))symlinkSync('/repo/frontend/node_modules',root+'/node_modules')
writeFileSync(root+'/index.html','<!doctype html><html lang="zh-CN"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="referrer" content="no-referrer"><link rel="icon" href="data:,"><title>QQQ固定规则研究 · FAMS</title></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>')
await build({configFile:false,root,cacheDir:'/work/vite-cache',build:{outDir:'/work/build',emptyOutDir:true,sourcemap:false},logLevel:'warn'})
const files={};function walk(dir,prefix=''){for(const item of readdirSync(dir,{withFileTypes:true})){const name=prefix+item.name,path=join(dir,item.name);if(item.isDirectory())walk(path,name+'/');else{const raw=readFileSync(path);files[name]={bytes:raw.length,sha256:hash(raw)}}}}
walk('/work/build');writeFileSync('/work/build/build-manifest.json',JSON.stringify({schema:'qqq.sealed.product.build.v1',resultManifestSHA256:RESULT_HASH,files},null,2)+'\n')
console.log('BUILD_PASSED',Object.keys(files).length)
