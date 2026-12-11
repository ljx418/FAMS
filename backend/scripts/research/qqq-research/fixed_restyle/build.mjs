import fs from 'node:fs';import path from 'node:path';import crypto from 'node:crypto';import {spawnSync} from 'node:child_process';
import {build} from '/work/frontend/node_modules/vite/dist/node/index.js';
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1'||process.cwd()!=='/repo/backend')throw Error('ISOLATION_CWD');
const front='/work/frontend',out='/work/candidate',sha=b=>crypto.createHash('sha256').update(b).digest('hex'),ledger=JSON.parse(fs.readFileSync('/work/stage-at-start.json'));
fs.mkdirSync(out);
const inventory=root=>{const result={};function walk(p,prefix=''){for(const e of fs.readdirSync(p,{withFileTypes:true})){if(e.isSymbolicLink())throw Error('LINK');const n=prefix+e.name;if(e.isDirectory())walk(p+'/'+e.name,n+'/');else{const b=fs.readFileSync(p+'/'+e.name);result[n]={bytes:b.length,sha256:sha(b)}}}}walk(root);return result};
const allowed=['frontend/tailwind.config.js','frontend/postcss.config.js','frontend/src/qqq-app-integration/UsIndexResearchPage.tsx'],patches=[];
for(const [n,m] of Object.entries(ledger.frontendSnapshot)){const b=fs.readFileSync('/work/'+n);if(!allowed.includes(n)&&sha(b)!==m.sha256)throw Error('UNRELATED_SOURCE:'+n);if(allowed.includes(n))patches.push({path:n,before:m.sha256,after:sha(b)});const dest=out+'/source/'+n;fs.mkdirSync(path.dirname(dest),{recursive:true});fs.writeFileSync(dest,b)}
const t=spawnSync('node',[front+'/node_modules/typescript/bin/tsc','--noEmit','--pretty','false','--jsx','react-jsx','--module','esnext','--moduleResolution','bundler','--target','es2022','--lib','es2022,dom,dom.iterable','--esModuleInterop','--skipLibCheck',front+'/src/qqq-app-integration/UsIndexResearchPage.tsx'],{encoding:'utf8'});fs.writeFileSync('/work/target-types.log',(t.stdout||'')+(t.stderr||''));if(t.status!==0)throw Error('TARGET_TYPES');
// Decisive negative control: old config content resolves against this backend cwd.
const postcss=(await import(front+'/node_modules/postcss/lib/postcss.mjs')).default,tw=(await import(front+'/node_modules/tailwindcss/lib/index.js')).default;
const cfg=(await import(front+'/tailwind.config.js')).default,old={...cfg,content:cfg.content.files};
const bad=await postcss([tw(old)]).process('@tailwind utilities;',{from:'/repo/backend/cwd-negative.css'});if(bad.css.includes('.h-14')||bad.css.includes('.md\\:flex'))throw Error('NEGATIVE_NOT_FALSIFYING');fs.writeFileSync('/work/negative-cwd.css',bad.css);
process.env.FAMS_QQQ_APP_BUILD_ISOLATED='0';
await build({root:front,configFile:front+'/vite.config.ts',cacheDir:'/work/vite-cache',build:{outDir:out+'/normal-build',emptyOutDir:true,sourcemap:false},logLevel:'warn'});
const files=inventory(out+'/normal-build'),css=Object.keys(files).filter(n=>n.endsWith('.css')).map(n=>fs.readFileSync(out+'/normal-build/'+n,'utf8')).join('\n');
const utilities=['.hidden{','.flex{','.h-14{','.min-h-screen{','.md\\:flex{','.md\\:hidden{'];for(const s of utilities)if(!css.includes(s))throw Error('MISSING_UTILITY:'+s);
const manifest={schema:'qqq.layout.restyle.build.v1',packet:ledger.packetManifestSHA256,files};fs.writeFileSync(out+'/normal-build/build-manifest.json',JSON.stringify(manifest,null,2)+'\n');
const receipt={state:'PASSED',buildSHA256:sha(fs.readFileSync(out+'/normal-build/build-manifest.json')),assets:Object.keys(files).length,targetTypes:true,foreignCwd:process.cwd(),negativeControlOldMissingUtilities:true,utilities,patches,unchangedSources:Object.keys(ledger.frontendSnapshot).length-allowed.length,financialExecutions:0};fs.writeFileSync(out+'/build-receipt.json',JSON.stringify(receipt,null,2)+'\n');console.log(JSON.stringify(receipt));
