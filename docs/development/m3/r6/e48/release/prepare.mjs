// Assemble the Q8 file-plane check from the reviewed G6 installer, never a live path.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { plan, pin, read, sha } from '../integration/plan.mjs'

const [work, name] = process.argv.slice(2)
assert.equal(process.argv.length,4)
assert.equal(fs.realpathSync(work),work)
assert.match(path.basename(work), /^r2-replay\.[A-Za-z0-9]{8}$/)
assert.match(name,/^pack-\d{2}$/)
const root = work + '/e48/plan-a-integration'
const prev = root + '/stage-01'
const candidate = root + '/history-01'
const dest = root + '/' + name
for (const dir of [root, prev, candidate]) assert.equal(fs.realpathSync(dir),dir)
assert(!fs.existsSync(dest))
const here = fileURLToPath(new URL('.',import.meta.url))
const q8 = JSON.parse(read(candidate+'/receipt.json','20cb021cc55c03cecf079cef6130148e904850aeda7f2058388059d34dd7c2d3'))
const contractPin = 'f0c894ce0722918fe38534311ce19cfeaa97620fd5e30af7f00404e79f803e77'
const base = JSON.parse(read(prev+'/contract.json',contractPin))
assert.equal(base.after.rows.sha256,q8.previous)
const newRows = JSON.parse(read(candidate+'/rows.json',q8.rows.sha256))
const trees = Object.fromEntries(['N','C','R'].map(role => [role,
  new Map(newRows.filter(r=>r[role]).map(r=>[r.path,r[role]]))]))
const tools = work+'/d47/final/C/backend/tests/retire19/frontend'
const {summary,rows} = await plan(tools,trees)
assert.deepEqual(summary.rows,q8.rows)
assert.deepEqual(rows,newRows)
assert.deepEqual(summary.trees,base.after.trees)
for (const role of ['N','R']) assert.deepEqual(base.layers[role],q8.layers[role])

const replacement = {}
const staged = {}
const src = 'backend/src/services/runtime/serverAdmission.ts'
const pre = 'aeba308af3ca7688cb0dce85d2d490c9757c55adbfdb1f4d406ef84baa523bfb'
read(work+'/d47/final/C/'+src,pre)
const post = '80b52822f4966a019d7a7d2a3a53dd147b15b4a7fac2bab43d0864e711c73a7b'
staged[src] = read(candidate+'/payload/root/C/'+src,post)
assert.deepEqual(read(path.resolve(here,'../performance/history',src),post),staged[src])
for (const {name,from,to} of q8.changes) {
  assert.match(name,/^services\/runtime\/serverAdmission\.(?:d\.ts\.map|js|js\.map)$/)
  const key = 'backend/dist/'+name
  assert(!replacement[key])
  assert.deepEqual(trees.C.get(key),to)
  const data = read(candidate+'/payload/root/build.ready/'+name,to.sha256)
  assert.deepEqual(pin(data),to)
  staged[key] = data
  replacement[key] = {from,to}
}
assert.equal(Object.keys(replacement).length,3)
const contract = { ...base, after:summary, source:{...base.source,[src]:[pre,post]},
  layers:{...base.layers, C:q8.layers.C}, replacement }
staged['contract.json'] = Buffer.from(JSON.stringify(contract,null,2)+'\n')
const change = (text,from,to,count=1) => {
  assert.equal(text.split(from).length,count+1,from)
  return text.replaceAll(from,()=>to)
}
let sh = read(prev+'/e48-v4-ledger-isolate.sh','843b24c311e6b6af2f2b9c15606da24edc6dbec5bc3af8f9784e86da5695404f').toString()
// Mount the 76 original inputs separately. The new payload never writes to them.
sh = change(sh,'/tmp/e48tools /tmp/d47f','/tmp/delta /tmp/e48tools /tmp/d47f',2)
sh = change(sh,'mkdir -p /tmp/d47f','mkdir -p /tmp/delta /tmp/d47f')
sh = change(sh,'"$TE48:/tmp/e48tools"', '"${TE48%/*}/stage-01:/tmp/e48tools" "$TE48:/tmp/delta"')
sh = change(sh,'step g6-install node /tmp/e48tools/install.mjs','step q8-install node /tmp/delta/install.mjs')
staged['e48-v4-ledger-isolate.sh'] = sh
staged['plan.mjs'] = read(prev+'/plan.mjs','d8289b990c9bc79a8e3a5b350b4e8875979594a848113a6c2efcf7120cf650f4')
read(prev+'/e48-v4-install-proof.mjs','32f23ca5f8bf2a36a1f74613765b5006cec07dabdb7377154cac9605fbcf48b3')
let installer = read(prev+'/install.mjs','369098981a629cc6e28eb43807150322e2cad0e84fb501359900d31eefe98328').toString()
installer = change(installer, "const root = '/tmp/root'", "const delta = '/tmp/delta'\nconst root = '/tmp/root'")
installer = change(installer,"[input, '/tmp/d47f'", "[input, delta, '/tmp/d47f'")
installer = change(installer,"read(input + '/contract.json'", "read(delta + '/contract.json'")
installer = change(installer,contractPin,sha(staged['contract.json']))
const marker = 'const candidate = await plan(tools, expected)'
installer = change(installer,marker,`
for (const [key, {from,to}] of Object.entries(contract.replacement)) {
  assert.deepEqual(expected.C.get(key), from)
  assert.deepEqual(pin(read(delta + '/' + key)), to)
  expected.C.set(key,to)
}
` + marker)
installer = change(installer, "source[key] = read(input +", "source[key] = read((key === " + JSON.stringify(src) + " ? delta : input) +")
installer = change(installer, "file = role !== 'N' && special.includes(key)", `file = role === 'C' && Object.hasOwn(contract.replacement,key) ? delta + '/' + key
        : role !== 'N' && special.includes(key)`)
staged['install.mjs'] = installer
fs.mkdirSync(dest, {mode:0o700})
const pins = {}
for (const [key,bytes] of Object.entries(staged)) {
  assert.equal(path.resolve(dest,key),dest+'/'+key)
  fs.mkdirSync(path.dirname(dest+'/'+key), {recursive:true, mode:0o700})
  fs.writeFileSync(dest+'/'+key, bytes, {flag:'wx',mode:0o400})
  pins[key] = pin(read(dest+'/'+key,sha(bytes)))
}
console.log(JSON.stringify({summary,pins}))
