import fs from 'node:fs';import path from 'node:path';import {spawnSync} from 'node:child_process';import {sha,openStore} from './store.mjs';
import {build} from '/repo/frontend/node_modules/vite/dist/node/index.js';
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1-product')throw Error('FIXED_PRODUCT_ONLY');
const code='/repo/backend/scripts/research/qqq-research/fixed_product',front='/work/frontend',out='/work/candidate',stage=JSON.parse(fs.readFileSync('/repo/docs/audits/qqq-research/631_FIXED_PRODUCT_ATTEMPT_LEDGER.json'));
const store=openStore();fs.mkdirSync(out);fs.mkdirSync(out+'/patches');fs.mkdirSync(out+'/site/assets',{recursive:true});
// This is the only candidate source change besides the two new read-only proxy keys.
const patches=[];
for(const [name,transform] of [
 ['src/qqq-app-integration/UsIndexResearchPage.tsx',()=>fs.readFileSync(code+'/Panel.tsx','utf8')],
 ['vite.config.ts',before=>{const anchor="  '/api/qqq-six': researchProxy,";if(before.split(anchor).length!==2)throw Error('PROXY_ANCHOR');return before.replace(anchor,"  '/api/qqq-fixed': researchProxy,\n  '/qqq-fixed': researchProxy,\n"+anchor)}],
]){
 const p=front+'/'+name,before=fs.readFileSync(p),after=Buffer.from(transform(before.toString()));fs.mkdirSync('/work/baseline-targets/'+path.dirname(name),{recursive:true});fs.writeFileSync('/work/baseline-targets/'+name,before);fs.writeFileSync(p,after);
 const patch=name.replaceAll('/','_')+'.patch',diff=spawnSync('/usr/bin/diff',['-u','--label','a/frontend/'+name,'--label','b/frontend/'+name,'/work/baseline-targets/'+name,p],{encoding:'utf8'});if(diff.status!==1)throw Error('PATCH_DIFF');fs.writeFileSync(out+'/patches/'+patch,diff.stdout);patches.push({path:'frontend/'+name,before:sha(before),after:sha(after),patch});
 fs.mkdirSync('/work/patch-replay/frontend/'+path.dirname(name),{recursive:true});fs.writeFileSync('/work/patch-replay/frontend/'+name,before);const applied=spawnSync('patch',['--batch','--forward','-p1','-i',out+'/patches/'+patch],{cwd:'/work/patch-replay',encoding:'utf8'});if(applied.status!==0||sha(fs.readFileSync('/work/patch-replay/frontend/'+name))!==sha(after))throw Error('PATCH_REPLAY');
}
for(const [name,meta] of Object.entries(stage.frontendSnapshot)){if(patches.some(p=>p.path===name))continue;const b=fs.readFileSync('/work/'+name);if(sha(b)!==meta.sha256||b.length!==meta.bytes)throw Error('NON_QQQ_SOURCE_CHANGED:'+name)}
for(const n of ['app_integration/accepted-app-adapter.mjs','deployment_v2/adapter.mjs','feedback_revision/adapter.mjs']){const target='/work/backend/scripts/research/qqq-research/'+n;fs.mkdirSync(path.dirname(target),{recursive:true});fs.copyFileSync('/repo/backend/scripts/research/qqq-research/'+n,target)}
const types=spawnSync('node',['/repo/frontend/node_modules/typescript/bin/tsc','--noEmit','--pretty','false','--jsx','react-jsx','--module','esnext','--moduleResolution','bundler','--target','es2022','--lib','es2022,dom,dom.iterable','--esModuleInterop','--skipLibCheck',front+'/src/qqq-app-integration/UsIndexResearchPage.tsx'],{encoding:'utf8'});fs.writeFileSync('/work/target-types.log',(types.stdout||'')+(types.stderr||''));if(types.status!==0)throw Error('TARGET_TYPES');
const walk=dir=>{const files={};function visit(p,prefix=''){for(const e of fs.readdirSync(p,{withFileTypes:true})){if(e.name==='node_modules')continue;const n=prefix+e.name;if(e.isDirectory())visit(p+'/'+e.name,n+'/');else{const b=fs.readFileSync(p+'/'+e.name);files[n]={bytes:b.length,sha256:sha(b)}}}}visit(dir);return files};
const hashes={};for(const isolated of [true,false]){
 process.env.FAMS_QQQ_APP_BUILD_ISOLATED=isolated?'1':'0';const name=isolated?'app-build':'normal-build';
 await build({root:front,configFile:front+'/vite.config.ts',cacheDir:'/work/vite-cache',build:{outDir:out+'/'+name,emptyOutDir:true,sourcemap:false},logLevel:'warn'});
 const b=Buffer.from(JSON.stringify({schema:'qqq.fixed.product.frontend.build.v1',isolated,packet:store.identity.publicationManifestSHA256,files:walk(out+'/'+name)},null,2)+'\n');fs.writeFileSync(out+'/'+name+'/build-manifest.json',b);hashes[isolated?'isolatedBuildSHA256':'normalBuildSHA256']=sha(b);console.log(JSON.stringify({phase:'FULL_APP_BUILT',mode:name,manifestSHA256:sha(b)}));
}
fs.writeFileSync(out+'/patches/manifest.json',JSON.stringify(patches,null,2)+'\n');
let html=store.read('result/preview.html').toString();if(html.split('</body>').length!==2)throw Error('PREVIEW_ANCHOR');html=html.replace('</body>','<script type="module" src="assets/embed-bridge.mjs"></script></body>');fs.writeFileSync(out+'/site/preview.html',html);fs.copyFileSync(code+'/embed-bridge.mjs',out+'/site/assets/embed-bridge.mjs');
for(const [name] of Object.entries(stage.frontendSnapshot)){const p=out+'/source/'+name;fs.mkdirSync(path.dirname(p),{recursive:true});fs.copyFileSync('/work/'+name,p)}
const manifest={schema:'qqq.fixed.product.candidate.v1',stage:stage.stage,packet:store.identity.publicationManifestSHA256,...hashes,files:walk(out),sourceSnapshotEntries:Object.keys(stage.frontendSnapshot).length,normalBuildServed:false,patchesReplayed:2,nonQQQSourcesUnchanged:true};fs.writeFileSync(out+'/manifest.json',JSON.stringify(manifest,null,2)+'\n');
const receipt={state:'PASSED',...hashes,candidateManifestSHA256:sha(fs.readFileSync(out+'/manifest.json')),actualFullAppBuild:true,normalBuildServed:false,patchesReplayed:2,targetTypes:true,nonQQQSourcesUnchanged:true,newEconomicExecutions:0,newHTTP:0};fs.writeFileSync('/work/build-receipt.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
