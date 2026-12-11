// Host byte-transport controller only: imports no application, research, database or browser module.
import { cpSync, existsSync, readFileSync, writeFileSync, lstatSync, chmodSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { resolve } from 'node:path'
const repo=process.cwd(),id=process.argv[2],mode=process.argv[3]||'verify'
if(!/^qrp-[A-Za-z0-9._-]{1,75}$/.test(id||'')||!['verify','serve'].includes(mode))throw Error('usage: node backend/scripts/research/qqq-research/sealed_product/prepare.mjs qrp-UNIQUE_ID [verify|serve] (from repo root)')
const base=resolve(process.env.HOME,'.local/share/fams-research/jobs'),work=resolve(base,id)
if(existsSync(work))throw Error('EXISTING_JOB_REFUSED')
const publication=resolve(base,'qqq-real-final-publication-20261116a'),raw=readFileSync(publication+'/result/manifest.json')
if(createHash('sha256').update(raw).digest('hex')!=='57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e')throw Error('SOURCE_MANIFEST_IDENTITY')
const publicationBytes=readFileSync(publication+'/publication-manifest.json')
if(createHash('sha256').update(publicationBytes).digest('hex')!=='7461431e14889cff92fd3d5d458c5a76df844dd3874e9064a97d4b5fa604d3a3')throw Error('SOURCE_PUBLICATION_IDENTITY')
const command='until [ -f /work/input-ready ]; do sleep 1; done; exec node /repo/backend/scripts/research/qqq-research/sealed_product/run.mjs '+mode
const child=spawn('bash',[repo+'/scripts/qqq-product-sandbox.sh',id,'--','/bin/bash','-c',command],{stdio:'inherit'})
for(const signal of ['SIGTERM','SIGINT'])process.on(signal,()=>child.kill(signal))
let terminal=false;child.on('exit',()=>{terminal=true})
try{
 for(let i=0;!existsSync(work+'/.qrp-owner');i++){if(terminal||i>=100)throw Error('ISOLATED_LAUNCH_FAILED');await new Promise(r=>setTimeout(r,200))}
 for(const [source,target] of [[publication+'/result',work+'/result'],[repo+'/node_modules/playwright',work+'/browser-modules/playwright'],[repo+'/node_modules/playwright-core',work+'/browser-modules/playwright-core'],[resolve(process.env.HOME,'.cache/ms-playwright/chromium_headless_shell-1248'),work+'/headless-shell']]){
  if(lstatSync(source).isSymbolicLink())throw Error('SOURCE_LINK_REFUSED')
  cpSync(source,target,{recursive:true,force:false,errorOnExist:true})
 }
 chmodSync(work+'/result',0o700)
 writeFileSync(work+'/result/publication-source-manifest.json',publicationBytes,{flag:'wx',mode:0o400})
 chmodSync(work+'/result',0o500)
 writeFileSync(work+'/input-ready','BYTE_TRANSPORT_COMPLETE\n',{flag:'wx'})
 const code=await new Promise(r=>child.on('exit',r));process.exitCode=code??1
}catch(error){child.kill('SIGTERM');throw error}
