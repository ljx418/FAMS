import fs from 'node:fs'
import assert from 'node:assert/strict'
import { sha, pin, read, inputs as history } from '../history/files.mjs'
import { overlay, baseLedger, mountGraph, paths, replace, writeBundle } from './overlay.mjs'

const [work, inputName, name] = process.argv.slice(2)
assert.match(name,/^k9-run-\d\d$/)
assert.match(inputName,/^k9-src-\d\d$/)
const root = work + '/e48/plan-a-integration'
assert.equal(fs.realpathSync(root),root)
const output = root + '/' + name
const input = root + '/' + inputName
const old = root + '/history-01'
const capture = input + '/capture'
const base = JSON.parse(read(old+'/receipt.json','20cb021cc55c03cecf079cef6130148e904850aeda7f2058388059d34dd7c2d3'))
assert.equal(base.rows.sha256,baseLedger)
const rows = JSON.parse(read(old+'/rows.json',baseLedger))
const baseline = JSON.parse(read(root+'/history-src-01/capture/capture-manifest.json',
  '963667e7a986aaf1634e091f16046f17c0355574c3fffb4e7edb2a48e5d18654'))
const files = history(old,base.payload)
assert.equal(files.size,base.files)
const sources = overlay(work+'/d47/final',files)
const payload = read(input+'/files.txt', '9740b3199e1cb0e90069cf6fb65f236afc3597968313bcc8c9751c891ae072ba')
for (const line of payload.toString().trimEnd().split('\n')) {
  const [hash,key]=line.split('  ')
  if(key.startsWith('root:C/backend/src/')) assert.equal(sha(files.get(key)),hash)
}
const result = JSON.parse(read(capture+'/capture-manifest.json','c4a784162d86251cc6595b1377e5b17fd67780c86aea3a2641fc83269811252d'))
assert.deepEqual([result.phase,result.inputs,result.emitted,result.rowsSha256,result.leaseRewritten],
  [baseline.phase,baseline.inputs+1,baseline.emitted+4,baseline.rowsSha256,baseline.leaseRewritten])
const expected = [
  'services/mcp/portfolioWorkflowFacade.d.ts',
  ...['.js','.js.map','.d.ts','.d.ts.map'].map(x=>paths.module+x),
  ...['.js','.js.map','.d.ts.map'].map(x=>paths.task+x),
  ...['.js','.js.map','.d.ts','.d.ts.map'].map(x=>paths.review+x),
  'services/review/alipayOneClickReviewService.d.ts',
].sort()
const next = new Set(expected)
for (const [file, info] of Object.entries(baseline.changes)) {
  assert(result.changes[file])
  if(!next.has(file)) assert.deepEqual(result.changes[file], info)
}
const byPath=new Map(rows.map(row=>[row.path,row]))
const changes=[]
for (const [file, rec] of Object.entries(result.changes)) {
  const data=read(capture+'/'+file,rec.sha256)
  assert.equal(data.length,rec.bytes)
  if(rec.sha256===baseline.changes[file]?.sha256) continue
  assert(next.delete(file),file)
  const path='backend/dist/'+file
  const row=byPath.get(path)
  if (file.startsWith(paths.module+'.')) {
    assert(!row && rec.previousSha256===null)
    rows.push({ path,N:null,C:pin(data),R:null,forward:'create',rollback:'remove' })
  } else {
    assert(row?.C && row.N && row.R)
    assert.deepEqual([row.forward,row.rollback],['replace','replace'])
    assert.equal(row.C.sha256,baseline.changes[file]?.sha256 ?? rec.previousSha256)
    assert(![row.N.sha256,row.R.sha256].includes(rec.sha256))
    if(file.endsWith('.d.ts')) {
      const original = files.get('root:build.ready/'+file)
      const revised = original.toString().replace(/^( +)targetPositionPct: number \| null;\n\1actionType: string;$/gm,
        (_,s)=>s+'actionType: string;\n'+s+'targetPositionPct: number | null;')
      assert.equal(sha(revised),rec.sha256)
    }
    if(file.endsWith('.map')) {
      const map=JSON.parse(data)
      assert.equal(map.file,file.split('/').pop().slice(0,-4))
      assert.equal(map.sources.length,1)
      assert(map.sources[0].endsWith('/src/'+file.split('.')[0]+'.ts'))
    }
  }
  changes.push({file,from:row?.C??null,to:pin(data)})
  if(row) row.C=pin(data)
  files.set('root:build.ready/'+file,data)
}
assert.equal(next.size,0)
rows.sort((a,b)=>a.path<b.path?-1:a.path>b.path?1:0)
assert.equal(new Set(rows.map(r=>r.path)).size,3127)
const ledger='root:C/backend/tests/retire19/rows.json'
const updated=Buffer.from(JSON.stringify(rows))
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
const source = read(old+'/entry.sh',base.runner['entry.sh']).toString()
const shell = replace(replace(mountGraph(source),baseLedger,sha(updated)),String(base.rows.bytes),String(updated.length))
const additions = {
  'entry.sh': Buffer.from(shell),
  'r6journeyResearch.test.ts': read(old+'/r6journeyResearch.test.ts',base.runner['r6journeyResearch.test.ts']),
  'wall-clock.ts': read(old+'/wall-clock.ts',base.runner['wall-clock.ts']),
}
const receipt = {
  phase:'E48-K9',previous:baseLedger,rows:pin(updated),layers,changes,sources,files:files.size,
  payload:writeBundle(output,files,[input,old],capture), runner:{}
}
for(const [key,data] of Object.entries(additions)) {
  fs.writeFileSync(output+'/'+key,data,{mode:0o400,flag:'wx'})
  receipt.runner[key]=sha(read(output+'/'+key,sha(data)))
}
fs.linkSync(output+'/payload/'+ledger.replace(':','/'),output+'/rows.json')
receipt.runner['rows.json']=sha(read(output+'/rows.json',sha(updated)))
fs.writeFileSync(output+'/receipt.json',JSON.stringify(receipt,null,2)+'\n',{mode:0o400,flag:'wx'})
console.log(JSON.stringify(receipt))
