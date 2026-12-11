// Isolated research read model and bounded, separate Python worker controller.
import http from 'node:http'
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
import { spawn } from 'node:child_process'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const campaign=process.env.SIX_ROOT||'/work/campaign',base=campaign+'/six-result',build=process.env.SIX_BUILD||'/work/build',socket='/work/six.sock',sha=b=>crypto.createHash('sha256').update(b).digest('hex')
const error=(status,code)=>Object.assign(new Error(code),{status})
function plain(root,name){if(!root.startsWith('/work')||fs.realpathSync(root)!==path.resolve(root)||!fs.lstatSync(root).isDirectory())throw error(503,'ROOT_SCOPE');if(!/^[A-Za-z0-9_.\/-]+$/.test(name)||name.split('/').some(x=>!x||x==='.'||x==='..')||name.startsWith('/'))throw error(400,'PATH');let p=root;for(const part of name.split('/')){p=path.join(p,part);if(fs.lstatSync(p).isSymbolicLink())throw error(503,'SYMLINK')}return fs.readFileSync(p)}
function read(root,manifest,name){const expected=manifest.files[name];if(!expected)throw error(404,'NOT_SEALED');const b=plain(root,name);if(b.length!==expected.bytes||sha(b)!==expected.sha256)throw error(503,'HASH_DRIFT');return b}
const manifestBytes=plain(base,'manifest.json'),manifest=JSON.parse(manifestBytes),dashboard=JSON.parse(read(base,manifest,'dashboard.json')),index=JSON.parse(read(base,manifest,'index.json')),buildManifest=JSON.parse(plain(build,'build-manifest.json'))
const buildManifestHash=sha(plain(build,'build-manifest.json'))
if(!/^[a-f0-9]{64}$/.test(process.argv[3]||'')||buildManifestHash!==process.argv[3])throw Error('APPROVED_BUILD_IDENTITY')
if(!/^[a-f0-9]{64}$/.test(process.argv[2]||'')||sha(manifestBytes)!==process.argv[2])throw Error('RESULT_MANIFEST_IDENTITY')
const oldManifestBytes=plain(campaign+'/old-result','manifest.json');if(sha(oldManifestBytes)!=='57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e')throw Error('LEGACY_IDENTITY');const calendarBytes=plain(campaign+'/inputs','R/package/calendar.jsonl'),calendarIdentity=JSON.parse(oldManifestBytes).inputIdentities['R/package/calendar.jsonl'];if(calendarBytes.length!==calendarIdentity.bytes||sha(calendarBytes)!==calendarIdentity.sha256)throw Error('CALENDAR_IDENTITY')
const corePath='/repo/backend/scripts/research/qqq-research/six_chart/custom_worker.py',configs=dashboard.profiles.map(p=>p.config),calendar=calendarBytes.toString().trim().split('\n').map(s=>JSON.parse(s).date)
const budgetPath=campaign+'/custom-budget.json';if(!fs.existsSync(budgetPath))fs.writeFileSync(budgetPath,JSON.stringify({version:1,cap:32,requests:{}}),{flag:'wx',mode:0o600})
let budget=JSON.parse(plain(campaign,'custom-budget.json')),active=null;const queue=[]
function saveBudget(){const tmp=budgetPath+'.'+crypto.randomBytes(8).toString('hex');fs.writeFileSync(tmp,JSON.stringify(budget),{flag:'wx',mode:0o600});fs.renameSync(tmp,budgetPath)}
function normalize(value){const parsed=new Date(String(value)+'T00:00:00Z');if(!/^\d{4}-\d{2}-\d{2}$/.test(value||'')||value<'2003-09-10'||value>'2015-12-31'||Number.isNaN(parsed.getTime())||parsed.toISOString().slice(0,10)!==value)throw error(400,'ENTRY_RANGE');const actual=calendar.find(d=>d>=value);if(!actual)throw error(400,'NO_SESSION');return actual}
function idFor(entry){return sha(Buffer.from('QQQ_RD3_A_P0_END_2015_ALL13|'+entry))}
function customRoot(id){if(!/^[a-f0-9]{64}$/.test(id))throw error(400,'JOB_ID');return campaign+'/custom/'+id}
function resultRoot(id,state){if(state.verifiedResult!==undefined&&state.verifiedResult!=='verified-result')throw error(503,'CUSTOM_RESULT_SCOPE');return customRoot(id)+'/'+(state.verifiedResult||'result')}
function verifiedCohort(root,m,entry){
 if(normalize(entry)!==entry)throw error(503,'CUSTOM_REQUEST_ENTRY');const requestSHA=sha(Buffer.from(JSON.stringify({configs,entry,scope:'END_2015_P0_A'})+'\n'))
 if(m.requestSHA256!==requestSHA)throw error(503,'CUSTOM_REQUEST_BINDING');const cb=read(root,m,'cohort.json'),c=JSON.parse(cb),v=JSON.parse(read(root,m,'verification.json'))
 if(c.scope!=='END_2015_P0_A'||c.requestedEntry!==entry||c.records.length!==13||c.records.map(r=>r.config).join()!==configs.join()||v.schema!=='qqq.six.custom.verification.v1'||v.state!=='PASSED'||v.formalFAccepted!==false||v.rawPolicyAndDerivedIndependentlyObserved!==true||v.requestSHA256!==requestSHA||v.cohortSHA256!==sha(cb))throw error(503,'CUSTOM_VERIFICATION_BINDING')
 const keys=[];for(const r of c.records){if(r.entry!==entry||r.requested!==entry||r.end!=='2015-12-31'||r.months!==null||r.kind!=='CUSTOM_END')throw error(503,'CUSTOM_PLAN_BINDING');if(!r.key){if(r.status!=='BLOCKED'||!((['S0','S1','S2'].includes(r.config)&&r.reason==='1999_CAUSAL_H_HISTORY_NOT_QUALIFIED')||(['Q1','Q2','Q3'].includes(r.config)&&['SMA200_WARMUP','CONDITIONAL_R_WARMUP_COVERAGE'].includes(r.reason))))throw error(503,'CUSTOM_BLOCKED_BINDING');continue}if(!/^[a-f0-9]{64}$/.test(r.key)||r.path!=='accounts/'+r.key+'.json.gz')throw error(503,'CUSTOM_ACCOUNT_KEY');const proof=v.accounts[r.key],meta=m.files[r.path],raw=m.files['raw/'+r.key+'.json.gz'];if(!proof||!meta||!raw||proof.config!==r.config||proof.projectedSHA256!==meta.sha256||proof.rawSHA256!==raw.sha256)throw error(503,'CUSTOM_ACCOUNT_PROOF');const a=JSON.parse(zlib.gunzipSync(read(root,m,r.path),{maxOutputLength:32*1024*1024}));if(a.key!==r.key||a.config!==r.config||a.entry!==entry||a.end!=='2015-12-31'||a.currency!=='USD'||a.capital!=='5000.00000000'||a.chain!=='A'||a.paymentModel!=='P0'||a.status!==r.status||a.points.length!==proof.points||JSON.stringify(a.metrics)!==JSON.stringify(r.metrics))throw error(503,'CUSTOM_VIEW_BINDING');keys.push(r.key)}
 if(keys.sort().join()!==Object.keys(v.accounts).sort().join())throw error(503,'CUSTOM_PROOF_EXACT_SET');return c
}
function sealedCustom(root,entry){
 const m=JSON.parse(plain(root,'manifest.json')),seen=[]
 function walk(dir,prefix=''){const st=fs.lstatSync(dir);if(!st.isDirectory()||st.isSymbolicLink()||(st.mode&0o222))throw Error('CUSTOM_NOT_SEALED');for(const e of fs.readdirSync(dir,{withFileTypes:true})){const name=prefix+e.name,p=dir+'/'+e.name,s=fs.lstatSync(p);if(s.isSymbolicLink())throw Error('CUSTOM_LINK');if(e.isDirectory())walk(p,name+'/');else{if(!s.isFile()||s.nlink!==1||(s.mode&0o222))throw Error('CUSTOM_NOT_SEALED');seen.push(name);if(name!=='manifest.json')read(root,m,name)}}}
 walk(root);if(seen.sort().join('\n')!==[...Object.keys(m.files),'manifest.json'].sort().join('\n')||m.schema!=='qqq.six.custom.v1'||m.independentlyVerified!==true||m.formalFAccepted!==false)throw Error('CUSTOM_EXACT_SCOPE')
 verifiedCohort(root,m,entry);return sha(plain(root,'manifest.json'))
}
function cached(entry,requested){
 const records=index.records.filter(r=>r.kind==='ANNUAL_TO_END'&&r.entry===entry)
 if(records.length===13)return {requestedEntry:requested,actualEntry:entry,records,source:'PRECOMPUTED_END'}
 const id=idFor(entry),state=budget.requests[id]
 if(state?.state==='READY'){const root=resultRoot(id,state),m=JSON.parse(plain(root,'manifest.json'));if(sha(plain(root,'manifest.json'))!==state.manifestSHA256)throw error(503,'CUSTOM_MANIFEST_DRIFT');return {...verifiedCohort(root,m,entry),requestedEntry:requested,actualEntry:entry,job:id}}
 return {requestedEntry:requested,actualEntry:entry,records:[],job:id,state:state?.state||'NOT_CACHED',budgetUsed:Object.keys(budget.requests).length,budgetCap:32}
}
function startNext(){
 if(active||!queue.length)return;const id=queue.shift(),root=customRoot(id),entry=budget.requests[id].entry;budget.requests[id].state='RUNNING';saveBudget();fs.mkdirSync(root+'/result',{recursive:true});fs.writeFileSync(root+'/request.json',JSON.stringify({entry,configs,scope:'END_2015_P0_A'}),{flag:'wx',mode:0o600})
 const child=spawn('python3',[corePath,root],{env:{...process.env,PYTHONDONTWRITEBYTECODE:'1',SIX_ROOT:campaign,SIX_OUTPUT:root+'/result'},stdio:['ignore','pipe','pipe']});active={id,child};child.stdout.pipe(fs.createWriteStream(root+'/stdout',{flags:'wx',mode:0o600}));child.stderr.pipe(fs.createWriteStream(root+'/stderr',{flags:'wx',mode:0o600}))
 child.on('exit',(code,signal)=>{const state=budget.requests[id];if(state.state!=='CANCELLED'){try{if(code!==0)throw Error('WORKER_EXIT:'+code+':'+signal);state.manifestSHA256=sealedCustom(root+'/result',entry);state.state='READY'}catch(e){state.state='FAILED';state.error=e.message}}active=null;saveBudget();startNext()})
 child.on('error',e=>{budget.requests[id].state='FAILED';budget.requests[id].error=e.message;active=null;saveBudget();startNext()})
}
// Previous interrupted requests stay consumed, never silently restart.
for(const state of Object.values(budget.requests))if(['QUEUED','RUNNING'].includes(state.state)){state.state='FAILED';state.error='PREVIOUS_SESSION_INTERRUPTED_NO_REFUND'}saveBudget()
const server=http.createServer(async(req,res)=>{
 const send=(status,body,type='application/json; charset=utf-8',headers={})=>{const b=Buffer.isBuffer(body)?body:Buffer.from(typeof body==='string'?body:JSON.stringify(body));res.writeHead(status,{'content-type':type,'content-length':b.length,'cache-control':'no-store','x-content-type-options':'nosniff','x-qqq-six-manifest':sha(manifestBytes),'content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'",...headers});res.end(req.method==='HEAD'?undefined:b)}
 try{
  if(sha(plain(base,'manifest.json'))!==sha(manifestBytes)||sha(plain(build,'build-manifest.json'))!==buildManifestHash)throw error(503,'MANIFEST_DRIFT')
  const u=new URL(req.url,'http://127.0.0.1:4191'),p=decodeURIComponent(u.pathname),prefix='/api/qqq-six'
  if(u.searchParams.size&&![prefix+'/cohort',prefix+'/export'].includes(p))throw error(400,'QUERY')
  if(req.method==='POST'){
   if(req.headers.origin!=='http://127.0.0.1:4191')throw error(400,'ORIGIN')
   if(req.headers['content-type']!=='application/json')throw error(400,'CONTENT_TYPE')
   if(p===prefix+'/jobs'){
    let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)throw error(413,'BODY_LIMIT')}let q;try{q=JSON.parse(body)}catch{throw error(400,'JSON_BODY')}if(!q||typeof q!=='object'||Array.isArray(q)||Object.keys(q).join()!=='entry'||typeof q.entry!=='string')throw error(400,'JOB_FIELDS');const entry=normalize(q.entry),hit=cached(entry,q.entry);if(hit.records.length)return send(200,{state:'READY',cohort:hit,cached:true})
    const id=idFor(entry);if(budget.requests[id])return send(200,{id,...budget.requests[id],budgetUsed:Object.keys(budget.requests).length,budgetCap:32})
    if(Object.keys(budget.requests).length>=32)throw error(409,'CUSTOM_BUDGET_EXHAUSTED');budget.requests[id]={entry,state:'QUEUED',countedNoRefund:true};saveBudget();queue.push(id);startNext();return send(202,{id,state:budget.requests[id].state,budgetUsed:Object.keys(budget.requests).length,budgetCap:32})
   }
   const match=p.match(/^\/api\/qqq-six\/jobs\/([a-f0-9]{64})\/cancel$/);if(match){let body='';for await(const chunk of req){body+=chunk;if(body.length>1024)throw error(413,'BODY_LIMIT')}if(body!=='{}')throw error(400,'CANCEL_FIELDS');const state=budget.requests[match[1]];if(!state)throw error(404,'NO_JOB');if(['QUEUED','RUNNING'].includes(state.state)){state.state='CANCELLED';const i=queue.indexOf(match[1]);if(i>=0)queue.splice(i,1);if(active?.id===match[1])active.child.kill('SIGTERM');saveBudget()}return send(200,{id:match[1],...state})}
   throw error(405,'POST_ROUTE_REFUSED')
  }
  if(!['GET','HEAD'].includes(req.method))throw error(405,'READ_ONLY_RESULT')
  if(p===prefix+'/identity')return send(200,{stage:'QQQ-TEN-YEAR-SIX-CHART',manifestSHA256:sha(manifestBytes),buildManifestSHA256:buildManifestHash,formalFAccepted:false,QQQ1Accepted:false,QQQ2Accepted:false,budgetUsed:Object.keys(budget.requests).length,budgetCap:32})
  if(p===prefix+'/dashboard')return send(200,read(base,manifest,'dashboard.json'))
  if(p===prefix+'/cohort'){if(u.searchParams.size!==1||!u.searchParams.has('entry'))throw error(400,'QUERY');const requested=u.searchParams.get('entry');return send(200,cached(normalize(requested),requested))}
  if(p.startsWith(prefix+'/jobs/')){const id=p.slice((prefix+'/jobs/').length);customRoot(id);if(!budget.requests[id])throw error(404,'NO_JOB');return send(200,{id,...budget.requests[id],budgetUsed:Object.keys(budget.requests).length,budgetCap:32})}
  if(p.startsWith(prefix+'/account/')){const key=p.slice((prefix+'/account/').length);if(!/^[a-f0-9]{64}$/.test(key))throw error(400,'ACCOUNT_ID');let root=base,m=manifest,name='accounts/'+key+'.json.gz';if(!m.files[name]){for(const [id,state] of Object.entries(budget.requests)){if(state.state!=='READY')continue;const candidate=resultRoot(id,state),cm=JSON.parse(plain(candidate,'manifest.json'));if(sha(plain(candidate,'manifest.json'))!==state.manifestSHA256)throw error(503,'CUSTOM_DRIFT');if(cm.files[name]){verifiedCohort(candidate,cm,state.entry);root=candidate;m=cm;break}}}return send(200,zlib.gunzipSync(read(root,m,name),{maxOutputLength:32*1024*1024}))}
  if(p===prefix+'/export'){const name=u.searchParams.get('file');if(u.searchParams.size!==1||!['dashboard.json','index.json','manifest.json'].includes(name))throw error(400,'EXPORT');return send(200,name==='manifest.json'?manifestBytes:read(base,manifest,name),'application/octet-stream',{'content-disposition':`attachment; filename="${name}"`})}
  const name=p==='/'||p==='/strategy-research/us-index'?'index.html':p.slice(1);if(!buildManifest.files[name])throw error(404,'NO_ROUTE');return send(200,read(build,buildManifest,name),name.endsWith('.js')?'text/javascript':name.endsWith('.css')?'text/css':'text/html')
 }catch(e){send(e.status||503,{error:e.status?e.message:'UNAVAILABLE',detail:e.status?undefined:String(e.message)})}
})
let owned=null,stopping=false
function stop(){if(stopping)return;stopping=true;clearInterval(tick);clearTimeout(ttl);if(active){budget.requests[active.id].state='FAILED';budget.requests[active.id].error='SESSION_STOPPED_NO_REFUND';active.child.kill('SIGTERM');saveBudget()}server.closeAllConnections();try{const s=fs.lstatSync(socket);if(owned&&s.isSocket()&&s.dev===owned.dev&&s.ino===owned.ino)fs.unlinkSync(socket)}catch(e){if(e.code!=='ENOENT')throw e}fs.writeFileSync('/work/six-exit.json',JSON.stringify({closed:true,budgetUsed:Object.keys(budget.requests).length}));process.exit(0)}
const nonce=fs.readFileSync('/work/.q6p-owner','utf8').trim(),tick=setInterval(()=>{try{if(fs.existsSync('/work/stop.json')&&JSON.parse(fs.readFileSync('/work/stop.json')).nonce===nonce)stop()}catch{}},200),ttl=setTimeout(stop,3500000)
server.listen(socket,()=>{fs.chmodSync(socket,0o600);owned=fs.lstatSync(socket);fs.writeFileSync('/work/six-ready.json',JSON.stringify({nonce,manifestSHA256:sha(manifestBytes),buildManifestSHA256:buildManifestHash,dashboardBytes:manifest.files['dashboard.json'].bytes}))});process.once('SIGTERM',stop);process.once('SIGINT',stop)
