// Code emitted only in CAP185's private Windows rehearsal. The parent remains
// synchronous at every custody boundary. No rename, journal or DB operation
// runs in the worker pool.
import { createHash } from 'node:crypto'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { prestartDriver } from './prestart-driver.mjs'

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

// Separate synthetic negative control from the two archived histories and
// from current strategy eligibility. Run before the isolated writer starts.
async function seedExpiryControl() {
  assert.equal(APP_DB,'/work/C/app/backend/prisma/dev.db')
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX,'platform-candidate-v1')
  assert.equal(backendProcesses().length,0)
  assert.equal(writerRecord().present,false)
  const { prisma } = await import('/work/C/backend/src/db/prisma.js')
  const completedAt = new Date('2025-01-02T00:00:00Z')
  const id = 'expired-position', userId = 'default', status = 'completed'
  const currentAdvice = {planId:id,planVersion:1,planHash:'a'.repeat(64),
    validUntil:completedAt.toISOString(),executionEligible:false,manualReviewEligible:false}
  const report = {reviewId:id,status,completedAt,schemaVersion:'fams.daily-portfolio-review.v2',
    oneClickWorkflow:{currentAdvice,readyForHumanReview:false,
      tradeDrafts:[{legId:'expired-leg',validUntil:currentAdvice.validUntil}]}}
  try {
    await prisma.operation.create({data:{
      id:'op-'+id,userId,status,completedAt,type:'daily_portfolio_review',
      inputJson:JSON.stringify({brokerWorkflow:false,oneClickContext:{currentAdvice}}),
      resultJson:JSON.stringify({reviewId:id,status,adviceId:null}),
      dailyReviewRun:{create:{id,userId,status,sessionType:'manual',triggerSource:'manual',
        completedAt,generatedAt:completedAt,reportJson:JSON.stringify(report)}},
    }})
    // Same stable synthetic scope as r6roundHot. Broker rows are keyed by
    // explicit capture ID; neither is a capabilities snapshot.
    if (switchScene === 'warm-research-down') {
      const capturedAt = new Date(Date.now() - 60_000)
      for (const accountSource of ['alipay','tonghuashun']) {
        const documentType = accountSource === 'alipay' ? 'fund_portfolio' : 'holding'
        const lookup = {userId,accountSource,documentType,status:'confirmed'}
        assert.equal(await prisma.screenshotCapture.count({where:lookup}),0)
        const bytes = Buffer.from('synthetic-cache-key:' + accountSource)
        await prisma.screenshotCapture.create({data:{
          ...lookup, mimeType:'application/octet-stream', storagePath:'synthetic/'+accountSource,
          sizeBytes:bytes.length, sha256:createHash('sha256').update(bytes).digest('hex'),
          capturedAt, confirmedAt:capturedAt,
        }})
      }
    }
  } finally { await prisma.$disconnect() }
}

async function checkExisting(version) {
  const before = effects()
  const get = async path => {
    const r = await http(BACKEND,'GET',path)
    assert.equal(r.status,200,path)
    return r.json
  }
  const record = await get(P+'buy?userId=default')
  const binding = record.report.oneClickWorkflow.currentAdvice
  assert.equal(binding.planId,'plan-buy')
  assert.equal(binding.planVersion,1)
  assert.match(binding.planHash,/^[0-9a-f]{64}$/)
  for (const id of ['op-buy','op-vol']) {
    const task = await get('/api/v1/operations/'+id+'?userId=default')
    assert.equal(task.id,id)
    assert.equal(task.status,'completed')
    assert.equal(task.userId,'default')
  }
  if (version === 'C') {
    const {result} = await get('/api/v1/workflows/contracts/position/1?reviewId=expired-position')
    assert(result.historyOnly && result.executionAllowed === false && result.analysis.precision === false)
    assert(result.blockers.includes('CURRENT_ADVICE_EXPIRED') && result.blockers.includes('POSITION_LEG_EXPIRED'))
    assert.deepEqual(result.drafts,[])
  }
  assert.equal(before,effects())
  const observed = {version,plan:binding.planHash,tasks:2,expiredRejected:version==='C',unchanged:true}
  console.log('E48_EXISTING '+JSON.stringify(observed))
  return observed.plan
}

async function warmOffline() {
  const before = effects()
  for (const channel of ['alipay','tonghuashun']) {
    let checkedAt = 0
    for (let i=0;i<2;i++) {
      const {status,json} = await http(BACKEND,'GET','/health/capabilities/'+channel)
      assert.equal(status,200)
      assert.equal(json.channel,channel)
      assert(json.technicalOnly && json.history.ready && !json.research.ready)
      assert.deepEqual(json.research.blockers,['research:UNAVAILABLE'])
      console.log('E48_WARM '+JSON.stringify({i,channel,cache:json.basicCacheHit,
        checkedAt:json.checkedAt,account:json.account.ready,last:json.research.lastSuccessAt,
        history:json.history.ready,research:json.research.blockers}))
      assert.equal(json.basicCacheHit,i===1)
      assert.equal(json.account.ready,true)
      assert.equal(json.research.lastSuccessAt,null)
      assert(Number.isSafeInteger(json.checkedAt) && json.checkedAt > checkedAt)
      checkedAt = json.checkedAt
    }
  }
  assert.equal(before,effects())
}

// Scenario selection is injected into the sealed shell, never inherited from
// the outer environment or inferred from the batch number.
function installScenarios(text,sub,returning) {
  const boot = '  await seedReceiptHistory()'
  const setup = `const switchScene = process.env.E48_SWITCH_SCENE
const normalOnly = ['idle','inflight','warm-research-down'].includes(switchScene)
assert(${returning ? "['calibration-n','startup-failure']" : "['calibration-r','idle','inflight','committed-lost-ack','warm-research-down','interrupted-revert']"}.includes(switchScene))
console.log('E48_SWITCH_SCENE '+switchScene)
${seedExpiryControl}
${checkExisting}
${warmOffline}
`
  text = sub(text,boot,boot+'\n  await seedExpiryControl()')
  text = sub(text,'const scenario = process.argv[2]',setup+'const scenario = process.argv[2]')
  text = sub(text,'    const nBefore = effects()',`    const nBefore = effects()
    const oldPlan = await checkExisting('N')`)
  if (returning) {
    const guard = "    e48DbWin.capture('after-reads')"
    return sub(text,guard,`    assert.equal(await checkExisting('N'),oldPlan)
${guard}`)
  }
  const stop = "    const nStop = await stopVersion(cookie, 'N-before-C')"
  const normal = "    e48Guard('normal', 'stop-before')"
  text = sub(text,normal+'\n'+stop,`    if (switchScene==='warm-research-down') {
      assert.equal(await checkExisting('N'),oldPlan)
      for (const row of history) assert.deepEqual(await readReview(BACKEND,row.id),row)
    }
${normal}
    const nStop = switchScene==='inflight'
      ? await settleWithTraffic(cookie,'buy','pre-cutover',nBefore,nStart.pid,'N-before-C')
      : await stopVersion(cookie,'N-before-C')`)
  const start = 'async function settleWithTraffic(cookie,review,key,expected,expectedPid) {'
  const source = text.slice(text.indexOf(start),text.indexOf('async function startVersion('))
  const drain = source.replace(start,`async function settleWithTraffic(cookie,review,key,expected,expectedPid,leg='C-before-R') {
  const extra = (event,data) => {
    if (leg === 'C-before-R') observe(leg,event,data)
    else console.log('E48_N_GUARD '+JSON.stringify({event,data}))
  }`)
    .replace("stopVersion(cookie,'C-before-R')","stopVersion(cookie,leg)")
    .replace("console.log('E48_DRAIN '+","console.log((leg==='C-before-R'?'E48_DRAIN ':'E48_N_DRAIN ')+")
    .replaceAll("observe('C-before-R', ","extra(")
  assert.equal(drain.split('extra(').length,4)
  text = sub(text,source,drain)
  const initial = "    tick('verified-C')"
  text = sub(text,initial,`    if (switchScene==='warm-research-down') await warmOffline()
    assert.equal(await checkExisting('C'),oldPlan)
    assert.equal(effects(),expectedEffects)
${initial}
    if (!normalOnly) {`)
  const last = '  } finally {\n    if (backendUp && cookie) {'
  text = sub(text,last,'    }\n'+last)
  const lifecycle = "    'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final')"
  return sub(text,lifecycle,`    (normalOnly ? 'N,N-before-C,C,C-final' : 'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final'))`)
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
  if (!returning) {
    // N fallback already carries this exact controller. Only the injected fault differs.
    controller = deploymentClock(prestartDriver(controller),sub)
    controller = sub(controller,'receipt.boot = { maintenance:','receipt.boot = { prestart: true, maintenance:')
  }
  controller = installScenarios(controller,sub,returning)
  for (const [key,text] of [[slots,driver],[compact,scan],[control,controller]]) {
    execFileSync(process.execPath,['--input-type=module','--check'],{input:text})
    updates[key]=Buffer.from(text)
  }
}
