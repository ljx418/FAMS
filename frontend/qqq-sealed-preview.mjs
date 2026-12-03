// Finite sealed byte delivery inside the frontend process; no secondary listener.
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import zlib from 'node:zlib'
export const PACKET = '894bbe7c0107de285140921723f39bdb90994902cecff05ccb0feebf272b71bc'
export const CANDIDATE = 'e274e680d696dea8fa0995e6d8dac32acc61fae8277487ad9f9519736b3b4605'
const base='/home/administrator/.local/share/fams-research/jobs/qqq-fixed-product-seal-20261120a'
const hash=b=>crypto.createHash('sha256').update(b).digest('hex')
function bytes(root,name,meta) {
 if(!meta||typeof name!=='string'||name.startsWith('/')||name.split('/').some(x=>!x||x==='.'||x==='..'))throw Error('SEALED_PATH')
 const p=path.resolve(root,name)
 if(fs.realpathSync(p)!==p)throw Error('SEALED_LINK')
 const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
 try { const s=fs.fstatSync(fd);if(!s.isFile()||s.nlink!==1||s.size>32*1024*1024)throw Error('SEALED_BOUND');const b=fs.readFileSync(fd);if(b.length!==meta.bytes||hash(b)!==meta.sha256)throw Error('SEALED_HASH');return b } finally {fs.closeSync(fd)}
}
function manifest(root,pin) {
 const p=path.resolve(root,'manifest.json');if(fs.realpathSync(p)!==p)throw Error('MANIFEST_LINK')
 const fd=fs.openSync(p,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
 try { const s=fs.fstatSync(fd);if(!s.isFile()||s.nlink!==1||s.size>4*1024*1024)throw Error('MANIFEST_BOUND');const b=fs.readFileSync(fd);if(hash(b)!==pin)throw Error('MANIFEST_HASH');return JSON.parse(b) } finally {fs.closeSync(fd)}
}
const mime=n=>n.endsWith('.html')?'text/html; charset=utf-8':n.endsWith('.css')?'text/css':/\.(mjs|js)$/.test(n)?'text/javascript':n.endsWith('.svg')?'image/svg+xml':'application/json; charset=utf-8'
export function createSealedMiddleware({root=base+'/sealed',candidate=base+'/candidate'}={}) {
 let active=0
 return function sealed(req,res,next) {
  const raw=String(req.url||'');let decoded=raw
  try {decoded=decodeURIComponent(raw)} catch {}
  if(!/^\/(?:api\/qqq-fixed|qqq-fixed)/.test(raw)&&!/^\/(?:api\/qqq-fixed|qqq-fixed)/.test(decoded))return next()
  const reply=(status,b,type='application/json; charset=utf-8')=>{b=Buffer.isBuffer(b)?b:Buffer.from(JSON.stringify(b));res.writeHead(status,{'content-type':type,'content-length':b.length,'cache-control':'no-store','x-content-type-options':'nosniff','x-qqq-fixed-packet':PACKET,'content-security-policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'self'; frame-ancestors 'self'"});res.end(req.method==='HEAD'?undefined:b)}
  if(active>=4)return reply(503,{error:'SEALED_BUSY'})
  active++
  let released=false
  const release=()=>{if(!released){released=true;active--;res.removeListener('finish',release);res.removeListener('close',release)}}
  res.once('finish',release);res.once('close',release)
  try {
   if(!['GET','HEAD'].includes(req.method))return reply(405,{error:'READ_ONLY',computationEnabled:false})
   const hosts=['127.0.0.1:3000','localhost:3000','127.0.0.1:4399']
   if(!hosts.includes(req.headers.host)||req.headers.origin&&!hosts.some(h=>req.headers.origin==='http://'+h))return reply(403,{error:'ORIGIN_REFUSED'})
   if(req.url.length>512||raw.split('?')[0].includes('%')||/%2f|%5c|%2e|\\|\/\.\./i.test(req.url))return reply(400,{error:'PATH_REFUSED'})
   const u=new URL(req.url,'http://sealed.invalid'),p=u.pathname
   if(u.search&&p!=='/api/qqq-fixed/cohort')return reply(400,{error:'QUERY_REFUSED'})
   const m=manifest(root,PACKET),c=manifest(candidate,CANDIDATE)
   if(m.stage!=='QQQ-FIXED-VALIDATION-618'||c.packet!==PACKET)throw Error('PACKET_SCOPE')
   const read=n=>bytes(root,n,m.files[n]);read('result/index.json')
   if(p==='/api/qqq-fixed/identity')return reply(200,{stage:'QQQ-FIXED-PRODUCT-628',publicationManifestSHA256:PACKET,candidateManifestSHA256:CANDIDATE,inputManifestSHA256:m.inputManifestSHA256,profiles:13,taskRecords:7813,canonicalAccounts:6864,dataQualification:'Research R',formalF:false,economicPromotionAccepted:false,liveHumanAcceptanceReady:false,delivery:'FRONTEND_SEALED_READ_ONLY'})
   const api={'/api/qqq-fixed/dashboard':'dashboard.json','/api/qqq-fixed/cohorts':'cohorts.json','/api/qqq-fixed/report':'research-report.md'}
   if(api[p])return reply(200,read('result/'+api[p]),p.endsWith('/report')?'text/markdown; charset=utf-8':'application/json; charset=utf-8')
   if(p==='/api/qqq-fixed/cohort') {
    const keys=[...u.searchParams.keys()],entry=u.searchParams.get('entry'),h=u.searchParams.get('holding')
    if(keys.length!==2||new Set(keys).size!==2||!keys.includes('entry')||!keys.includes('holding')||!/^\d{4}-\d{2}-\d{2}$/.test(entry||'')||!['END','12','24','36','120'].includes(h))return reply(400,{error:'COHORT_QUERY'})
    const rows=JSON.parse(read('result/cohorts.json'))[entry+'|'+h]
    return reply(rows?200:404,rows?{entry,holding:h,rows}:{error:'UNSEALED',missingIsCash:false,entry,holding:h})
   }
   const account=p.match(/^\/api\/qqq-fixed\/account\/([a-f0-9]{64})$/)
   if(account) {
    const n='result/accounts/'+account[1]+'.json.gz'
    if(!m.files[n])return reply(404,{error:'UNSEALED',missingIsCash:false})
    return reply(200,zlib.gunzipSync(read(n),{maxOutputLength:32*1024*1024}))
   }
   if(p.startsWith('/qqq-fixed/')) {
    const n=p.slice('/qqq-fixed/'.length),override='site/'+n
    if(n==='preview.html'||/^assets\/[A-Za-z0-9_.-]+$/.test(n)) {
     if(c.files[override])return reply(200,bytes(candidate,override,c.files[override]),mime(n))
    }
    const allowed=['dashboard.json','cohorts.json'].includes(n)||/^assets\/[A-Za-z0-9_.-]+$/.test(n)||/^figures\/[A-Za-z0-9_.-]+\.svg$/.test(n)||/^accounts\/[a-f0-9]{64}\.json\.gz$/.test(n)
    if(allowed&&m.files['result/'+n])return reply(200,read('result/'+n),n.endsWith('.gz')?'application/gzip':mime(n))
   }
   return reply(404,{error:'NOT_PUBLIC',missingIsCash:false})
  } catch {return reply(503,{error:'SEALED_EVIDENCE_UNAVAILABLE',missingIsCash:false})}
 }
}
export function qqqSealedPreviewPlugin(options) {
 const install=server=>{server.middlewares.use(createSealedMiddleware(options))}
 return {name:'qqq-finite-sealed-frontend',configureServer:install,configurePreviewServer:install}
}
