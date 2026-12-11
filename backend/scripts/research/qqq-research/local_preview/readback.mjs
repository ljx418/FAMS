import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const root=path.resolve(process.argv[2]),expected=process.argv[3],sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const rootStat=fs.lstatSync(root);assert(rootStat.isDirectory()&&!rootStat.isSymbolicLink());assert.equal(rootStat.mode&0o222,0)
const raw=fs.readFileSync(root+'/preview-manifest.json');assert.equal(sha(raw),expected);const manifest=JSON.parse(raw),found=[]
function walk(dir=''){for(const name of fs.readdirSync(root+'/'+dir)){const relative=dir+name,stat=fs.lstatSync(root+'/'+relative);assert(!stat.isSymbolicLink());assert.equal(stat.mode&0o222,0);if(stat.isDirectory())walk(relative+'/');else{assert(stat.isFile());if(relative!=='preview-manifest.json')found.push(relative)}}}
walk();assert.deepEqual(found.sort(),Object.keys(manifest.files).sort())
for(const [name,item] of Object.entries(manifest.files)){assert(!name.startsWith('/')&&!name.split('/').includes('..'));const b=fs.readFileSync(root+'/'+name);assert.equal(b.length,item.bytes,name);assert.equal(sha(b),item.sha256,name)}
assert.equal(manifest.productManifestSHA256,'60cfc387aaa821ee484991fc0ca535e6e7a159d36136007794e8b4403f9e0ecf')
assert.equal(sha(fs.readFileSync(root+'/inputs/product-manifest.json')),manifest.productManifestSHA256)
const researchRaw=fs.readFileSync(root+'/inputs/research-manifest.json');assert.equal(sha(researchRaw),'57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e');const research=JSON.parse(researchRaw)
const browser=JSON.parse(fs.readFileSync(root+'/evidence/host-browser-receipt.json')),actual=JSON.parse(fs.readFileSync(root+'/evidence/actual-access-receipt.json')),session=JSON.parse(fs.readFileSync(root+'/evidence/session.json'))
const identity=JSON.parse(fs.readFileSync(root+'/evidence/api-identity.json'))
assert.equal(identity.resultManifestSHA256,'57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e');assert.equal(identity.publicationManifestSHA256,'7461431e14889cff92fd3d5d458c5a76df844dd3874e9064a97d4b5fa604d3a3')
assert.equal(browser.state,'PASSED');assert.deepEqual(browser.widths.map(w=>w.width),[390,768,1440]);for(const w of browser.widths){assert.equal(w.overflow,0);assert.deepEqual(w.consolePageAndRequestErrors,[])}
assert.equal(actual.state,'PASSED');assert.equal(actual.downloads.length,7);assert.equal(actual.windows.state,'PASSED');assert.equal(session.state,'STOPPED');assert.equal(session.exit.code,0)
for(const item of actual.downloads){assert.equal(item.bytes,research.files[item.file].bytes);assert.equal(item.sha256,research.files[item.file].sha256)}
const out={state:'PASSED',previewManifestSHA256:expected,filesVerified:found.length,allReadOnly:true,noLinks:true,exactSet:true,actualHostBrowserWidths:[390,768,1440],downloadsVerified:7,windowsHTTPVerified:true,windowsGUIClaimed:false,previewSessionStopped:true,researchRecomputed:false,productionAccess:false}
fs.writeFileSync('/work/preview-readback.json',JSON.stringify(out,null,2)+'\n');console.log(JSON.stringify(out))
