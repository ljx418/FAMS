import fs from 'node:fs'
import assert from 'node:assert/strict'
import { inputs, pin, read, sha } from '../history/files.mjs'
import { replace, writeBundle } from '../reads/overlay.mjs'
import { prior, names, sources, sourceKey } from './source.mjs'

const [work,input,name] = process.argv.slice(2)
assert.match(input,/^k10-src-\d\d$/)
assert.match(name,/^k10-run-\d\d$/)
const root = work + '/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const old = root+'/k9-run-01', src = root+'/'+input, out = root+'/'+name
const base = JSON.parse(read(old+'/receipt.json',prior.receipt))
const rows = JSON.parse(read(old+'/rows.json',base.rows.sha256))
const files = inputs(old,base.payload)
assert.equal(files.size,base.files)
const hashes = sources(work,files)
const compiled = inputs(src,'df9d9de5ebd81744179564490de155f0259671174663b9c37a2b63cce8225b39')
for(const [key,bytes] of compiled) {
  if(key.startsWith('root:C/backend/src/')) assert(bytes.equals(files.get(key)),key)
}
for(const file of names) assert.equal(sha(compiled.get(sourceKey(file))),hashes[file])
const dir = src+'/capture'
const previous = JSON.parse(read(root+'/k9-src-03/capture/capture-manifest.json',prior.capture))
const current = JSON.parse(read(dir+'/capture-manifest.json','181e512b6ac20a5fef38dfc54dfe414a8f688a002cd1457ec71706d455595384'))
const {changes, ...meta} = current
const {changes: before, ...baseline} = previous
assert.deepEqual(meta,baseline)
const changed = new Set(["db/detailReads.js.map","db/detailReads.js","services/position/positionService.js.map","services/position/positionService.js","services/position/positionService.d.ts.map"])
const patch = []
for (const [file,prev] of Object.entries(before)) {
  if(!changed.has(file)) {
    assert.deepEqual(changes[file],prev)
    read(root+'/k9-src-03/capture/'+file,prev.sha256)
  }
}
for (const [file,rec] of Object.entries(changes)) {
  if(!changed.delete(file)) {
    assert.deepEqual(rec,before[file])
    continue
  }
  const bytes = read(dir+'/'+file,rec.sha256)
  assert.equal(bytes.length,rec.bytes)
  const key = 'root:build.ready/'+file
  const row = rows.find(entry=>entry.path==='backend/dist/'+file)
  const isNew = file.startsWith(names[0]+'.')
  assert.deepEqual([row.forward,row.rollback],isNew?['create','remove']:['replace','replace'])
  assert.deepEqual(row.C,pin(files.get(key) ?? read(work+'/d47/final/build.ready/'+file,rec.previousSha256)))
  assert(![row.N?.sha256,row.C.sha256,row.R?.sha256].includes(rec.sha256))
  if(file.endsWith('.map')) {
    const map = JSON.parse(bytes)
    assert.equal(map.file,file.split('/').pop().slice(0,-4))
    assert.equal(map.sources.length,1)
    assert(map.sources[0].endsWith('/src/'+file.split('.')[0]+'.ts'))
  }
  patch.push({file,from:row.C,to:pin(bytes)})
  row.C = pin(bytes)
  files.set(key,bytes)
}
assert.equal(changed.size,0)
const ledger = 'root:C/backend/tests/retire19/rows.json'
const updated = Buffer.from(JSON.stringify(rows))
files.set(ledger,updated)
const layers = {}
for (const role of ['N', 'C', 'R']) {
  const entries = rows.filter(row => row[role] && row.path.startsWith('backend/dist/'))
  entries.sort((a, b) => {
    const left = a.path.split('/'), right = b.path.split('/')
    const i = left.findIndex((s, n) => s !== right[n])
    return i < 0 ? 0 : left[i] < right[i] ? -1 : 1
  })
  const lines = entries.map(row => ['F', row.path.slice(13), row[role].sha256, row[role].bytes].join('\t'))
  layers[role] = { files: entries.length, bytes: entries.reduce((n, row) => n + row[role].bytes, 0),
    digest: sha(lines.join('\n') + '\n') }
}
assert.equal(layers.N.digest, '396f09e3cba5ff534854df47f5fa1bb8a1a49255b33e5d55bbccda864ed9413c')
assert.equal(layers.C.files, 2046)
assert.equal(layers.R.files, 2706)

assert.equal(layers.R.digest, 'deeb4bb4b7afef2fe3c41ebe98e0a135010c7c7b0c00c23bbf72f3ba85e57e7b')
assert.deepEqual(layers.N,base.layers.N)
assert.deepEqual(layers.R,base.layers.R)
assert.notEqual(layers.C.digest,base.layers.C.digest)
const payload = writeBundle(out,files,[old,src],dir)
const runner = {}
for (const [file,hash] of Object.entries(base.runner)) {
  const initial = read(old+'/'+file,hash)
  if(file==='entry.sh') {
    let shell = replace(initial.toString(),base.rows.sha256,sha(updated))
    if(updated.length!==base.rows.bytes) shell = replace(shell,String(base.rows.bytes),String(updated.length))
    fs.writeFileSync(out+'/'+file,shell,{mode:0o400,flag:'wx'})
    runner[file] = sha(shell)
  } else if (file==='rows.json') {
    fs.linkSync(out+'/payload/'+ledger.replace(':','/'),out+'/'+file)
    runner[file] = sha(updated)
  } else {
    fs.linkSync(old+'/'+file,out+'/'+file)
    runner[file] = hash
  }
  read(out+'/'+file,runner[file])
}
const receipt = {phase:'E48-K10',previous:base.rows.sha256,rows:pin(updated),layers,
  changes:patch,sources:hashes,files:files.size,payload,runner}
fs.writeFileSync(out+'/receipt.json',JSON.stringify(receipt,null,2)+'\n',{flag:'wx',mode:0o400})
console.log(JSON.stringify(receipt))
