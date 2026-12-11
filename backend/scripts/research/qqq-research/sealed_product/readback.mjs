import assert from 'node:assert/strict'
import { readFileSync, readdirSync, lstatSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { hash, RESULT_HASH, PUBLICATION_HASH, regular, Store } from './store.mjs'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const root=resolve(process.argv[2]),expected=process.argv[3]
assert(/^[a-f0-9]{64}$/.test(expected||''))
const raw=regular(root,'product-manifest.json');assert.equal(hash(raw),expected)
const manifest=JSON.parse(raw),actual=[]
function walk(relative=''){
 for(const name of readdirSync(root+'/'+relative)){
  const path=relative+name,stat=lstatSync(root+'/'+path);assert(!stat.isSymbolicLink(),path)
  if(stat.isDirectory())walk(path+'/');else{assert(stat.isFile());assert.equal(stat.mode&0o222,0,'sealed readonly '+path);if(path!=='product-manifest.json')actual.push(path)}
 }
}
walk();assert.deepEqual(actual.sort(),Object.keys(manifest.files).sort())
for(const [name,item] of Object.entries(manifest.files)){const b=regular(root,name);assert.equal(b.length,item.bytes,name);assert.equal(hash(b),item.sha256,name)}
assert.equal(hash(regular(root,'research/manifest.json')),RESULT_HASH)
assert.equal(hash(regular(root,'research/publication-source-manifest.json')),PUBLICATION_HASH)
const store=new Store(root+'/research'),summary=store.json('summary.json'),profiles=store.json('profiles.json')
assert.equal(summary.totalTaskRows,29724);assert.equal(summary.canonicalAccounts,7152);assert.equal(profiles.length,49);assert.equal(summary.all13Configurations.length,13)
assert.deepEqual(summary.taskCounts,{BLOCKED:15906,CENSORED:3528,COMPLETE:9222,NO_TRADE:1068})
const build=JSON.parse(regular(root,'build/build-manifest.json'));assert.equal(build.resultManifestSHA256,RESULT_HASH)
for(const [name,item] of Object.entries(build.files)){const b=regular(root,'build/'+name);assert.equal(b.length,item.bytes);assert.equal(hash(b),item.sha256)}
for(const name of ['api-receipt.json','browser-receipt.json']){const receipt=JSON.parse(regular(root,'evidence/'+name));assert.equal(receipt.state,'PASSED');assert.equal(receipt.resultManifestSHA256,RESULT_HASH)}
const browser=JSON.parse(regular(root,'evidence/browser-receipt.json'));assert.deepEqual(browser.widths.map(w=>w.width),[390,768,1440]);assert.deepEqual(browser.unexpectedRequests,[])
const out={schema:'qqq.sealed.product.readback.v1',state:'PASSED',productManifestSHA256:expected,resultManifestSHA256:RESULT_HASH,filesVerified:actual.length,allReadOnly:true,noLinks:true,exactSet:true,buildAssetsVerified:Object.keys(build.files).length,definitions:profiles.length,taskRows:summary.totalTaskRows,researchRecomputed:false,productionAccess:false}
writeFileSync('/work/product-readback.json',JSON.stringify(out,null,2)+'\n');console.log(JSON.stringify(out))
