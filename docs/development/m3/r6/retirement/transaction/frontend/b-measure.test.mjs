import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import {MIB} from './b-partition.mjs'
import {SQLITE_FLOOR_BYTES,classifyWriteError,writeChunk,fill,cleanup} from './b-measure.mjs'

const ioOf=(overrides)=>({openSync:()=>7,writeSync:()=>0,closeSync:()=>{},unlinkSync:()=>{},...overrides})

test('classifyWriteError：保留错误码与消息，缺省为 null',()=>{
  assert.deepEqual(classifyWriteError({code:'ENOSPC',message:'no space left'}),{code:'ENOSPC',message:'no space left'})
  assert.deepEqual(classifyWriteError(new Error('boom')),{code:null,message:'boom'})
  assert.deepEqual(classifyWriteError(undefined),{code:null,message:''})
})

test('安装区 SQLite 下限常量与第 42 批证据一致',()=>{
  assert.equal(SQLITE_FLOOR_BYTES,135249920)
  assert.equal(SQLITE_FLOOR_BYTES>128*1024*1024,true)
})

test('writeChunk：短写继续补写直至写满，并计数',()=>{
  const seen=[]
  const io=ioOf({writeSync:(fd,buf,off,len)=>{seen.push([off,len]);return Math.min(len,256)}})
  const r=writeChunk('/virtual/f',Buffer.alloc(1024,1),io)
  assert.equal(r.created,true)
  assert.equal(r.error,null)
  assert.equal(r.bytes,1024)
  assert.equal(r.calls,4)
  assert.equal(r.shortWrites,3)
  assert.deepEqual(seen,[[0,1024],[256,768],[512,512],[768,256]])
})

test('writeChunk：零写判为错误，不死循环',()=>{
  const r=writeChunk('/virtual/f',Buffer.alloc(8,1),ioOf({writeSync:()=>0}))
  assert.equal(r.created,true)
  assert.equal(r.bytes,0)
  assert.equal(r.error.code,'EZEROWRITE')
})

test('writeChunk：open 失败不视为本次创建，且不写不删',()=>{
  const io=ioOf({
    openSync:()=>{const e=new Error('exists');e.code='EEXIST';throw e},
    writeSync:()=>{throw new Error('不应调用 writeSync')},
    unlinkSync:()=>{throw new Error('不应调用 unlinkSync')},
  })
  const r=writeChunk('/virtual/f',Buffer.alloc(8,1),io)
  assert.equal(r.created,false)
  assert.equal(r.bytes,0)
  assert.equal(r.error.code,'EEXIST')
})

test('fill：写失败按实际已写字节计，且只删本次创建的文件',()=>{
  const unlinked=[]
  const io=ioOf({
    writeSync:(fd,buf,off)=>{if(off===0)return 4096;const e=new Error('no space');e.code='ENOSPC';throw e},
    unlinkSync:(p)=>unlinked.push(p),
  })
  const r=fill('/virtual','fill',8*MIB,io)
  assert.equal(r.written,0)
  assert.equal(r.firstError.code,'ENOSPC')
  assert.equal(r.firstError.atBytes,4096)
  assert.equal(r.firstError.created,true)
  assert.deepEqual(unlinked,['/virtual/fill-000000'])
  assert.deepEqual(r.files,[])
})

test('fill：短写按实际字节累计，不再按整块计',()=>{
  const r=fill('/virtual','fill',8192,ioOf({writeSync:(fd,buf,off,len)=>Math.min(len,4096)}))
  assert.equal(r.written,MIB)
  assert.equal(r.shortWrites,255)
  assert.equal(r.files.length,1)
})

test('fill：同名预存物不得被删除',()=>{
  const dir=fs.mkdtempSync(new URL('./tmp-b-measure-',import.meta.url).pathname)
  try{
    const pre=dir+'/fill-000000'
    fs.writeFileSync(pre,'PRE-EXISTING')
    const r=fill(dir,'fill',4*MIB)
    assert.equal(r.firstError.code,'EEXIST')
    assert.equal(r.firstError.created,false)
    assert.equal(r.written,0)
    assert.deepEqual(r.files,[])
    assert.equal(fs.readFileSync(pre,'utf8'),'PRE-EXISTING')
  }finally{fs.rmSync(dir,{recursive:true,force:true})}
})

test('cleanup：删除失败不抛出',()=>{
  assert.doesNotThrow(()=>cleanup(['/nonexistent/a','/nonexistent/b']))
})
