// Host lifecycle/byte transport ONLY. No application, financial or database imports.
// Nothing starts without a separate hash-pinned HUMAN production authorization.
import fs from 'node:fs';import path from 'node:path';import os from 'node:os';import crypto from 'node:crypto';import http from 'node:http';import {spawn,spawnSync} from 'node:child_process';import {fileURLToPath} from 'node:url';
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function regular(filename){const p=path.resolve(filename);if(fs.realpathSync(p)!==p)throw Error('PHYSICAL_ROOT_LINK');const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW);try{const s=fs.fstatSync(fd);if(!s.isFile()||s.nlink!==1)throw Error('PHYSICAL_ROOT_FILE');return fs.readFileSync(fd)}finally{fs.closeSync(fd)}}
export const repositoryRoot=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../../..');const repo=repositoryRoot;
export function checkAuthorization(plan,authority,planHash){
 if(authority?.verdict!=='HUMAN_AUTHORIZES_EXACT_FIXED_PRODUCT_DEPLOYMENT'||authority.planSHA256!==planHash||authority.explicitHumanApproval!==true||plan.productionAuthorized!==false||plan.port!==4193||plan.normalFrontendPort!==3000||!/^qqq-fixed-runtime-[a-zA-Z0-9._-]+$/.test(plan.runtimeJobPrefix)||plan.packetManifestSHA256!=='894bbe7c0107de285140921723f39bdb90994902cecff05ccb0feebf272b71bc')throw Error('EXACT_PRODUCTION_AUTHORIZATION_REQUIRED');return true;
}
export function allowedRequest(raw,method,host,origin){
 if(!['GET','HEAD'].includes(method)||!['127.0.0.1:4193','localhost:4193'].includes(host)||origin&&!['http://127.0.0.1:3000','http://localhost:3000','http://127.0.0.1:4193','http://localhost:4193'].includes(origin))return false;
 if(typeof raw!=='string'||raw.length>4096||!raw.startsWith('/')||raw.startsWith('//')||/[\\\x00-\x20\x7f]/.test(raw)||/%2e|%2f|%5c|\/\.\./i.test(raw))return false;
 const p=raw.split('?')[0];return /^\/api\/qqq-fixed\/(identity|dashboard|cohorts|cohort|report|account\/[a-f0-9]{64})$/.test(p)||/^\/qqq-fixed\/(preview\.html|dashboard\.json|cohorts\.json|assets\/[A-Za-z0-9_.-]+|figures\/[A-Za-z0-9_.-]+\.svg|accounts\/[a-f0-9]{64}\.json\.gz)$/.test(p);
}
export function socketPin(socket){const p=path.dirname(socket),base=path.join(os.homedir(),'.local/share/fams-research/jobs'),fixture=process.env.FAMS_RESEARCH_SANDBOX==='offline-v1-product'&&p==='/work/runtime-fixture';if(!fixture&&(path.dirname(p)!==base||!/^qqq-fixed-runtime-[A-Za-z0-9._-]+$/.test(path.basename(p)))||path.basename(socket)!=='fixed-product.sock')throw Error('RUNTIME_SOCKET_SCOPE');const s=fs.lstatSync(socket,{bigint:true}),d=fs.lstatSync(p);if(fs.realpathSync(p)!==p||d.uid!==process.getuid()||(d.mode&0o077)!==0||!s.isSocket()||Number(s.uid)!==process.getuid()||s.nlink!==1n||(Number(s.mode)&0o777)!==0o600)throw Error('RUNTIME_SOCKET_IDENTITY');return [s.dev,s.ino,s.ctimeNs].join(':')}
export function makeRelay(socket,pin){
 let active=0;const pending=new Set();const valid=()=>{try{return socketPin(socket)===pin}catch{return false}};
 const server=http.createServer({maxHeaderSize:8192},(req,res)=>{
  const error=(status,message)=>{if(res.headersSent)return res.destroy();const b=Buffer.from(JSON.stringify({error:message}));res.writeHead(status,{'content-type':'application/json','content-length':b.length,'cache-control':'no-store'});res.end(req.method==='HEAD'?undefined:b)};
  if(!allowedRequest(req.url,req.method,req.headers.host,req.headers.origin)){req.resume();return error(['GET','HEAD'].includes(req.method)?403:405,'READ_ONLY_ROUTE_OR_ORIGIN_REFUSED')}
  if(req.headers['transfer-encoding']||req.headers['content-length']&&req.headers['content-length']!=='0'){req.resume();return error(400,'BODY_REFUSED')}
  req.resume();if(active>=16||!valid())return error(503,'PRIVATE_RUNTIME_UNAVAILABLE');active++;
  const upstream=http.request({socketPath:socket,path:req.url,method:req.method,agent:false,headers:{accept:'*/*'}},incoming=>{
   const length=Number(incoming.headers['content-length']);if(!valid()||!Number.isSafeInteger(length)||length<0||length>32*1024*1024||incoming.statusCode>=300&&incoming.statusCode<400){incoming.destroy();return error(503,'UPSTREAM_IDENTITY_OR_LENGTH')}
   const headers={};for(const name of ['content-type','content-length','content-security-policy','x-qqq-fixed-packet'])if(incoming.headers[name])headers[name]=incoming.headers[name];headers['cache-control']='no-store';headers['x-content-type-options']='nosniff';res.writeHead(incoming.statusCode,headers);let bytes=0;
   incoming.on('data',b=>{bytes+=b.length;if(bytes>length){incoming.destroy();res.destroy()}else if(!res.write(b))incoming.pause()});res.on('drain',()=>incoming.resume());incoming.on('error',()=>res.destroy());incoming.on('end',()=>{if(!valid()||req.method!=='HEAD'&&bytes!==length)res.destroy();else res.end()});
  });pending.add(upstream);upstream.setTimeout(30000,()=>upstream.destroy());upstream.on('error',()=>error(503,'PRIVATE_RUNTIME_UNAVAILABLE'));upstream.on('close',()=>{active--;pending.delete(upstream)});res.on('close',()=>{if(!res.writableEnded)upstream.destroy()});upstream.end();
 });server.keepAliveTimeout=2000;server.headersTimeout=5000;server.requestTimeout=30000;server.maxConnections=32;server.on('upgrade',(_r,s)=>s.destroy());server.on('connect',(_r,s)=>s.destroy());
 return {server,close:async()=>{for(const p of pending)p.destroy();server.closeAllConnections();await new Promise(r=>server.close(r))}};
}
async function main(){
 if(process.argv[2]!=='start')throw Error('EXPLICIT_START_REQUIRED');
 const planPath=repo+'/docs/audits/qqq-research/635_FIXED_PRODUCT_DEPLOYMENT_MANIFEST.json',authPath=repo+'/docs/audits/qqq-research/639_FIXED_PRODUCT_DEPLOYMENT_AUTHORIZATION.json';const pb=regular(planPath),plan=JSON.parse(pb),authority=JSON.parse(regular(authPath));checkAuthorization(plan,authority,hash(pb));
 for(const [n,v] of Object.entries(plan.sourceIdentities)){const b=regular(repo+'/'+n);if(b.length!==v.bytes||hash(b)!==v.sha256)throw Error('RUNTIME_SOURCE_DRIFT')}
 const release=plan.publicationPath,mb=regular(release+'/manifest.json');if(hash(mb)!==plan.publicationManifestSHA256)throw Error('RELEASE_ROOT_IDENTITY');
 const files=JSON.parse(mb).files;for(const [n,v] of Object.entries(files)){if(!n.startsWith('candidate/')&&!n.startsWith('sealed/'))continue;const p=path.resolve(release,n);if(!p.startsWith(release+'/')||fs.realpathSync(p)!==p||!fs.lstatSync(p).isFile())throw Error('RELEASE_PATH');const b=fs.readFileSync(p);if(b.length!==v.bytes||hash(b)!==v.sha256)throw Error('RELEASE_BYTE_DRIFT')}
 const job=plan.runtimeJobPrefix+'-'+Date.now().toString(36),work=path.join(os.homedir(),'.local/share/fams-research/jobs',job),unit='fams-research-'+job+'.scope';
 const child=spawn('bash',[repo+'/scripts/research-sandbox.sh',job,'--','python3','-I','-S','-B','/repo/backend/scripts/research/qqq-research/fixed_product/runtime_entry.py',plan.candidateManifestSHA256],{cwd:repo,stdio:['pipe','inherit','inherit'],env:{...process.env,FAMS_RESEARCH_TIMEOUT_SECONDS:'3600'}});let exit=null,relay=null,closing=false;
 const done=new Promise(r=>{child.once('exit',(code,signal)=>{exit={code,signal};r(exit)});child.once('error',e=>{exit={error:e.message};r(exit)})});
 const stop=async()=>{if(closing)return;closing=true;if(relay)await relay.close();if(!exit){spawnSync('systemctl',['--user','kill','--signal=TERM','--kill-whom=all',unit],{timeout:5000});await Promise.race([done,new Promise(r=>setTimeout(r,2500))]);if(!exit){spawnSync('systemctl',['--user','kill','--signal=KILL','--kill-whom=all',unit],{timeout:5000});child.kill('SIGTERM');await Promise.race([done,new Promise(r=>setTimeout(r,1500))])}if(!exit){console.error('OWN_RUNTIME_CLEANUP_NOT_CONFIRMED',job);process.exit(1)}}process.exit(0)};
 process.once('SIGTERM',stop);process.once('SIGINT',stop);
 try{
  const tar=spawn('/usr/bin/tar',['-C',release,'-cf','-','candidate','sealed'],{stdio:['ignore','pipe','inherit']});tar.stdout.pipe(child.stdin);child.stdin.on('error',()=>tar.kill('SIGTERM'));let tarError=null;const tarDone=new Promise((r,j)=>{tar.once('exit',code=>code===0?r():j(Error('INPUT_TRANSPORT')));tar.once('error',j)}).catch(e=>{tarError=e});
  for(let i=0;!fs.existsSync(work+'/server-ready.json');i++){if(exit||tarError||i>1200)throw Error('PRIVATE_RUNTIME_START_FAILED');await new Promise(r=>setTimeout(r,100))}await tarDone;if(tarError)throw tarError;
  const ready=JSON.parse(fs.readFileSync(work+'/server-ready.json'));if(ready.packet!==plan.packetManifestSHA256||ready.candidateManifestSHA256!==plan.candidateManifestSHA256)throw Error('RUNTIME_READY_IDENTITY');
  const socket=work+'/fixed-product.sock';relay=makeRelay(socket,socketPin(socket));await new Promise((r,j)=>{relay.server.once('error',j);relay.server.listen(4193,'127.0.0.1',r)});console.log(JSON.stringify({state:'READ_ONLY_READY',job,packet:ready.packet}));await done;await stop();
 }catch(e){console.error(e);await stop()}
}
if(process.argv[1]&&path.resolve(process.argv[1])===fileURLToPath(import.meta.url))await main();
