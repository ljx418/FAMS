// Pure read-only artifact service. No application, finance, database or scheduler imports.
import fs from 'node:fs';import http from 'node:http';import path from 'node:path';import zlib from 'node:zlib';import {pathToFileURL} from 'node:url';import {openStore,physical,pinnedManifest} from './store.mjs';
const types=n=>n.endsWith('.html')?'text/html; charset=utf-8':n.endsWith('.css')?'text/css':/\.(mjs|js)$/.test(n)?'text/javascript':n.endsWith('.json')?'application/json':n.endsWith('.svg')?'image/svg+xml':'application/octet-stream';
export async function startServer({root='/work/sealed',candidate=null,candidatePin=null,socket='/work/fixed-product.sock'}={}){
 const store=openStore(root);let cm=null;
 if(candidate){cm=JSON.parse(pinnedManifest(candidate,candidatePin))}
 const respond=(req,res,status,b,type='application/json; charset=utf-8')=>{b=Buffer.isBuffer(b)?b:Buffer.from(JSON.stringify(b));res.writeHead(status,{'content-type':type,'content-length':b.length,'cache-control':'no-store','x-content-type-options':'nosniff','x-qqq-fixed-packet':store.identity.publicationManifestSHA256,'content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'"});res.end(req.method==='HEAD'?undefined:b)};
 const server=http.createServer((req,res)=>{try{
  if(!['GET','HEAD'].includes(req.method))return respond(req,res,405,{error:'READ_ONLY',computationEnabled:false});
  if(/%2f|%5c|%2e|\\|\/\.\./i.test(req.url))return respond(req,res,400,{error:'PATH_REFUSED'});
  const u=new URL(req.url,'http://fixed-product.invalid'),p=u.pathname;
  if(u.search&&p!=='/api/qqq-fixed/cohort')return respond(req,res,400,{error:'QUERY_REFUSED'});
  // Every response retains the trusted root binding, including cached metadata.
  store.read('result/index.json');if(candidate)pinnedManifest(candidate,candidatePin);
  if(p==='/api/qqq-fixed/identity')return respond(req,res,200,{...store.identity,candidateManifestSHA256:candidatePin,normalBuildSHA256:cm?.normalBuildSHA256??null,isolatedBuildSHA256:cm?.isolatedBuildSHA256??null});
  if(p==='/api/qqq-fixed/cohort'){
   const keys=[...u.searchParams.keys()];if(keys.length!==2||new Set(keys).size!==2||!keys.includes('entry')||!keys.includes('holding'))return respond(req,res,400,{error:'COHORT_QUERY'});
   const entry=u.searchParams.get('entry'),h=u.searchParams.get('holding');if(!/^\d{4}-\d{2}-\d{2}$/.test(entry)||!['END','12','24','36','120'].includes(h))return respond(req,res,400,{error:'COHORT_QUERY'});
   const rows=JSON.parse(store.read('result/cohorts.json'))[entry+'|'+h];return respond(req,res,rows?200:404,rows?{entry,holding:h,rows}:{error:'UNSEALED',entry,holding:h,missingIsCash:false});
  }
  const api={'/api/qqq-fixed/dashboard':'dashboard.json','/api/qqq-fixed/cohorts':'cohorts.json','/api/qqq-fixed/report':'research-report.md'};
  if(api[p])return respond(req,res,200,store.read('result/'+api[p]),p.endsWith('/report')?'text/markdown; charset=utf-8':'application/json');
  const account=p.match(/^\/api\/qqq-fixed\/account\/([a-f0-9]{64})$/);if(account){const m=store.accounts.get(account[1]);if(!m)return respond(req,res,404,{error:'UNSEALED',missingIsCash:false});return respond(req,res,200,zlib.gunzipSync(store.read('result/'+m.projectedPath)))}
  if(p.startsWith('/qqq-fixed/')){
   const n=p.slice('/qqq-fixed/'.length);if(n.startsWith('raw/')||n.includes('..'))return respond(req,res,404,{error:'NOT_PUBLIC'});
   const override='site/'+n;if(cm?.files[override])return respond(req,res,200,physical(candidate,override,cm.files[override]),types(n));
   const allowed=n==='dashboard.json'||n==='cohorts.json'||/^assets\/[A-Za-z0-9_.-]+$/.test(n)||/^figures\/[A-Za-z0-9_.-]+\.svg$/.test(n)||/^accounts\/[a-f0-9]{64}\.json\.gz$/.test(n);
   if(!allowed||!store.manifest.files['result/'+n])return respond(req,res,404,{error:'NOT_PUBLIC'});
   return respond(req,res,200,store.read('result/'+n),types(n));
  }
  if(p.startsWith('/api/')||p==='/health')return respond(req,res,404,{error:'BUSINESS_API_DISABLED'});
  if(candidate){const n=['/','/research-development','/strategy-research/us-index'].includes(p)?'index.html':p.slice(1),f='app-build/'+n;if(cm.files[f])return respond(req,res,200,physical(candidate,f,cm.files[f]),types(n))}
  return respond(req,res,404,{error:'NO_ROUTE'});
 }catch(e){return respond(req,res,503,{error:'SEALED_EVIDENCE_UNAVAILABLE',reason:e.message})}});
 await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(socket,resolve)});fs.chmodSync(socket,0o600);const owned=fs.lstatSync(socket);
 let closed=false;return {server,store,socket,async close(){if(closed)return;closed=true;server.closeAllConnections();await new Promise(r=>server.close(r));try{const s=fs.lstatSync(socket);if(s.isSocket()&&s.ino===owned.ino&&s.dev===owned.dev)fs.unlinkSync(socket)}catch(e){if(e.code!=='ENOENT')throw e}}};
}
export function request(socket,url,method='GET'){return new Promise((resolve,reject)=>{const req=http.request({socketPath:socket,path:url,method,agent:false},res=>{const chunks=[];let size=0;res.on('data',b=>{size+=b.length;if(size>32*1024*1024){req.destroy(Error('RESPONSE_BOUND'));return}chunks.push(b)});res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body:Buffer.concat(chunks)}));res.on('error',reject)});req.on('error',reject);req.setTimeout(30000,()=>req.destroy(Error('REQUEST_TIMEOUT')));req.end()})}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
 if(!['offline-v1','offline-v1-product'].includes(process.env.FAMS_RESEARCH_SANDBOX))throw Error('SANDBOX_REQUIRED');
 const runtimeRoot=process.argv[3]||'/work';if(runtimeRoot!=='/work'&&!(process.env.FAMS_RESEARCH_SANDBOX==='offline-v1-product'&&runtimeRoot==='/work/runtime-fixture'))throw Error('RUNTIME_ROOT');
 const app=await startServer({root:runtimeRoot+'/sealed',candidate:runtimeRoot+'/candidate',candidatePin:process.argv[2],socket:runtimeRoot+'/fixed-product.sock'});fs.writeFileSync(runtimeRoot+'/server-ready.json',JSON.stringify({socket:app.socket,packet:app.store.identity.publicationManifestSHA256,candidateManifestSHA256:process.argv[2]}));
 const stop=async()=>{await app.close();process.exit(0)};process.once('SIGTERM',stop);process.once('SIGINT',stop);
}
