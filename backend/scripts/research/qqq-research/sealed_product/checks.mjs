import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, unlinkSync, symlinkSync, chmodSync } from 'node:fs'
import { gunzipSync, gzipSync } from 'node:zlib'
import { Store, api, regular, unpack, hash, RESULT_HASH } from './store.mjs'
import { makeServer } from './server.mjs'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const root='/work/result',expected=JSON.parse(readFileSync(root+'/summary.json')),store=new Store(root),checks=[]
const rows=name=>readFileSync(root+'/'+name,'utf8').trim().split('\n').map(x=>JSON.parse(x))
const same=(name,a,b)=>{assert.deepEqual(a,b,name);checks.push(name)}
const server=makeServer(root,'/work/build');await new Promise(r=>server.listen(4187,'127.0.0.1',r))
const base='http://127.0.0.1:4187',request=async(path,options)=>fetch(base+path,options)
try{
 same('summary exact sealed object',await (await request('/api/qqq-research/summary')).json(),expected)
 same('49 definitions exact', (await (await request('/api/qqq-research/profiles')).json()).definitions,JSON.parse(readFileSync(root+'/profiles.json')))
 const indexes=[['tasks','task-index.jsonl',29724],['comparisons','comparison-index.jsonl',50316],['canonical','canonical-index.jsonl',7152],['payment-controls','payment-controls.jsonl',4824]]
 // Every persisted row crosses the HTTP pagination boundary, not merely sampled counts.
 for(const [route,name,count] of indexes){
  const source=rows(name);assert.equal(source.length,count)
  for(let offset=0;offset<source.length;offset+=200){const p=await(await request(`/api/qqq-research/${route}?offset=${offset}&limit=200`)).json();assert.equal(p.total,count);assert.deepEqual(p.items,source.slice(offset,offset+200))}
  checks.push(`${route}: all ${count} rows exact through HTTP`)
  console.log('INDEX_PASSED',route,count)
 }
 const tasks=rows('task-index.jsonl'),pairs=rows('comparison-index.jsonl'),canonical=rows('canonical-index.jsonl')
 for(const state of ['COMPLETE','NO_TRADE','BLOCKED','CENSORED']){
  const p=await(await request('/api/qqq-research/tasks?status='+state+'&limit=200')).json();same('state denominator '+state,p.total,expected.taskCounts[state]);same('state rows '+state,p.items,tasks.filter(t=>t.status===state).slice(0,200))
 }
 for(const p of JSON.parse(readFileSync(root+'/profiles.json'))){const q=new URLSearchParams({chain:p.chain,paymentModel:p.paymentModel,config:p.config,months:'12',limit:'200'}),r=await(await request('/api/qqq-research/tasks?'+q)).json();same('definition filter '+p.id,r.items,tasks.filter(t=>t.chain===p.chain&&t.paymentModel===p.paymentModel&&t.config===p.config&&t.months===12).slice(0,200))}
 const alias=tasks.find(t=>t.alias);assert(alias);const controls=rows('payment-controls.jsonl');assert(controls.some(c=>c.sameNAVPath))
 for(const config of [...new Set(canonical.map(r=>r.config))]){
  const row=canonical.find(r=>r.config===config),raw=JSON.parse(gunzipSync(readFileSync(root+'/'+row.blob))),response=await request('/api/qqq-research/account/'+row.economicKey),record=await response.json()
  same('full account projection '+config,record.account,raw.account);assert(!('data' in record));same('projection plan '+config,record.plan,raw.plan);same('projection proof '+config,record.proof,raw.proof);assert.equal(response.headers.get('x-qqq-result-manifest'),RESULT_HASH)
 }
 const pair=pairs.find(p=>p.blob),id=pair.blob.split('/').at(-1).replace('.json.gz','');same('paired metrics exact',await(await request('/api/qqq-research/comparison/'+id)).json(),JSON.parse(gunzipSync(readFileSync(root+'/'+pair.blob))))
 for(const f of ['summary.json','profiles.json','task-index.jsonl','canonical-index.jsonl','comparison-index.jsonl','payment-controls.jsonl','report.md']){
  const r=await request('/api/qqq-research/download?file='+f);assert.equal(r.status,200);same('export bytes '+f,Buffer.from(await r.arrayBuffer()),readFileSync(root+'/'+f))
 }
 for(const method of ['POST','PUT','PATCH','DELETE','OPTIONS'])assert.equal((await request('/api/qqq-research/summary',{method})).status,405)
 for(const path of ['/api/qqq-research/tasks?limit=0','/api/qqq-research/tasks?limit=201','/api/qqq-research/tasks?offset=-1','/api/qqq-research/tasks?chain=C','/api/qqq-research/tasks?chain=A&chain=B','/api/qqq-research/tasks?evil=x','/api/qqq-research/tasks?start=bad','/api/qqq-research/tasks?start=2014-02-30','/api/qqq-research/tasks?start=2014-13-01','/api/qqq-research/report?unexpected=1','/api/qqq-research/download?file=../evidence/fixture.json','/api/qqq-research/account/..%2fsecret'])assert.equal((await request(path)).status,400,path)
 assert.equal((await request('/api/qqq-research/tasks?start=2012-02-29')).status,200)
 for(const path of ['/api/qqq-research/evidence/not-formal','/api/business','/evidence/fixture.json','/api/qqq-research/account/'+'0'.repeat(64)])assert.equal((await request(path)).status,404,path)
 checks.push('write methods, invalid filters/pages/path/export/nonformal reads rejected')
 assert.throws(()=>regular(root,'../summary.json'));assert.throws(()=>regular(root,'/etc/passwd'));assert.throws(()=>unpack(gzipSync(Buffer.alloc(33*1024*1024,32))));checks.push('path and actual unpack 32MiB limit negatives')
 const bad='/work/tamper-controls-'+process.pid;mkdirSync(bad);copyFileSync(root+'/manifest.json',bad+'/manifest.json');copyFileSync(root+'/summary.json',bad+'/summary.json');copyFileSync(root+'/publication-source-manifest.json',bad+'/publication-source-manifest.json');chmodSync(bad+'/manifest.json',0o600);chmodSync(bad+'/summary.json',0o600);chmodSync(bad+'/publication-source-manifest.json',0o600);const control=new Store(bad);same('control positive',control.json('summary.json'),expected)
 writeFileSync(bad+'/summary.json','{}');assert.throws(()=>control.json('summary.json'),/RESULT_IDENTITY_MISMATCH/)
 unlinkSync(bad+'/summary.json');symlinkSync(root+'/summary.json',bad+'/summary.json');assert.throws(()=>control.json('summary.json'),/SYMLINK_REJECTED/);unlinkSync(bad+'/summary.json');assert.throws(()=>control.json('summary.json'))
 writeFileSync(bad+'/manifest.json','{}');assert.throws(()=>new Store(bad),/MANIFEST_IDENTITY_MISMATCH/)
 for(const route of ['/identity','/evidence'])assert.throws(()=>api(control,route,new URLSearchParams()),/MANIFEST_IDENTITY_MISMATCH/)
 copyFileSync(root+'/manifest.json',bad+'/manifest.json');writeFileSync(bad+'/publication-source-manifest.json','{}');assert.throws(()=>new Store(bad),/PUBLICATION_IDENTITY_MISMATCH/)
 for(const route of ['/identity','/evidence'])assert.throws(()=>api(control,route,new URLSearchParams()),/PUBLICATION_IDENTITY_MISMATCH/)
 unlinkSync(bad+'/publication-source-manifest.json');assert.throws(()=>new Store(bad));checks.push('both physical manifests required; drift closes identity/evidence/summary; missing/symlink/hash rejected')
 const sources=['store.mjs','server.mjs'];for(const name of sources){const s=readFileSync(new URL(name,import.meta.url),'utf8');assert(!/from ['"].*(engine_prep|real_research|prisma|src\/index|scheduler)/.test(s))}checks.push('no research engine/business imports')
 assert.equal((await request('/api/qqq-research/identity',{method:'HEAD'})).status,200)
 writeFileSync('/work/api-receipt.json',JSON.stringify({state:'PASSED',resultManifestSHA256:RESULT_HASH,checks,fullIndexes:indexes,sourceFinancialRecomputation:false,productionAccess:false},null,2)+'\n');console.log('API_CHECKS_PASSED',checks.length)
}finally{await new Promise(r=>server.close(r))}
