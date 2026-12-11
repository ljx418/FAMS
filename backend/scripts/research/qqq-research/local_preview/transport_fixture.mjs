// Pure boundary fixture, never a research result or product input.
import http from 'node:http'
import fs from 'node:fs'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const nonce=fs.readFileSync('/work/.qrp-owner','utf8').trim(),socket='/work/preview.sock'
const server=http.createServer((req,res)=>{
 const mode=new URL(req.url,'http://fixture').searchParams.get('case')
 fs.appendFileSync('/work/requests.jsonl',JSON.stringify({url:req.url,method:req.method,headers:req.headers})+'\n')
 if(mode==='hold')return
 if(mode==='redirect'){res.writeHead(302,{location:'http://example.invalid/'});res.end();return}
 if(mode==='type'){res.writeHead(200,{'content-type':'text/plain','content-length':2});res.end('{}');return}
 if(mode==='big'){res.writeHead(200,{'content-type':'application/json','content-length':17*1024*1024});res.end('{}');return}
 if(mode==='truncate'){res.writeHead(200,{'content-type':'application/json','content-length':1000});res.flushHeaders();res.write('{}');setTimeout(()=>res.destroy(),30);return}
 const body=Buffer.from(JSON.stringify({fixtureOnly:true,cookie:req.headers.cookie||null,authorization:req.headers.authorization||null}))
 res.writeHead(200,{'content-type':'application/json','content-length':body.length,'set-cookie':'must-not-leak=1'});res.end(req.method==='HEAD'?undefined:body)
})
let stopping=false,owned=null;const tick=setInterval(()=>{if(fs.existsSync('/work/fixture-stop'))stop()},100)
function stop(){if(stopping)return;stopping=true;clearInterval(tick);server.closeAllConnections();try{const s=fs.lstatSync(socket);if(owned&&s.isSocket()&&s.dev===owned.dev&&s.ino===owned.ino)fs.unlinkSync(socket)}catch(e){if(e.code!=='ENOENT')throw e}fs.writeFileSync('/work/fixture-exit.json',JSON.stringify({closed:true,nonce}));process.exit(0)}
server.listen(socket,()=>{fs.chmodSync(socket,0o600);owned=fs.lstatSync(socket);fs.writeFileSync('/work/fixture-ready.json',JSON.stringify({nonce}))});process.once('SIGTERM',stop);process.once('SIGINT',stop)
