// Inactive deployment proposal configuration. Never used by the isolated preview.
import path from 'node:path'
import {fileURLToPath,pathToFileURL} from 'node:url'
import {acceptedAppAdapter} from './accepted-app-adapter.mjs'
const frontend=process.env.FAMS_QQQ_FRONTEND_ROOT||path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../../../frontend')
const {loadConfigFromFile,mergeConfig}=await import(pathToFileURL(path.join(frontend,'node_modules/vite/dist/node/index.js')).href)
const original=await loadConfigFromFile({command:'build',mode:'production'},path.join(frontend,'vite.config.ts'))
export function authorizeResearchProxy(headers,method){const allowed=['127.0.0.1:3000','localhost:3000'];return allowed.includes(headers.host)&&(!headers.origin||allowed.some(h=>headers.origin==='http://'+h))&&(method!=='POST'||headers.origin!==undefined&&String(headers['content-type']).startsWith('application/json')&&/^\d+$/.test(headers['content-length']||'')&&Number(headers['content-length'])<=1024)}
const researchProxy={target:'http://127.0.0.1:4193',changeOrigin:true,configure(proxy){proxy.on('proxyReq',(outgoing,req,res)=>{if(!authorizeResearchProxy(req.headers,req.method)){outgoing.destroy();if(!res.headersSent){res.writeHead(403,{'content-type':'application/json'});res.end('{"error":"QQQ_PROXY_ORIGIN_REFUSED"}')}return}if(req.method==='POST')outgoing.setHeader('origin','http://127.0.0.1:4193')})}}
const proxy={'/api/qqq-six':researchProxy,'/api/qqq-app':researchProxy,'/api':{target:'http://localhost:4000',changeOrigin:true},'/ws':{target:'ws://localhost:4000',ws:true}}
const merged=mergeConfig(original.config,{root:frontend,plugins:[acceptedAppAdapter(frontend).plugin],define:{'import.meta.env.VITE_QQQ_APP_ISOLATED':JSON.stringify('0')},build:{outDir:process.env.FAMS_QQQ_DEPLOY_DIST||'dist'},server:{host:'127.0.0.1',port:3000,strictPort:true,proxy},preview:{host:'127.0.0.1',port:3000,strictPort:true,proxy}})
// Preserve precedence: the old generic /api must never precede the QQQ handlers.
merged.server.proxy=proxy;merged.preview.proxy=proxy
export default merged
