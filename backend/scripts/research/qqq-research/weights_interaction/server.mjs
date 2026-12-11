// Temporary UI controller: static sealed build + exact localhost research GETs.
// No application imports, business API dispatch or financial computation.
import fs from 'node:fs';import http from 'node:http';import crypto from 'node:crypto';
const root=process.argv[2],manifest=JSON.parse(fs.readFileSync(root+'/build-manifest.json')),port=4399;
if(!root.startsWith('/home/administrator/.local/share/fams-research/jobs/qqq-capital-weights-build-')||!root.endsWith('/candidate/normal-build'))throw Error('ROOT');
const sha=b=>crypto.createHash('sha256').update(b).digest('hex');
for(const [n,v] of Object.entries(manifest.files))if(sha(fs.readFileSync(root+'/'+n))!==v.sha256)throw Error('BUILD_DRIFT');
const server=http.createServer((q,r)=>{
 const u=new URL(q.url,'http://127.0.0.1:'+port);if(!['GET','HEAD'].includes(q.method)){r.writeHead(405);r.end();return}
 const research=/^\/api\/qqq-fixed\/(identity|dashboard|cohorts|report|account\/[a-f0-9]{64})$/.test(u.pathname)||/^\/qqq-fixed\/(preview\.html|dashboard\.json|cohorts\.json|assets\/[A-Za-z0-9_.-]+|figures\/[A-Za-z0-9_.-]+\.svg|accounts\/[a-f0-9]{64}\.json\.gz)$/.test(u.pathname);
 if(research&&!u.search){const upstream=http.request({hostname:'127.0.0.1',port:4193,path:u.pathname,method:q.method,agent:false},response=>{r.writeHead(response.statusCode,{'content-type':response.headers['content-type']||'application/octet-stream','cache-control':'no-store'});response.pipe(r)});upstream.setTimeout(15000,()=>upstream.destroy(Error('TIMEOUT')));upstream.on('error',()=>{if(!r.headersSent)r.writeHead(502);r.end()});q.on('aborted',()=>upstream.destroy());upstream.end();return}
 let n=u.pathname.slice(1);if(['/','/research-development','/strategy-research/us-index','/backtest','/positions'].includes(u.pathname))n='index.html';
 if(!Object.hasOwn(manifest.files,n)){r.writeHead(404);r.end();return}
 const ext=n.split('.').pop(),mime={html:'text/html',js:'text/javascript',css:'text/css',svg:'image/svg+xml',json:'application/json',png:'image/png'};
 r.writeHead(200,{'content-type':mime[ext]||'application/octet-stream','cache-control':'no-store'});if(q.method==='HEAD')r.end();else fs.createReadStream(root+'/'+n).pipe(r);
});
server.listen(port,'127.0.0.1',()=>console.log(JSON.stringify({state:'LISTENING',pid:process.pid,origin:'http://127.0.0.1:'+port,root})));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>{server.close();server.closeAllConnections();});
