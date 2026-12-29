// Code emitted only in CAP185's private Windows rehearsal. The parent remains
// synchronous at every custody boundary. No rename, journal or DB operation
// runs in the worker pool.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

async function volumeWorker({dir,source}) {
  guard()
  const device = BigInt(volumePin[0])
  const layer = '/work/C/app/backend/dist'
  const writable = [old,next,delta,undo].includes(dir)
  assert(writable || (!source && [active,layer].includes(dir)), 'IO_PATH')
  assert.equal(volumeFsType(),'9p')
  const io = fs.promises
  async function batch(items,fn) {
    let i = 0
    await Promise.all(Array.from({length:Math.min(12,items.length)},async()=>{
      while(i < items.length) await fn(items[i++])
    }))
  }
  if (source) {
    assert.equal(fs.realpathSync(path.dirname(dir)),path.dirname(dir))
    assert.equal(fs.statSync(path.dirname(dir),{bigint:true}).dev,device)
    fs.mkdirSync(dir)
    const made = new Set()
    const leaves = Object.entries(source)
    for (const [p,meta] of leaves) {
      assert(/^(?:(?:backend|frontend)\/dist\/[\w@.-]+(?:\/[\w@.-]+)*|scripts\/fams-task-recovery-lifecycle\.mjs)$/.test(p))
      assert(!p.split('/').some(k=>k==='.'||k==='..'))
      assert(['N','C','R'].includes(meta.side))
      const parent = path.dirname(dir+'/'+p)
      if (made.has(parent)) continue
      fs.mkdirSync(parent,{recursive:true})
      assert.equal(fs.realpathSync(parent),parent)
      made.add(parent)
    }
    await batch(leaves,async ([p,meta])=>{
      const bytes = read('/work/'+meta.side+'/'+p,meta)
      await io.writeFile(dir+'/'+p,bytes,{flag:'wx',mode:0o400})
    })
    return {copied:leaves.length}
  }
  const real = volumeRealLedger('inventory')
  const rows = []
  let kib = 0, dirs = [dir]
  while(dirs.length) {
    const entries = []
    await batch(dirs,async d=>{
      assert.equal(await io.realpath(d),d,'PATH_DRIFT')
      const st = await io.lstat(d,{bigint:true})
      assert(st.isDirectory() && st.dev===device,'DIR_DRIFT')
      for (const name of await io.readdir(d)) entries.push(d+'/'+name)
    })
    dirs = []
    await batch(entries,async f=>{
      const st = await io.lstat(f,{bigint:true})
      assert.equal(st.dev,device,'DEVICE_DRIFT')
      if (st.isDirectory()) { dirs.push(f); return }
      assert(st.isFile() && st.nlink===1n && st.uid===BigInt(process.getuid()),'IDENTITY_DRIFT')
      const handle = await io.open(f,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
      try {
        const opened = await handle.stat({bigint:true})
        assert(opened.dev===st.dev && opened.ino===st.ino && opened.nlink===1n && opened.isFile())
        assert.equal(await io.readlink('/proc/self/fd/'+handle.fd),f,'PATH_DRIFT')
        const bytes = await handle.readFile()
        assert.equal(BigInt(bytes.length),st.size)
        assert(st.mode>=0n && st.mode<=9007199254740991n,'MODE_RANGE')
        kib += volumeKib(st,real)
        rows.push([f.slice(dir.length+1),{ino:String(st.ino),mode:Number(st.mode),bytes:bytes.length,sha:sha(bytes)}])
      } finally { await handle.close() }
    })
  }
  return {rows,kib,real}
}

function nativeTree(dir,source=null) {
  assertVolume()
  const child = spawnSync(process.execPath,[here,'--volume-tree'],{
    input:JSON.stringify({dir,source}),encoding:'utf8',maxBuffer:4*1024*1024,
    timeout:30000,env:{...process.env,UV_THREADPOOL_SIZE:'12'},
  })
  if(child.error) throw child.error
  assert.equal(child.status,0,child.stderr)
  const result = JSON.parse(child.stdout)
  if(source) assert.equal(result.copied,Object.keys(source).length)
  else {
    assert.equal(result.rows.length,result.real.files)
    volumeReal.push(result.real)
  }
  return result
}

function nativeInspect(dir,files) {
  const {rows,kib} = nativeTree(dir)
  assert.deepEqual(rows.map(([p])=>p).sort(),keys(files))
  for (const [p,meta] of rows) {
    assert.equal(meta.bytes,files[p].bytes,p)
    assert.equal(meta.sha,files[p].sha256,p)
  }
  return kib
}

function nativeScan(dirs) {
  const files = new Map(), seen = new Set()
  let kib = 0
  for (const [tag,dir] of Object.entries(dirs)) {
    const part = nativeTree(dir)
    kib += part.kib
    for (const [p,meta] of part.rows) {
      assert(!seen.has(meta.ino),'DUPLICATE_INODE')
      seen.add(meta.ino)
      files.set(tag+'/'+p,meta)
    }
  }
  return {files,kib}
}

function nativeLayer(dir) {
  const {rows} = nativeTree(dir)
  // Match layerDigest's depth-first walk: compare names one segment at a time.
  rows.sort(([a],[b])=>{
    const x=a.split('/'),y=b.split('/')
    for(let i=0;i<x.length;i++) if(x[i]!==y[i]) return x[i]<y[i]?-1:1
    return 0
  })
  const bytes = rows.reduce((n,[,m])=>n+m.bytes,0)
  const digest = sha(rows.map(([p,m])=>['F',p,m.sha,m.bytes].join('\t')).join('\n')+'\n')
  return {dir,files:rows.length,links:0,bytes,digest}
}

function replaceBlock(text,first,last,pin,body) {
  const start=text.indexOf(first), end=text.indexOf(last,start)+last.length
  assert(start!==-1 && end>start && start===text.lastIndexOf(first),'IO_ANCHOR')
  const previous=text.slice(start,end)
  assert.equal(createHash('sha256').update(previous).digest('hex'),pin,'IO_SOURCE')
  return text.slice(0,start)+body+text.slice(end)
}

export function withNativeIO(updates,returning,sub) {
  const control='e48-control-k11.mjs', compact='compact-live.mjs', slots='slots.mjs'
  const helpers = [volumeWorker,nativeTree,nativeInspect,nativeScan,nativeLayer].join('\n')
  let driver = replaceBlock(updates[slots].toString(),'function copy(dir, files) {','  return kib\n}',
    '6064595a9cb2b07d25281479e2048f83c8ad7479b11c49326367d9693717df6f',
    helpers + '\nexport {nativeScan,nativeLayer}\nfunction copy(dir,files) { nativeTree(dir,files) }\nconst inspect=nativeInspect')
  driver = sub(driver,'if (process.argv[1] === here) {',`if (process.argv[1] === here && process.argv[2] === '--volume-tree') {
  assert.equal(process.argv.length,3)
  console.log(JSON.stringify(await volumeWorker(JSON.parse(fs.readFileSync(0,'utf8')))))
} else if (process.argv[1] === here) {`)
  const scan = replaceBlock(updates[compact].toString(),'  const files = new Map()','      kib+=shared.volumeKib(st, real)\n    }\n  }',
    '87d811a605b87e01a97735155e95c131b6910fdb51f8e0ec1bb5917706cedbb2','  const {files,kib} = shared.nativeScan(dirs)')
  let controller = sub(updates[control].toString(),"import { layerDigest } from '/work/e48-tools/e48-layer.mjs'",
    "import { nativeLayer as layerDigest } from './slots.mjs'")
  if (returning) controller = replaceBlock(controller,'  const files = new Map()','      kib += shared.volumeKib(st, real)\n    }\n  }',
    '5dddee916f251125de35fd8d3fd283d2b7c976247bdf9d5cd486e27b815c9c12','  const {files,kib} = shared.nativeScan(dirs)')
  for (const [key,text] of [[slots,driver],[compact,scan],[control,controller]]) {
    execFileSync(process.execPath,['--input-type=module','--check'],{input:text})
    updates[key]=Buffer.from(text)
  }
}
