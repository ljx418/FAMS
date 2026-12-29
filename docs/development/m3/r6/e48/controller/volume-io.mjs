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

// Check the actual opened descriptor rather than resolving the same 9p
// path separately. Keep parent pins, same-mount checks and serial renames.
function fdHeader(target,dir=false) {
  const fd=fs.openSync(target,fs.constants.O_NONBLOCK|fs.constants.O_NOFOLLOW|fs.constants.O_RDONLY|(dir?fs.constants.O_DIRECTORY:0))
  try {
    assert.equal(fs.readlinkSync('/proc/self/fd/'+fd),target,'MOVE_PATH')
    const st=fs.fstatSync(fd,{bigint:true})
    assert((dir ? st.isDirectory() : st.isFile() || st.isDirectory()) && String(st.dev)===volumePin[0],'MOVE_DEV')
    if(target===volumeRoot) assert.equal(String(st.ino),volumePin[1],'MOVE_ROOT')
    const row=fs.readFileSync('/proc/self/fdinfo/'+fd,'utf8').split(String.fromCharCode(10)).find(line=>line.startsWith('mnt_id:'))
    assert(row,'MOVE_MNT_ID')
    return row.slice(row.indexOf(':')+1).trim()
  } finally { fs.closeSync(fd) }
}
function move(from,to) {
  assert(volumeWithin(from) && volumeWithin(to) && path.resolve(to)===to,'MOVE_RANGE')
  const mount=fdHeader(volumeRoot,true)
  assert.equal(fdHeader(from),mount,'MOVE_MNT_ID')
  assert.equal(fdHeader(path.dirname(from),true),mount,'MOVE_PARENT_FROM')
  assert.equal(fdHeader(path.dirname(to),true),mount,'MOVE_PARENT_TO')
  assert.equal(fs.lstatSync(to,{throwIfNoEntry:false}),undefined)
  fs.renameSync(from,to)
}

// The normal deadline includes both reviews, their projections and the old
// client. Keep the lost-reply fault outside that deadline, on the same clock.
function deploymentClock(text,sub) {
  const web = "    await web.online('C', projectionExpectation)"
  const lost = '    const unacknowledged = await discardReply(receipt)'
  const history = "    const rHistoryVol = await readReview(BACKEND, 'vol')"
  const restored = "    await web.online('R', projectionExpectation)"
  const first = '    await ledger.first()'
  text = sub(text,web+'\n'+first,first)
  text = sub(text,lost,`    const tick = phase => console.log('E48_DEPLOY '+JSON.stringify({phase,ns:process.hrtime.bigint().toString()}))
    const expectedEffects = effects()
    const current = evaluateProjectionAssociation(await projections(BACKEND, cThs.id), projectionExpectation)
    assert(current.ok && current.unverified.length === 0)
${web}
    assert.equal(effects(),expectedEffects)
    assert.deepEqual(receipt.findings,[])
    tick('verified-C')
${lost}
    tick('decision-R')`)
  text = sub(text,history,`    tick('position-R')
${history}
    tick('volatility-R')
    assert.deepEqual([rHistoryBuy,rHistoryVol],history,'R_HISTORY_DRIFT')`)
  return sub(text,restored,restored+`
    assert.deepEqual(receipt.findings,[])
    tick('verified-R')`)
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
  driver = replaceBlock(driver,'function move(from, to) {','  fs.renameSync(from,to)\n}',
    'd0bd891b7fbbd42ddbe6d65b71327781ab91124dd081ac9320eceec09f278d67',
    fdHeader.toString()+'\n'+move.toString())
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
  if (!returning) controller = deploymentClock(controller,sub)
  for (const [key,text] of [[slots,driver],[compact,scan],[control,controller]]) {
    execFileSync(process.execPath,['--input-type=module','--check'],{input:text})
    updates[key]=Buffer.from(text)
  }
}
