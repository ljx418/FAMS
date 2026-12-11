import { readFileSync, writeFileSync, chmodSync, existsSync, unlinkSync, lstatSync } from 'node:fs'
import { makeServer } from '/work/product/sources/backend/scripts/research/qqq-research/sealed_product/server.mjs'
if(process.env.FAMS_RESEARCH_SANDBOX!=='offline-v1')throw Error('ISOLATED_ONLY')
const nonce=readFileSync('/work/.qrp-owner','utf8').trim(),socket='/work/preview.sock'
const server=makeServer('/work/result','/work/product/build');let stopping=false,owned=null
const stop=()=>{
 if(stopping)return;stopping=true;clearInterval(tick);clearTimeout(ttl);server.closeAllConnections()
 let removed=false
 try{const current=lstatSync(socket);if(owned&&current.isSocket()&&!current.isSymbolicLink()&&current.dev===owned.dev&&current.ino===owned.ino){unlinkSync(socket);removed=true}}catch(e){if(e.code!=='ENOENT')throw e}
 writeFileSync('/work/socket-exit.json',JSON.stringify({closed:true,nonce,ownedSocketRemoved:removed,replacementPreserved:!removed}))
 // server.close()/libuv unlinks the original pathname, even if replaced. Exit directly
 // after explicitly removing only our inode; the kernel closes descriptors without deleting a replacement.
 process.exit(0)
}
const tick=setInterval(()=>{if(existsSync('/work/stop.json')){try{if(JSON.parse(readFileSync('/work/stop.json')).nonce===nonce)stop()}catch{}}},200)
const ttl=setTimeout(stop,3500*1000)
server.listen(socket,()=>{chmodSync(socket,0o600);owned=lstatSync(socket);writeFileSync('/work/socket-ready.json',JSON.stringify({nonce,pid:process.pid,productManifestSHA256:'60cfc387aaa821ee484991fc0ca535e6e7a159d36136007794e8b4403f9e0ecf',resultManifestSHA256:'57c6088cca373e8acf4f170c5015c59d4f3185ef3d0c8c15814e2605133fc50e'}))})
for(const signal of ['SIGTERM','SIGINT'])process.once(signal,stop)
