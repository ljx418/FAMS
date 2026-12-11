import { createServer } from 'node:http'
import { resolve, extname } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Store, Fault, api, regular, hash, RESULT_HASH } from './store.mjs'

export function makeServer(resultRoot, buildRoot) {
 const store = new Store(resultRoot)
 const manifest = JSON.parse(regular(buildRoot, 'build-manifest.json'))
 return createServer((req,res) => {
  const send = (status, body, type = 'application/json; charset=utf-8', extra = {}) => {
   const bytes = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body))
   res.writeHead(status, { 'Content-Type':type, 'Content-Length':bytes.length, 'Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff', 'X-QQQ-Result-Manifest':RESULT_HASH, 'Content-Security-Policy':"default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'", ...extra })
   res.end(req.method === 'HEAD' ? undefined : bytes)
  }
  try {
   if (!['GET','HEAD'].includes(req.method)) return send(405,{ error:'READ_ONLY' },undefined,{Allow:'GET, HEAD'})
   const url = new URL(req.url, 'http://127.0.0.1:4187')
   const path = decodeURIComponent(url.pathname)
   if (path.startsWith('/api/qqq-research/')) {
    const route = path.slice('/api/qqq-research'.length)
    if (route === '/report') {
     if(url.searchParams.size)throw new Fault(400,'INVALID_QUERY')
     return send(200,store.file('report.md'),'text/markdown; charset=utf-8')
    }
    if (route === '/download') {
     const name = url.searchParams.get('file')
     if (url.searchParams.size !== 1 || !['summary.json','profiles.json','task-index.jsonl','canonical-index.jsonl','comparison-index.jsonl','payment-controls.jsonl','report.md'].includes(name)) throw new Fault(400,'INVALID_EXPORT')
     return send(200,store.file(name),'application/octet-stream',{ 'Content-Disposition':`attachment; filename="${name}"` })
    }
    return send(200,api(store,route,url.searchParams))
   }
   const name = path === '/' ? 'index.html' : path.slice(1)
   if (name === 'build-manifest.json') return send(200,JSON.stringify(manifest))
   const expected = manifest.files[name]
   if (!expected) throw new Fault(404,'UNKNOWN_ASSET')
   const raw = regular(buildRoot,name)
   if (raw.length !== expected.bytes || hash(raw) !== expected.sha256) throw new Fault(503,'BUILD_IDENTITY_MISMATCH')
   const types = { '.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8' }
   send(200,raw,types[extname(name)] || 'application/octet-stream')
  } catch (error) { send(error.status || 503,{error:error instanceof Fault ? error.message : 'RESULT_UNAVAILABLE'}) }
 })
}
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
 const server = makeServer(resolve(process.argv[2]),resolve(process.argv[3]))
 server.listen(4187,'127.0.0.1',()=>process.stdout.write('QQQ sealed-only http://127.0.0.1:4187\n'))
 for (const event of ['SIGTERM','SIGINT']) process.on(event,()=>server.close(()=>process.exit(0)))
}
