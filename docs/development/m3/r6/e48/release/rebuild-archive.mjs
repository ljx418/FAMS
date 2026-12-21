// The two disposable H5 *rebuilds* only. Neither pinned input tree is writable here.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { gzipSync } from 'node:zlib'
import { read, pin } from '../integration/plan.mjs'
import { checkArchive, identity, inventory, quiet, syncDir } from './capture-archive.mjs'
import { usedKiB, withStageLock } from './stage-k11.mjs'
import { k11LimitKiB } from './matrix.mjs'

const jobs = [
  ['host-src','src-rebuilt',18,'4db5bc4e07efe97c32771b10c4733bd08aeeb9dad60ba8ca4f203d06ae8660d8',
   '6bf409b51ad7f149510a4c93c039f902b39bd2dddefc407b66c1a5fbf8c2e941',
   '82ebf082497c3fa144c8bd79e0481645541b674180157a961c14daf1cc76c0f8'],
  ['host-v1','payload-rebuilt',22,'e2c512980cd08d7059c2c999585ec0388d7bf8ba5f14b763215d5dc6a75d20a0',
   '2356618278b89306dead5ce99c35efc7e5fb4bdf6a32827ccc89c8ae85911225',
   'fc07466984b1814cd475b70aee96518637b778e9bf60ca4232b0cf8669b667fd'],
]
const blocks = ({length})=>4*Math.ceil(length/4096)
const [,,work,space,mode]=process.argv
assert.equal(process.argv.length,5)
assert(['--plan','--archive-h5-rebuilds','--verify'].includes(mode))
const packed=mode==='--verify'
await withStageLock(work,space,(_stage,lock)=>{
  const root=work+'/e48/plan-a-host-codex/'
  const used=usedKiB(work,space)
  let peak=used,final=used,checked=0
  const queue=[]
  for(const [keep,name,count,manifest,keepId,copyId] of jobs) {
    const src=root+keep, dst=root+name
    const original=inventory(src,keepId)
    const proof=packed?null:inventory(dst,copyId)
    const contents=read(src+'/files.txt',manifest).toString().trim().split('\n')
    const hashes=new Map(contents.map(line=>{
      const [,hash,side,file]=line.match(/^([0-9a-f]{64})  (root|assembled-R):([a-zA-Z0-9_./-]+)$/)
      assert(!file.split('/').some(x=>!x||x==='.'||x==='..'))
      return ['payload/'+side+'/'+file,hash]
    }))
    assert.equal(hashes.size,count)
    const expected=[]
    for(const [file,binding] of original) {
      if(!file) continue
      const from=dst+'/'+file
      if(fs.lstatSync(src+'/'+file).isDirectory()) {
        assert(fs.lstatSync(from).isDirectory())
        identity(dst,file)
        expected.push(file)
        continue
      }
      const value=read(src+'/'+file,hashes.get(file))
      const archive=gzipSync(value,{level:9})
      const eligible=file.startsWith('payload/root/') && value.length>16384 && blocks(archive)<blocks(value)
      if(file.startsWith('payload/')) {
        assert(hashes.has(file))
        checked++
      } else assert(['entry.sh','receipt.json','files.txt'].includes(file))
      const suffix=packed && eligible?'.gz':''
      const actual=read(from+suffix)
      identity(dst,file+suffix)
      assert.deepEqual(suffix?checkArchive(actual,pin(value)):actual,value)
      expected.push(file+suffix)
      if(eligible) queue.push({src,dst,file,archive,binding,before:proof?.get(file),expected:pin(value)})
    }
    assert.deepEqual(fs.readdirSync(dst,{recursive:true}).sort(),expected.sort())
    if(!packed) { quiet(src);quiet(dst) }
  }
  assert.equal(checked,40)
  assert.equal(queue.length,22)
  if(packed) return console.log(JSON.stringify({used,checked,compressed:queue.length}))
  assert.equal(used,141168)
  queue.sort((a,b)=>blocks(a.archive)-blocks(b.archive))
  for(const t of queue) {
    peak=Math.max(peak,final+blocks(t.archive))
    final+=blocks(t.archive)-blocks({length:t.expected.bytes})
  }
  assert(peak<k11LimitKiB)
  assert.equal(final,138320)
  const result={used,peak,final,checked,compressed:queue.length}
  if(mode==='--plan') return console.log(JSON.stringify(result))
  for(const {src,dst,file,archive,binding,before,expected} of queue) {
    const from=dst+'/'+file, to=from+'.gz', dir=path.dirname(from)
    const unchanged=()=>{
      lock()
      assert.deepEqual(identity(src,file),binding)
      assert.deepEqual(identity(dst,file),before)
    }
    unchanged()
    fs.writeFileSync(to,archive,{flag:'wx',mode:0o600,flush:true})
    syncDir(dir)
    const restored=checkArchive(read(to),expected)
    assert.deepEqual(restored,read(src+'/'+file,expected.sha256))
    assert.deepEqual(restored,read(from,expected.sha256))
    unchanged()
    fs.unlinkSync(from)
    syncDir(dir)
  }
  for(const [keep,,,,keepId] of jobs) inventory(root+keep,keepId)
  assert.equal(usedKiB(work,space),final)
  console.log(JSON.stringify(result))
})
