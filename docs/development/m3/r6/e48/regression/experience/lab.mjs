import assert from 'node:assert/strict'
import fs from 'node:fs'
import { request as forward, createServer } from 'node:http'
import { once } from 'node:events'
import { sandbox } from './market.mjs'
import { origin, front, prefix, base, admission, deltaMs, hash, reviewEvidenceId } from './sample.mjs'

sandbox()
const ui='/work/C/frontend/dist'
const paths=new Set(fs.readdirSync(ui,{recursive:true}).filter(f=>/^[A-Za-z0-9._@\/-]+$/.test(f)&&fs.lstatSync(ui+'/'+f).isFile()))
const types={js:'text/javascript; charset=utf-8',css:'text/css',svg:'image/svg+xml',png:'image/png',html:'text/html; charset=utf-8',ico:'image/x-icon',woff2:'font/woff2'}
import { createMainlinePresentationHost } from '../dist/platform/mainline/presentationHost.js'
const presentation=await createMainlinePresentationHost({publicOrigins:[origin],repositoryRoot:'/work/C',inputRoot:'/work/C/docs/g1-input'})
const historySession='/api/v1/research-history/session'
const posts=new Set([historySession,'/api/v1/platform-workflow/v2/session/local','/api/v1/platform-workflow/v2/session/logout',base,base+'/prepare',base+'/lookup',prefix+'/reconcile',prefix+'/run',prefix+'/alipay-one-click/preflight'])
const allowed=path=>posts.has(path)||/^\/api\/v1\/daily-reviews\/[a-f0-9-]{36}\/reanchor-decisions$/.test(path)
const banner='<style>#lab{position:sticky;top:0;z-index:80;display:flex;align-items:center;justify-content:space-between;gap:6px;padding:0 14px;height:30px;line-height:30px;font:500 13px system-ui,sans-serif;color:#123e34;background:#d8f5e8;border-bottom:1px solid #96cbba}#lab a{color:#075346;text-decoration:underline;text-underline-offset:3px}#root header.sticky{top:30px}@media(max-width:480px){#lab{padding:0 8px;font-size:12px}#lab span{display:none}}</style><script src="/__lab/clock.js"></script>'
const original=fs.readFileSync(ui+'/index.html','utf8')
const index=original.replace('<head>','<head>'+banner)
assert(index!==original&&index.replace(banner,'')===original)
const factory=fs.readFileSync(new URL('./market.mjs',import.meta.url),'utf8').match(/^export (function replayAt\(start\) \{[\s\S]+?^\})/m)
assert(factory)
const clock='('+factory[1]+')('+JSON.stringify(deltaMs)+');\n'+
  'document.addEventListener("DOMContentLoaded",()=>{document.title="隔离样例 | "+document.title;const lab=document.createElement("aside");lab.id="lab";lab.innerHTML=`<strong>隔离体验 · 不可交易</strong><span>样例账户 / 2026-12-30 · 合成行情</span><a download href="/__lab/receipt.json">支付宝复盘样例</a>`;document.body.prepend(lab);'+
  'const mark=()=>{const viewing=location.pathname==="/backtest";const note=lab.querySelector("span");'+
  'note.textContent=viewing?"样例账户 · 只读封存，不重算起点":"样例账户 / 2026-12-30 · 合成行情";'+
  'note.style.display=viewing?"inline":"";lab.querySelector("a").hidden=viewing};mark();window.navigation?.addEventListener("currententrychange",mark)})'
export const webDigest=hash(original)
const sampleHost=new URL(origin).host

export function serve(req,res) {
  const deny=(code=403)=>{res.writeHead(code);res.end()}
  const unavailable=(code,error,message)=>{
    res.writeHead(code,{'Content-Type':'application/json; charset=utf-8'})
    res.end(JSON.stringify({error,message}))
  }
  res.setHeader('X-Content-Type-Options','nosniff')
  res.setHeader('Cache-Control','no-store')
  res.setHeader('Cross-Origin-Resource-Policy','same-origin')
  res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; connect-src 'self'; worker-src 'self' blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'")
  if(req.headers.host!==sampleHost || req.headers.origin&&req.headers.origin!==origin
      || req.headers['sec-fetch-site']&&!['same-origin','none'].includes(req.headers['sec-fetch-site'])
      || req.headers.upgrade || !/^\/(?!\/)/.test(req.url) || /[\\#\s]/.test(req.url))return deny()
  let u
  try{u=new URL(req.url,origin)}catch{return deny(400)}
  const p=u.pathname
  if(u.origin!==origin||p!==req.url.split('?')[0]||/%(?:2f|2e|5c|00|25)/i.test(p))return deny()
  const read=['GET','HEAD'].includes(req.method)
  if(p.startsWith('/api/')||p==='/health'){
    // GET cohort runs an economic simulation. Only expose already sealed data here.
    let route
    try{route=decodeURIComponent(p).toLowerCase().replace(/\/+/g,'/').replace(/\/$/,'')}catch{return deny(400)}
    if((!read&&route.startsWith('/api/v1/backtest/'))||
       route==='/api/v1/research/dividend-low-vol-v3/backtest/cohort'||
       /^\/api\/v1\/portfolio-backtest\/lookthrough-long-horizon\/runs\/[^/]+\/entry-cohort$/.test(route)||
       route==='/api/v1/portfolio-backtest/lookthrough-long-horizon/run')
      return unavailable(403,'DEMO_RESEARCH_READ_ONLY','隔离体验仅展示已封存结果，不新建回测或重算起点。')
    if(route.startsWith('/api/v1/research/dividend-low-vol-v3/backtest/')&&
      !fs.existsSync('/work/C/backend/data/gpt-audit/dividend-low-vol-stock-v3/.sealed'))
      return unavailable(503,'DEMO_HISTORY_UNAVAILABLE','红利低波封存文件未通过完整性检查。其他样例可继续使用。')
    if(read&&reviewEvidenceId&&route==='/api/v1/portfolio-backtest/lookthrough-long-horizon/runs/'+reviewEvidenceId)
      return unavailable(422,'DEMO_REVIEW_EVIDENCE_ONLY','该样例只用于支付宝复盘，没有长期研究曲线。请从「策略回测 → 历史运行 → 恢复结果」查看已有回测。')
    if(!(p.startsWith('/api/v1/')||p==='/health')||!read&&(
      req.method!=='POST'||!allowed(p)||u.search||req.headers.origin!==origin||
       (p===historySession?Number(req.headers['content-length'])!==0:!/^application\/json(;|$)/i.test(req.headers['content-type']||'')||
      !(Number(req.headers['content-length'])>0&&Number(req.headers['content-length'])<=2097152))))return deny()
    if(p.startsWith('/api/v1/research-history')||p.startsWith('/api/v1/platform-performance/')) {
      delete req.headers.authorization
    }
    if(p==='/api/v1/research-history'||p.startsWith('/api/v1/research-history/')||p.startsWith('/api/v1/platform-performance/'))return presentation.middleware(req,res,()=>deny(404))
    const headers={}
    for(const k of ['origin','sec-fetch-site','content-type','content-length','accept','if-match','if-none-match','x-fams-local-session']) {
      if(req.headers[k]!==undefined)headers[k]=req.headers[k]
    }
    const session=(req.headers.cookie||'').split(';').map(s=>s.trim()).filter(s=>s.startsWith('fams_demo_session='))
    if(session.length>1)return deny()
    if(session.length)headers.cookie=session[0]
    const upstream=forward({hostname:'127.0.0.1',port:4000,method:req.method,path:req.url,headers,agent:false},reply=>{
      if(reply.statusCode>=300 && reply.statusCode<400 && reply.statusCode!==304) {reply.resume();return deny(502)}
      for(const k of ['content-type','content-length','etag','set-cookie','content-disposition'])if(reply.headers[k])res.setHeader(k,reply.headers[k])
      res.writeHead(reply.statusCode)
      reply.on('error',()=>res.destroy()).pipe(res)
    })
    upstream.setTimeout(65000,()=>upstream.destroy())
    upstream.on('error',()=>res.headersSent?res.destroy():deny(502))
    req.on('aborted',()=>upstream.destroy()).pipe(upstream)
    return
  }
  if(!read)return deny()
  if(p==='/__lab/clock.js'){res.setHeader('Content-Type',types.js);res.end(clock);return}
  if(p==='/__lab/receipt.json'){
    res.setHeader('Content-Type','application/json')
    res.setHeader('Content-Disposition','attachment; filename="FAMS-sample.json"')
    res.end(JSON.stringify(admission));return
  }
  const h=paths.has(p.slice(1))?p.slice(1):p.includes('.')?null:'index.html'
  if(!h)return deny(404)
  const file=ui+'/'+h
  if(fs.realpathSync(file)!==file)return deny()
  res.setHeader('Content-Type',types[h.split('.').pop()]||'application/octet-stream')
  if(h==='index.html'){res.end(index);return}
  res.setHeader('Cache-Control','public,max-age=300')
  fs.createReadStream(file).on('error',()=>res.destroy()).pipe(res)
}
export async function openLab(addr=front){
  sandbox()
  const server=createServer(serve)
  server.once('close',()=>presentation.close())
  if(addr===front)server.listen(front,'127.0.0.1')
  else {
    assert.equal(addr,'/work/demo/demo.sock')
    assert.equal(fs.realpathSync('/work/demo'),'/work/demo')
    assert(!fs.existsSync(addr))
    server.listen(addr)
  }
  await once(server,'listening')
  return server
}
