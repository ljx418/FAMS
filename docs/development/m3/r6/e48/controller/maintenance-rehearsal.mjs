import assert from 'node:assert/strict'
import fs from 'node:fs'
import { createHash } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { deflateRawSync } from 'node:zlib'
import { assertRehearsal, prepareImages } from './maintenance-images.mjs'
import { rehearsalAccounting } from './rehearsal-accounting.mjs'
import { beginFieldHandoff, distributedBytes, distributedFixture, rehearsalLaunchMs, backupStartupMs, readbackMs } from './windows.mjs'
import { bootIdentity, lockLifecycle, normalRuntime, normalizeHealth, portRows } from '../scripts/fams-maintenance-lifecycle.mjs'
import { probeGate } from '../scripts/fams-maintenance-gate.mjs'
import { checkClosed, fieldFiles, openAfterReadback, stopForHandoff } from './maintenance-session.mjs'
import { ticks } from './maintenance-start.mjs'
import { dbSnapshot, fileIdentity, verifyGate } from './maintenance-reader.mjs'
import { probe } from './maintenance-probe.mjs'
import { maintenancePlan } from '../release/readback.mjs'
import { ledgerWalk } from './continuation-live.mjs'
import { protectedTables, duplicate, changedPayload } from '/work/tests/evidence.mjs'
import { drain, lost } from '/work/tests/wire.mjs'
import { drain as drainN } from '/work/tests/wire-n.mjs'
// Disposable sealed rehearsal, never an installer. Synthetic fixture data only.

const pin = assertRehearsal()
if (pin.dispatchControl === true) assert.equal(pin.mode,'memory')
const root = '/work/C/app', database = root + '/backend/prisma/dev.db'
const runtime = root + '/.runtime', lease = root + '/.maintenance-lease'
const api = 'http://127.0.0.1:4000', control = 'http://127.0.0.1:4011'
const read = f => fs.readFileSync('/work/' + f)
const json = f => JSON.parse(read(f))
const sha = b => createHash('sha256').update(b).digest('hex')
const hash = o => sha(JSON.stringify(o))
const now = pin.dispatchControl === true ? () => performance.now() :
  () => Number(process.hrtime.bigint() / 1000n) / 1000
let clock
const limit = ms => clock ? clock.remaining(ms) : ms
const boot = bootIdentity(), ledger = read('ledger.json')
const { plan } = maintenancePlan(ledger)
const legacy = json('legacy.json'), strict = json('pins.json')
assert.equal(legacy.tonghuashun.reviewId,'synthetic-conflict-review')
assert.equal(process.env.DATABASE_URL,'file:/work/C/test.db')
assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH,'/work/C/test.db')
for (const suffix of ['-wal','-journal','.writer.lock']) assert(!fs.existsSync('/work/C/test.db'+suffix))
const env = { ...process.env, DATABASE_URL:'file:' + database, FAMS_SQLITE_DATABASE_PATH:database,
  FAMS_CONTROLLER_PORT:'4011', PORT:'4000', FAMS_SQLITE_BACKUP_ENABLED:'true' }
delete env.FAMS_TEST_ISOLATED_DB
const images = await prepareImages()
const meter = pin.temporary ? setInterval(images.capacity,700).unref() : null
const restored=pin.restoreWide===true
const backupDir=root+'/backend/prisma/backups/automatic'
const timedIndexes=pin.wideIndexes==='both'
images.capacity(restored ? 'backup3' : 'seed')
for (const suffix of ['-wal','-journal','-shm','.writer.lock']) assert(!fs.existsSync(database+suffix))
if (!restored) fs.copyFileSync('/work/C/test.db', database, fs.constants.COPYFILE_EXCL)
// Only the newly copied synthetic ledger is writable. A completed fixture
// operation exercises the recovery scans without queuing any business work.
function growFixture(bytes) {
  const db = new DatabaseSync(database)
  try {
    const get = sql => db.prepare(sql).get()
    assert.equal(get("SELECT email FROM User WHERE id='default'")?.email, 'default@example.invalid')
    assert(get("SELECT id FROM DailyReviewRun WHERE id='history-bplus-saved'"))
    assert.equal(get('PRAGMA page_size').page_size, 4096)
    assert.equal(get('PRAGMA auto_vacuum').auto_vacuum, 0)
    assert.equal(get('PRAGMA journal_mode').journal_mode, 'delete')
    const pages = bytes / 4096
    assert.equal(get('PRAGMA max_page_count=' + pages).max_page_count, pages)
    const used = db.prepare('PRAGMA page_count')
    const add = db.prepare(`INSERT INTO OperationTask
      (id,operationId,name,status,outputJson,startedAt,completedAt,createdAt,updatedAt)
      VALUES (?,'e48-size-parent','synthetic','completed',?,1,2,1,2)`)
    // The last row keeps its inline portion; each additional 4 KiB overflow
    // page stores 4092 bytes. The page cap rejects unexpected growth.
    const payload = (id, n) => {
      const length = 1024 + 4092*n
      return JSON.stringify({synthetic:true,padding:sha(id).repeat(Math.ceil(length/64)).slice(0,length)})
    }
    db.exec('BEGIN IMMEDIATE')
    db.exec(`INSERT INTO Operation
      (id,userId,type,status,requestedAt,startedAt,completedAt,createdAt,updatedAt)
      VALUES ('e48-size-parent','default','synthetic','completed',1,1,2,1,2)`)
    let rows = 0
    while (pages - used.get().page_count > 32) {
      if (rows % 128 === 0) images.capacity()
      const id = 'e48-size-' + rows++
      add.run(id,payload(id,2))
    }
    const id = 'e48-size-last'
    add.run(id,payload(id,0))
    assert.equal(get('PRAGMA freelist_count').freelist_count, 0)
    db.prepare('UPDATE OperationTask SET outputJson=? WHERE id=?')
      .run(payload(id,pages - used.get().page_count),id)
    assert.equal(used.get().page_count, pages, 'FIXTURE_SIZE_DRIFT')
    assert.equal(get('PRAGMA freelist_count').freelist_count, 0)
    db.exec('COMMIT')
    return rows+1
  } finally { db.close() }
}
// A restored set must be three complete, previously published SQLite backups
// and one unindexed ledger copied to fresh files. It is never an accounting
// witness: each run still inspects every row and starts the real scheduler.
// The same-volume operator reads all three full files locally on NTFS. The
// isolated verifier chooses no host paths and requires fresh, bound evidence.
async function exchange(file,challenge) {
  assert(!fs.existsSync(file+'.request') && !fs.existsSync(file+'.reply'))
  assert(Buffer.byteLength(JSON.stringify(challenge))<=65536)
  fs.writeFileSync(file+'.partial',JSON.stringify(challenge),{flag:'wx',mode:0o600})
  fs.renameSync(file+'.partial',file+'.request')
  const start=now()
  while (!fs.existsSync(file+'.reply')) {
    assert(now()-start<150000,'ISOLATED_HASH_TIMEOUT')
    await new Promise(resolve=>setTimeout(resolve,150))
  }
  const st=fs.lstatSync(file+'.reply')
  assert(st.isFile() && st.nlink===1 && st.size<=4096 && fs.realpathSync(file+'.reply')===file+'.reply')
  const result=JSON.parse(fs.readFileSync(file+'.reply','utf8'))
  return result
}

let sequence=0
async function readHistory(layout,maskHash) {
  assert(restored && pin.mode==='windows' && pin.temporary && /^[a-f0-9]{64}$/.test(pin.indexNonce))
  assert(++sequence<=32)
  const ledger=fileIdentity(database)
  const challenge={phase:'history',sequence,nonce:pin.indexNonce,boot,pid:process.pid,ticks:ticks(process.pid),
    ledger,bytes:layout.bytes,pages:layout.mask.length,maskHash,mask:deflateRawSync(layout.mask).toString('base64')}
  const result=await exchange(runtime+'/history-'+sequence,challenge)
  assert.equal(result.challenge,hash(challenge))
  assert.equal(fileIdentity(database),ledger)
  return result.lanes
}

async function nativeHashes(phase) {
  assert(restored && pin.mode==='windows' && pin.temporary && /^[a-f0-9]{64}$/.test(pin.indexNonce))
  assert(phase==='seed' || phase==='retire')
  const file=runtime+'/hash-'+phase
  const list=fs.readdirSync(backupDir).sort()
  assert.equal(list.length,6)
  const state=root+'/backend/prisma'
  const keys=list.map(n=>'backups/automatic/'+n)
  if (phase==='seed') keys.push('dev.db')
  const capture=()=>keys.map(name=>{
    const p=state+'/'+name,s=fs.lstatSync(p,{bigint:true})
    assert(s.isFile() && s.nlink===1n && String(s.dev)===pin.state[0] && fs.realpathSync(p)===p)
    return [name,String(s.ino),Number(s.size),String(s.mtimeNs),String(s.ctimeNs)]
  })
  const before=capture()
  const challenge={phase,nonce:pin.indexNonce,boot,pid:process.pid,ticks:ticks(process.pid),members:hash(before)}
  const result=await exchange(file,challenge)
  assert.deepEqual(result.challenge,challenge)
  assert.deepEqual(Object.keys(result.digests).sort(),[...keys].sort())
  assert.deepEqual(fs.readdirSync(backupDir).sort(),list)
  assert.deepEqual(capture(),before)
  for (const name of keys) {
    assert(/^[a-f0-9]{64}$/.test(result.digests[name]))
    if (name.endsWith('.json')) assert.equal(sha(fs.readFileSync(state+'/'+name)),result.digests[name])
  }
  return result.digests
}

async function restoredFixture(digests) {
  assert(pin.mode==='windows' && pin.temporary && timedIndexes)
  assert.equal(images.ledgerBytes,distributedBytes)
  const state=root+'/backend/prisma'
  assert.deepEqual(fs.readdirSync(state).sort(),['backups','dev.db'])
  assert.deepEqual(fs.readdirSync(state+'/backups'),['automatic'])
  const list=fs.readdirSync(backupDir).sort()
  assert.equal(list.length,6)
  const set=[]
  const seen=new Set()
  for(const name of ['dev.db',...list.map(n=>'backups/automatic/'+n)]) {
    const file=state+'/'+name, st=fs.lstatSync(file,{bigint:true})
    assert(st.isFile() && st.nlink===1n && fs.realpathSync(file)===file && String(st.dev)===pin.state[0])
    assert(!seen.has(st.ino))
    seen.add(st.ino)
    if(name.endsWith('.db.manifest.json')) {
      assert(st.size>0n && st.size<=4096n)
      const bytes=fs.readFileSync(file), manifest=JSON.parse(bytes.toString())
      assert.equal(manifest.databasePath,database)
      assert.equal(manifest.backupPath+'.manifest.json',file)
      assert.equal(manifest.method,'sqlite_online_backup_cli')
      set.push({manifest,sha256:sha(bytes)})
    } else assert.equal(Number(st.size),images.ledgerBytes)
  }
  assert.equal(set.length,3)
  assert.equal(digests['dev.db'],distributedFixture.ledger,'RESTORE_LEDGER')
  assert.equal(hash({ledger:digests['dev.db'],backups:set}), '5049c37c77db404e45cbfb9e2076a719616d53fcfc6a72914a4f6dced8b1cebc', 'RESTORE_IDENTITY')
  const db=new DatabaseSync(database,{readOnly:true})
  try {
    assert.equal(db.prepare('PRAGMA main.schema_version').get().schema_version,345)
    assert.equal(db.prepare('PRAGMA main.page_size').get().page_size,4096)
    assert.equal(db.prepare("SELECT email FROM User WHERE id='default'").get()?.email,'default@example.invalid')
    const count=(table,pattern)=>db.prepare('SELECT count(*) AS n FROM '+table+' WHERE id GLOB ?').get(pattern).n
    assert.equal(count('Operation','wide-operation-*'),1536)
    assert.equal(count('Operation','wide-tail'),1)
    assert.equal(count('DailyReviewRun','wide-review-*'),192)
    assert.equal(count('OperationTask','task-wide-operation-*'),1536)
    assert.equal(count('Operation','dist358-op-*'),176)
    assert.equal(count('Operation','dist358-body-*'),37)
    assert.equal(count('Operation','dist358-headroom'),1)
    assert.equal(count('OperationTask','dist358-task-*'),128)
    assert.equal(count('Operation','*'),1761)
    assert.equal(count('DailyReviewRun','*'),201)
    assert.equal(count('OperationTask','*'),1664)
  } finally {db.close()}
  return set.map(item=>item.manifest)
}

fs.mkdirSync(runtime,{mode:0o700})
const original=restored ? await nativeHashes('seed') : null
const published=restored ? await restoredFixture(original) : null
const seedBytes=fs.statSync('/work/C/test.db').size
let addedRows = 0
let fixture = { kind:'seed' }
if (restored) {
  addedRows=distributedFixture.tasks
  fixture=distributedFixture
} else if (pin.wideIndexes !== undefined) {
  const { growWideFixture, operationIndex, reviewIndex } = await import('./wide-fixture.mjs')
  assert(['none','operation','both'].includes(pin.wideIndexes), 'FIXTURE_INDEX_SCOPE')
  const indexes = { none:[], operation:[operationIndex], both:[operationIndex,reviewIndex] }[pin.wideIndexes]
  const db = new DatabaseSync(database)
  try {
    const rows = growWideFixture(db, images.ledgerBytes, () => images.capacity(), timedIndexes ? [] : indexes)
    addedRows = rows.tasks
    fixture = { kind:'wide-4k', indexes:pin.wideIndexes, ...rows }
  } finally { db.close() }
} else if (images.ledgerBytes !== seedBytes) {
  assert(images.ledgerBytes <= 4774 * 1024**2, 'FIELD_FIXTURE_REQUIRED')
  addedRows = growFixture(images.ledgerBytes)
  fixture = { kind:'task-stress', tasks:addedRows }
}
const { runVerifiedSqliteBackup } = await import('/work/C/backend/dist/services/runtime/sqliteBackupService.js')
const backups=[]
const ledgerBytes=fs.statSync(database).size
assert.equal(ledgerBytes,images.ledgerBytes,'FIXTURE_SIZE_DRIFT')
async function checkBackups(digests) {
  assert.equal(Boolean(digests),restored)
  const names=[], seen=new Set()
  for(const item of backups) {
    const file=item.backupPath
    assert(file.startsWith(backupDir+'/') && fs.realpathSync(file)===file)
    assert.deepEqual(JSON.parse(fs.readFileSync(file+'.manifest.json')),item)
    names.push(file,file+'.manifest.json')
    const stat=fs.lstatSync(file,{bigint:true})
    assert(stat.isFile() && stat.nlink===1n && stat.dev===fs.statSync(database,{bigint:true}).dev)
    assert(!seen.has(stat.ino))
    seen.add(stat.ino)
    assert.equal(Number(stat.size),item.backupSizeBytes)
    if (digests) {
      assert.equal(digests['backups/automatic/'+file.slice(backupDir.length+1)],item.sha256)
    } else {
      const digest=createHash('sha256')
      for await(const chunk of fs.createReadStream(file,{highWaterMark:1024*1024})) digest.update(chunk)
      assert.equal(digest.digest('hex'),item.sha256)
    }
  }
  assert.deepEqual(fs.readdirSync(backupDir).map(f=>backupDir+'/'+f).sort(),names.sort())
}
// Three actual published backup/manifest pairs, not three references to one file.
for(let i=0;i<3;i++) {
  let item
  if (restored) item=published[i]
  else {
    images.capacity('backup'+(i+1))
    const result=await runVerifiedSqliteBackup({databasePath:database,backupDir,reason:'r6-isolated'})
    assert.deepEqual(result.removed,[])
    item=result.manifest
  }
  assert.equal(item.sourceSizeBytes,ledgerBytes)
  assert.equal(item.backupSizeBytes,ledgerBytes,'BACKUP_ALLOCATION_DRIFT')
  assert(fs.statSync(item.backupPath+'.manifest.json').size<=4096,'MANIFEST_ALLOCATION_DRIFT')
  assert.equal(item.integrityCheck,'ok')
  assert.equal(item.foreignKeyViolationCount,0)
  if(i) assert(item.createdAt>backups.at(-1).createdAt)
  backups.push(item)
}
await checkBackups(original)
images.capacity('launch')
const manifest=backups.at(-1)
const identity = () => {
  const f = fs.lstatSync(database,{bigint:true})
  assert(f.isFile() && f.nlink===1n)
  return hash([String(f.dev),String(f.ino),String(f.birthtimeNs)])
}
const syntheticLedger = identity()
for (const dir of [root+'/logs',lease]) fs.mkdirSync(dir,{mode:0o700})
const life = normalRuntime(root,{env,lease,admissionDatabase:database})
const lock = lockLifecycle(runtime)
const owner = JSON.stringify({ schemaVersion:'fams.readback-custody.v1',pid:process.pid,
  startTicks:ticks(process.pid), ...boot,root,mode:'archive',
  authorizedPins:hash({alipay:legacy.alipay,tonghuashun:legacy.tonghuashun}) })
fs.writeFileSync(lease+'/owner.json',owner,{flag:'wx',mode:0o600})
function fence() {
  images.capacity()
  lock.verify()
  life.checkBoot()
  assert.equal(identity(),syntheticLedger)
  assert.equal(fs.readFileSync(lease+'/owner.json','utf8'),owner)
  assert.equal(life.block(),'maintenance_lease_present_or_pending_recovery')
  verifyGate(runtime+'/fams-launcher.lock')
  return true
}
function vacant() {
  fence()
  for(const port of [3000,4000]) assert.equal(portRows(port).length,0)
  assert(!fs.existsSync(database+'.writer.lock'))
  const gate=probeGate(database)
  assert(gate.known && !gate.busy)
  return true
}
function owned(ready) {
  fence()
  assert.deepEqual(life.observe('backend'),ready)
  const w=JSON.parse(fs.readFileSync(database+'.writer.lock'))
  assert.equal(w.pid,ready.info.pid)
  assert.equal(w.databasePath,database)
  verifyGate(root+'/backend/prisma/.fams-writer-admission.gate',w.pid)
}
const launch = side => life.launch(side,{fence,timeout:limit(20000),checkWindow:()=>limit(1)})
const controller = await launch('controller')
async function controllerHeld() {
  fence()
  assert.deepEqual(await life.controller(),controller)
}
function input(role,web) {
  const loaded={bootId:boot.bootId,web:{pid:web.info.pid,startTicks:web.info.startTime},
    slot:plan.slots[role].hash,ledger:plan.contract.rows.sha256,backend:plan[role].digest}
  return {role,mode:'archive',ledger,loaded,pins:{...legacy,backend:loaded.backend}}
}
const options = (role,web,digest,expectedWatermark) => ({
  root,env,lease,fence,input:input(role,web),database,digest,expectedWatermark,backup:manifest,timeout:rehearsalLaunchMs,clock,
})
async function open(role,web,digest,watermark) {
  const settings=options(role,web,digest,watermark)
  const events=[]
  const begin=now()
  const {receipt,normal,ready,timing}=await openAfterReadback({...settings,effect:row=>events.push(Object.keys(row)[0])})
  const openMs=now()-begin
  owned(ready)
  assert(Number.isSafeInteger(normal.backupPolls) && normal.backupPolls >= 0)
  assert.deepEqual(events,['readback','spawnPid','handoff'])
  assert.equal(normal.verdict,receipt.verdict)
  let extra
  if(role==='C') {
    const loaded={...settings.input.loaded,api:{pid:ready.info.pid,startTicks:ready.info.startTime}}
    extra=await probe({...settings.input,loaded,pins:strict,mode:'strict'})
    assert.equal(extra.verdict,'STRICT_HISTORY')
    owned(ready)
  }
  await controllerHeld()
  console.log('ready',role,receipt.verdict,normal.verdict,extra?.verdict)
  return {role,ready,web,receipt,normal,extra,openMs,timing}
}

// This is the ordinary start of the synthetic source system, before t0.
// There is no maintenance receipt here. Every post-stop opening, including
// a no-write return to N, still goes through openAfterReadback.
async function startUnindexedN(web) {
  assert(!clock && fixture.kind==='wide-4k' && fixture.indexes==='both')
  assert(!fs.existsSync(database+'.writer.lock') && portRows(4000).length===0)
  const expectation = await life.bindDatabase()
  assert.equal(expectation.database,database)
  life.verifyNormalStartup(expectation)
  const start=now()
  const remaining = (since,limit) => {
    const ms=Math.floor(limit-(now()-since))
    assert(ms>0,'SOURCE_TIMEOUT')
    return ms
  }
  const ready=await life.launch('backend',{expectation,timeout:rehearsalLaunchMs,
    fence,checkWindow:()=>remaining(start,rehearsalLaunchMs)})
  const listening=now()
  assert(listening-start<=rehearsalLaunchMs)
  const q=input('N',web)
  q.loaded.api={pid:ready.info.pid,startTicks:ready.info.startTime}
  let pending,scheduled
  const normal=await probe(q,undefined,{
    guard:()=>owned(ready),backup:manifest,timeout:remaining(listening,readbackMs),
    initializing() {
      remaining(listening,readbackMs)
      pending=now()
      return remaining(listening,backupStartupMs)
    },
    resumeReadback() {
      remaining(listening,backupStartupMs)
      return remaining(listening+(scheduled-pending),readbackMs)
    },
    quiet(body) {
      const status=normalizeHealth(body,database)
      assert(!status.busy && !status.missingBackup)
      assert.equal(body.runtimeHealth.recoveryReadiness.backupPath,manifest.backupPath)
      scheduled??=now()
    },
  })
  owned(ready)
  assert(Number.isSafeInteger(normal.backupPolls) && normal.backupPolls>=0 && normal.service==='normal' && normal.verdict==='RETAINED_VIEWS_READ_ONLY')
  const end=now(), initializingMs=normal.backupPolls ? scheduled-pending : 0
  assert(scheduled>listening && scheduled-listening<=backupStartupMs)
  assert(initializingMs>=990*normal.backupPolls && end-listening-initializingMs<=readbackMs)
  await controllerHeld()
  return {role:'N',web,ready,normal,openMs:end-start,timing:{sourceOnly:true,
    launchMs:listening-start,schedulerMs:scheduled-listening,historyMs:end-scheduled,initializingMs}}
}

async function stop(side,expected) {
  const budget={startedAt:Date.now(),timeoutMs:limit(20000)}, recordsBefore=life.records(side)
  try {
    await life.stop(side,expected,fence,budget.timeoutMs)
    return {side,pid:expected.info.pid,mode:'first-attempt'}
  } catch(error) {
    if(error.code!=='SERVICE_STOP_PENDING') throw error
    const {processIdentity,groupMembers}=await import('../scripts/fams-maintenance-safety.mjs')
    const {createStopConfirmation,confirmPendingStop}=await import('/work/tests/stopConfirmation.mjs')
    const probe=createStopConfirmation({portRows,processIdentity,groupMembers,
      records:life.records,observe:life.observe,fence,boot:()=>life.boot})
    const result=await confirmPendingStop({error,side,port:{backend:4000,frontend:3000,controller:4011}[side],
      expected,recordsBefore,budget,probe})
    assert(result.confirmed)
    return result
  }
}

async function finish(live) {
  await stop('backend',live.ready)
  await stop('frontend',live.web)
  vacant()
  const last=await stop('controller',controller)
  assert.equal(portRows(4011).length,0)
  vacant()
  fs.unlinkSync(lease+'/owner.json')
  fs.rmdirSync(lease)
  lock.release()
  return last
}

const notes = []
function record(label, fields) {
  notes.push({at:now(),label,...fields})
  console.log('step',label,Math.ceil(notes.at(-1).at-notes[0].at))
}
async function rejectConcurrent() {
  const headers={origin:'http://localhost:3000',connection:'close'}
  const get=await fetch(control+'/session',{headers,redirect:'error',signal:AbortSignal.timeout(3000)})
  assert.equal(get.status,200)
  assert.equal((await get.json()).status,'issued')
  const cookie=get.headers.get('set-cookie').split(';')[0]
  const requestId='closed-window-'+notes.length
  const refused=await fetch(control+'/commands',{method:'POST',redirect:'error',signal:AbortSignal.timeout(4000),
    headers:{...headers,cookie,'content-type':'application/json'},
    body:JSON.stringify({requestId,action:'restart',target:'backend'})})
  const row=await refused.json()
  assert.equal(refused.status,409)
  assert.equal(row.requestId,requestId)
  assert.equal(row.status,'busy')
  assert(['lifecycle_busy','writer_admission_busy'].includes(row.error))
  record('concurrent-refused',{code:row.error})
  await controllerHeld()
}
async function http(base,method,path,body) {
  assert.equal(base,api)
  assert(['GET','POST'].includes(method) && path.startsWith('/api/v1/'))
  if(method==='POST') assert(['/api/v1/trade-ledger/reconciliations','/api/v1/daily-reviews/run'].includes(path))
  const res=await fetch(api+path,{method,redirect:'error',signal:AbortSignal.timeout(15000),
    headers:{connection:'close',...(body?{'content-type':'application/json'}:{})},body:body?JSON.stringify(body):undefined})
  const json=await res.json()
  return {status:res.status,json,code:json.code??json.error?.code}
}
const {read:accounting, adjacent, effects:checkEffects, summary:accounted}=rehearsalAccounting(database,addedRows,fixture.kind==='wide-4k',
  restored ? readHistory : undefined)
async function unchanged(before,role) {
  const after=await accounting()
  assert.deepEqual(Object.keys(after.tables),Object.keys(before.tables))
  for (const key of Object.keys(after.tables)) assert.equal(after.tables[key],before.tables[key],'TABLE_DRIFT:'+key)
  if(role!=='N') assert.equal(after.updated,before.updated,'PROFILE_DRIFT:'+role)
  return after
}
function writer(ready) {
  fence()
  verifyGate(root+'/backend/prisma/.fams-writer-admission.gate',ready.info.pid)
  const file=database+'.writer.lock'
  const info=fs.lstatSync(file,{bigint:true})
  const w=JSON.parse(fs.readFileSync(file))
  assert(info.isFile() && info.nlink===1n && w.nonce && w.pid===ready.info.pid && w.databasePath===database)
  return {pid:w.pid,inode:String(info.ino),nonce:w.nonce}
}
async function readVersion(live,expected) {
  const {role,ready,web}=live
  const q=input(role,web)
  q.loaded.api={pid:ready.info.pid,startTicks:ready.info.startTime}
  const db=new DatabaseSync(database,{readOnly:true})
  const version=()=>db.prepare('PRAGMA data_version').get().data_version
  const start=Date.now()
  try {
    // The incoming comparison and the probe baseline use the same full
    // snapshot. Reject a competing commit during either table walk.
    const v=version()
    const stamp=expected ? await unchanged(expected,role) : await accounting()
    const before=commits()
    assert.equal(version(),v,'COMMIT_DURING_BASELINE')
    const h=await probe(q)
    const delta=version()-v
    const after=await unchanged(stamp,role)
    // Keep the same SQLite observer through readiness. A commit while the
    // controller is being checked invalidates the next starting point.
    if(expected) {
      assert(ready.info.pid!==live.receipt.pid)
      owned(ready)
      await controllerHeld()
    }
    const writes=commits()-before
    assert.equal(version()-v,delta,'COMMIT_DURING_READBACK')
    assert.equal(writes,role==='N'?2:0,'HEALTH_COMMITS:'+role+':'+writes)
    if(role!=='N') assert.equal(delta,0)
    else assert(after.updated>stamp.updated && after.updated>=start && after.updated<=Date.now())
    record('ordinary-read',{role,delta,writes,profile:after.updated!==stamp.updated,verdict:h.verdict})
    return {initial:stamp,after}
  } finally {db.close()}
}
async function installIndexes() {
  assert.equal(identity(),syntheticLedger)
  const inspect = (expected) => {
    const db=new DatabaseSync(database,{readOnly:true})
    try {
      const rows=db.prepare('SELECT type,name,tbl_name,rootpage,sql FROM main.sqlite_schema ORDER BY type,name').all()
      const stamp={hash:hash(rows),version:db.prepare('PRAGMA main.schema_version').get().schema_version}
      assert.equal(db.prepare('PRAGMA main.page_size').get().page_size,4096)
      const observed=rows.filter(r=>['Operation_updatedAt_idx','DailyReviewRun_updatedAt_idx'].includes(r.name))
      assert.deepEqual(observed.map(r=>r.sql).sort(),expected)
      return stamp
    } finally {db.close()}
  }
  const { changeWideIndexes, operationIndex, reviewIndex }=await import('./wide-fixture.mjs')
  const start=now(), before=inspect([])
  const free=probeGate(database)
  assert(free.known && !free.busy)
  const guard=()=>{
    fence()
    assert.equal(portRows(4000).length,0)
    assert.equal(identity(),syntheticLedger)
    assert(!fs.existsSync(database+'.writer.lock'))
    images.capacity()
    assert(now()-start<120000,'INDEX_INSTALL_TIMEOUT')
  }
  guard()
  let receipt
  if (pin.mode==='memory') {
    const db=new DatabaseSync(database,{timeout:0})
    try {
      receipt=changeWideIndexes(db,'create',before.version,guard)
      const checking=now()
      const integrity=db.prepare('PRAGMA integrity_check').all()
      assert.deepEqual(integrity.map(r=>r.integrity_check),['ok'])
      assert.equal(db.prepare('PRAGMA foreign_key_check').all().length,0)
      Object.assign(receipt,{integrity:'ok',foreignKeyViolationCount:0,integrityMs:now()-checking})
    } finally {db.close()}
  } else {
    // The isolated host operator owns a fixed, synthetic NTFS file. Never
    // supply a database path or executable through the rendezvous.
    assert(pin.mode==='windows' && pin.temporary && /^[a-f0-9]{64}$/.test(pin.indexNonce))
    const request=runtime+'/index-request.json', reply=runtime+'/index-receipt.json'
    assert(!fs.existsSync(reply) && !fs.existsSync(request))
    const challenge={nonce:pin.indexNonce,boot,ledger:syntheticLedger,before,backups:backups.map(m=>m.sha256)}
    fs.writeFileSync(request+'.partial',JSON.stringify(challenge),{flag:'wx',mode:0o600})
    fs.renameSync(request+'.partial',request)
    while (!fs.existsSync(reply)) {
      guard()
      await new Promise(resolve=>setTimeout(resolve,100))
    }
    const info=fs.lstatSync(reply)
    assert(info.isFile() && info.nlink===1 && info.size<=4096 && fs.realpathSync(reply)===reply)
    const result=JSON.parse(fs.readFileSync(reply,'utf8'))
    assert.deepEqual(result.challenge,challenge)
    receipt=result.receipt
  }
  guard()
  const gate=probeGate(database)
  assert(gate.known && !gate.busy)
  assert.equal(receipt.action,'create')
  assert.deepEqual(receipt.before,before)
  assert.deepEqual(receipt.after,inspect([operationIndex,reviewIndex].sort()))
  assert.equal(receipt.after.version,before.version+2)
  assert.equal(receipt.integrity,'ok')
  assert.equal(receipt.foreignKeyViolationCount,0)
  await controllerHeld()
  return {...receipt,ms:now()-start}
}

async function release(live,traffic,begin,dispatch) {
  const {ready,role,web}=live
  owned(ready)
  await controllerHeld()
  const stable=await accounting()
  let response,stopped,called=false
  const close=async()=>{
    assert(!called)
    called=true
    if (dispatch) {
      clock=await stopForHandoff(dispatch)
      begin(clock.t0)
      stopped={side:'backend',pid:ready.info.pid,mode:'reviewed-control'}
    } else {
      begin(now())
      stopped=await stop('backend',ready)
    }
  }
  if(traffic) {
    const exercise=role==='N'?drainN:drain
    await exercise({port:4000,ownership:()=>writer(ready),stop:close,log:row=>{
      if (!row.phase) response=row
      if(row.phase==='pre-cutover-refused') record('wrong-account',row)
    }},{base:api},{id:'history-bplus-saved',key:role==='N'?'pre-cutover':'before-rollback'})
    assert(response.pendingBytes>0 && response.drainedBytes>6291456 && response.denied===403)
  } else await close()
  assert(stopped)
  const drainedAt=now()
  assert.equal(portRows(4000).length,0)
  assert(!fs.existsSync(database+'.writer.lock'))
  const g=probeGate(database)
  assert(g.known && !g.busy)
  const releasedAt=now()
  const indexBuild=timedIndexes && role==='N' ? await installIndexes() : undefined
  const digest=dbSnapshot(database)
  const beginReads=now()
  const first=checkClosed(options(role,web,digest))
  if (clock) {
    assert.throws(()=>checkClosed(options(role,web,digest)),/FIELD_IN_PROGRESS/)
    assert.throws(()=>clock.recover({outcome:'no-write',externalEffects:0,proof:digest}),/FIELD_IN_PROGRESS/)
  }
  const closed=await first
  const firstDone=now()
  // RAM dispatch controls only: these refusals never enter a launcher.
  const receiving=role==='N'?'C':'R'
  if (clock) {
    await assert.rejects(openAfterReadback(options(receiving,web,digest,closed.watermark)),/FIELD_DRAIN_PAIR/)
    assert.throws(()=>checkClosed(options(role,web,digest,hash('wrong'))),/FIELD_DRAIN_DRIFT/)
    assert.throws(()=>checkClosed(options(role,web,hash('wrong'),closed.watermark)),/FIELD_DRAIN_DRIFT/)
  }
  const second=await checkClosed(options(role,web,digest,closed.watermark))
  const closedPairMs=now()-beginReads
  const readsMs=[firstDone-beginReads,closedPairMs-(firstDone-beginReads)]
  assert.notEqual(closed.pid,second.pid)
  if (clock) {
    assert.throws(()=>checkClosed(options(role,web,digest)),/FIELD_DRAIN_SOURCE/)
    await assert.rejects(openAfterReadback(options(receiving,web,digest,hash('wrong'))),/FIELD_DRAIN_PAIR/)
    await assert.rejects(openAfterReadback(options(receiving,web,hash('wrong'),closed.watermark)),/FIELD_DRAIN_PAIR/)
  }
  assert.deepEqual(await unchanged(stable,role),stable)
  const stoppedWeb=await stop('frontend',web)
  await controllerHeld()
  vacant()
  assert.equal(dbSnapshot(database),digest)
  const handoffAt=now()
  record('drain',{role,stopped,stoppedWeb,response,closed,second,digest})
  return {drainedAt,releasedAt,handoffAt,digest,indexBuild,watermark:closed.watermark,closedPairMs,readsMs}
}

function commits() {
  const header=Buffer.alloc(100)
  const file=fs.openSync(database,fs.constants.O_RDONLY|fs.constants.O_NOFOLLOW)
  try {assert.equal(fs.readSync(file,header,0,100,0),100)} finally {fs.closeSync(file)}
  assert.equal(header.toString('ascii',0,15),'SQLite format 3')
  assert.equal(header.readUInt16BE(18),0x0101)
  return header.readUInt32BE(24)
}

async function warm(live,accepted) {
  const before=adjacent(accepted)
  const cache=[]
  for(const channel of ['alipay','tonghuashun']) {
    let previous=0
    for(let i=0;i<2;i++) {
      const res=await fetch(api+'/health/capabilities/'+channel,{redirect:'error',signal:AbortSignal.timeout(4500),
        headers:{connection:'close'}})
      assert.equal(res.status,200)
      const row=await res.json()
      assert(row.technicalOnly && row.history.ready && row.account.ready && row.write.ready)
      assert.equal(row.channel,channel)
      assert.equal(row.research.ready,false)
      assert.deepEqual(row.research.blockers,['research:UNAVAILABLE'])
      assert.equal(row.research.lastSuccessAt,null)
      assert(Number.isSafeInteger(row.checkedAt) && row.checkedAt>previous)
      if(i) assert(row.basicCacheHit)
      previous=row.checkedAt
      cache.push([channel,row.basicCacheHit,previous])
    }
  }
  owned(live.ready)
  await unchanged(before,'C')
  record('warm',{cache})
}

const effects=phase=>checkEffects(phase,protectedTables)
const walk=ledgerWalk(database,api,http,effects)
async function continued(live,row,accepted) {
  const calls=[]
  const endpoint={base:api,effects,tree:live.role==='C'?'C':'N',api:async(path,status=200,body)=>{
    if(body) {
      assert.equal(path,'/api/v1/daily-reviews/run')
      assert.equal(body.idempotencyKey,row.key)
    }
    const res=await http(api,body?'POST':'GET',path,body)
    assert.equal(res.status,status)
    calls.push([path,status])
    return res.json
  }}
  const pre=accepted
  await duplicate(endpoint,row)
  const mismatch=await changedPayload(endpoint,row)
  assert.deepEqual(mismatch,{tree:endpoint.tree,status:409,code:'CONFLICT',reused:false,blocked:true})
  assert.deepEqual(calls,[['/api/v1/daily-reviews/'+row.id+'?userId=default',200],['/api/v1/daily-reviews/run',200]])
  assert.deepEqual(await unchanged(pre,live.role),pre)
  record('same-key',{role:live.role,id:hash(row),calls:hash(calls),mismatch})
}
async function committed(live,accepted) {
  assert.equal(live.role,'C')
  const before=accepted
  await walk.first()
  const after=await accounting()
  const changed=Object.keys(after.tables).filter(t=>after.tables[t]!==before.tables[t])
  assert.deepEqual(changed,['TradeIngestionBatch','TradeIngestionRow','TradeReconciliationRun'])
  owned(live.ready)
  const row=await lost(4000)
  assert(row.id && row.operationId && row.key==='round-no-ack')
  const current=await accounting({append:row})
  record('unread-commit',{id:hash(row),before:hash(before),after:hash(current),
    changed:Object.keys(current.tables).filter(t=>current.tables[t]!==after.tables[t])})
  assert.deepEqual(Object.keys(current.tables).filter(t=>current.tables[t]!==after.tables[t]),
    ['Advice','AdviceInputSnapshot','Alert','DailyReviewRun','Operation'])
  return {row,current}
}

async function noWrite(web,h) {
  const file=root+'/logs/fams-backend.log',save=file+'.held'
  assert(!fs.existsSync(save) && fs.lstatSync(file).isFile())
  const previous=sha(fs.readFileSync(file))
  const effects=[]
  fs.renameSync(file,save)
  fs.mkdirSync(file,{mode:0o700})
  const pre=await accounting()
  const begin=now()
  let candidateClosedMs
  try {
    await assert.rejects(openAfterReadback({...options('C',web,h.digest,h.watermark),
      effect:row=>{
        if(row.readback) candidateClosedMs=now()-begin
        effects.push(row)
      }}),{code:'EISDIR',syscall:'open',path:file})
    assert.deepEqual(effects,[
      {readback:'LEGACY_CHANNEL_CONFLICT_READ_ONLY',role:'C',watermark:h.watermark},
      {preStart:{stage:'pre-spawn-log-open',code:'EISDIR'}},
    ])
    assert.deepEqual(await accounting(),pre)
    assert.equal(dbSnapshot(database),h.digest)
    assert.equal(portRows(4000).length,0)
    assert(!fs.existsSync(database+'.writer.lock'))
    assert.equal(life.observe('backend'),null)
    record('no-spawn',{failure:'EISDIR',effects,snapshot:h.digest})
    return candidateClosedMs
  } finally {
    fence()
    assert.equal(sha(fs.readFileSync(save)),previous)
    fs.rmdirSync(file)
    fs.renameSync(save,file)
  }
}

const scene=pin.scene
const backN=['calibration-n','startup-failure'].includes(scene)
const backR=['calibration-r','committed-lost-ack','interrupted-revert'].includes(scene)
assert(backN || backR || ['idle','inflight','warm-research-down'].includes(scene))

async function switchStopped(role,h,interrupt=false) {
  limit(1)
  assert.equal(dbSnapshot(database),h.digest)
  const leg=await images.switchTo(role,vacant,interrupt)
  if(interrupt) {
    assert(leg.operations > 1)
    assert.equal(leg.resumedAt, Math.floor(leg.operations / 2))
  }
  assert.equal(dbSnapshot(database),h.digest)
  record('switched',leg)
}
async function accept(live,stamp) {
  const {initial,after:result}=await readVersion(live,stamp)
  record('both-ready',{role:live.role,initial:hash(initial),after:hash(result),pid:live.ready.info.pid,
    web:live.web.info.pid,receipt:live.receipt,normal:live.normal,extra:live.extra,timing:live.timing})
  return result
}
const times={decisionAt:null}
if (pin.dispatchControl === true && scene === 'idle') {
  // Exhaust the window exactly when readiness completes. Cleanup still needs
  // custody, but neither PID member may be published after the cutoff.
  const saved=life.records('frontend'), effects=[]
  let late=false
  await assert.rejects(life.launch('frontend',{
    fence,timeout:20000,effect:value=>effects.push(value),
    checkReady:async ready=>{await life.checkReady('frontend',ready);late=true},
    checkWindow:()=>assert(!late,'CONTROL_LATE_READY'),
  }), /CONTROL_LATE_READY/)
  assert.equal(effects.at(-1).cleanup,'stopped')
  assert(!effects.some(e=>e.handoff))
  assert.deepEqual(life.records('frontend'),saved)
  assert.equal(portRows(3000).length,0)
}
const sourceWeb=await launch('frontend')
const n=timedIndexes ? await startUnindexedN(sourceWeb) : await open('N',sourceWeb,dbSnapshot(database))
await rejectConcurrent()
// A missing field review must not enter even the lifecycle's stopping state.
// This rehearsal then follows its synthetic path, never a deployment permit.
const prior=life.records('backend')
assert.throws(()=>beginFieldHandoff({},fence,()=>stop('backend',n.ready)),/FIELD_RAW_INPUT/)
assert.deepEqual(life.records('backend'),prior)
owned(n.ready)
await controllerHeld()
const {after:baseline}=await readVersion(n)
// The initial N opening precedes t0. It is not the timed no-write recovery.
record('rejected-before-stop',{pid:n.ready.info.pid,reason:'FIELD_RAW_INPUT',
  preparation:{role:n.role,openMs:n.openMs,timing:n.timing,backupPolls:n.normal.backupPolls}})
// A separate RAM-only contract test supplies numerical vectors, not field
// receipts. Its output deliberately cannot be read by the HANDOVER collector.
let dispatch
if (pin.dispatchControl === true) {
  if (scene === 'idle') {
    // Induce a last-moment refusal, after the record and before TERM.
    await assert.rejects(life.stopReviewed(n.ready,fence,()=>{
      if (life.records('backend').stopping) throw Error('CONTROL_LATE_DRIFT')
      return 20000
    }), error=>error.message==='CONTROL_LATE_DRIFT' && error.signalStarted===false)
    assert.deepEqual(life.records('backend'),prior)
    owned(n.ready)
  }
  const { review, sealed, binding }=json('tests/dispatch.json')
  const files=fieldFiles({database,backupDir}).files
  const journal='/work/dispatch-journal'
  fs.mkdirSync(journal,{mode:0o700})
  const approved={binding,sealed,files,owner:fileIdentity(lease+'/owner.json'),journal}
  dispatch={review,approved,lease,database,backupDir,runtime:life,expected:n.ready,fence,
    liveBinding:()=>{
      assert.deepEqual(life.observe('backend',{ignoreStopping:true}),n.ready)
      verifyGate(root+'/backend/prisma/.fams-writer-admission.gate',n.ready.info.pid)
      return binding
    }}
  for(const drift of [{files:hash('other')},{sealed:hash('other')},{owner:'old'}]) {
    assert.throws(()=>stopForHandoff({...dispatch,approved:{...approved,...drift}}),/FIELD_/)
    assert.deepEqual(life.records('backend'),prior)
    owned(n.ready)
  }
}
const first=await release(n,scene==='inflight',start=>{times.t0=start},dispatch)
if(dispatch) assert.throws(()=>stopForHandoff(dispatch),/FIELD_ALREADY_DISPATCHED/)
const workload={mode:pin.mode,fixture,seedBytes,addedRows,ledgerBytes,backupCount:backups.length,
  backupBytes:backups.reduce((sum,b)=>sum+b.backupSizeBytes,0),closedPairMs:first.closedPairMs,
  ...(first.indexBuild ? {indexBuild:first.indexBuild} : {}), readsMs:first.readsMs}
for(const key of ['drainedAt','releasedAt','handoffAt']) times[key]=first[key]
await rejectConcurrent()
await switchStopped('C',first)
const web=await launch('frontend')
let last,post,continuedOnce=false
if(backN) {
  workload.candidateClosedMs=await noWrite(web,first)
  times.decisionAt=clock?.recover({outcome:'no-write',externalEffects:0,
    proof:hash([first.digest,workload.candidateClosedMs])}).decisionAt ?? now()
  await stop('frontend',web)
  await switchStopped('N',first)
  last=await open('N',await launch('frontend'),first.digest,first.watermark)
  await accept(last,baseline)
} else {
  last=await open('C',web,first.digest,first.watermark)
  const accepted=await accept(last,baseline)
  if(scene==='warm-research-down') await warm(last,accepted)
  if(backR) {
    post=await committed(last,accepted)
    times.decisionAt=clock?.recover({outcome:'committed',externalEffects:0,proof:hash(post)}).decisionAt ?? now()
    workload.candidateOpenMs=last.openMs
    workload.candidateTiming=last.timing
    const back=await release(last,true,()=>record('return',{}))
    workload.returnPairMs=back.closedPairMs
    workload.returnReadsMs=back.readsMs
    await switchStopped('R',back,scene==='interrupted-revert')
    last=await open('R',await launch('frontend'),back.digest,back.watermark)
    const returned=await accept(last,post.current)
    await continued(last,post.row,returned)
    await walk.rollback()
    assert(!process.exitCode)
    continuedOnce=true
  }
}
times.positionReadyAt=times.volatilityReadyAt=now()
await controllerHeld()
owned(last.ready)
assert.equal(identity(),syntheticLedger)
times.verifiedAt=now()
workload.openMs=last.openMs
workload.timing=last.timing
workload.backupScheduled=Number.isSafeInteger(last.normal.backupPolls)
const recovered=last.role
const recoveryLedger=identity()
clock?.finish(recovered)
clock=undefined
times.t1=now()
console.log('window',scene,recovered,Math.ceil(times.t1-times.t0))
if(backR) {
  // Prove return-to-C continuity separately, outside the time-to-restored-R.
  const verified=await accounting()
  const forward=await release(last,false,()=>record('forward',{}))
  await switchStopped('C',forward)
  last=await open('C',await launch('frontend'),forward.digest,forward.watermark)
  const forwardReady=await accept(last,verified)
  await continued(last,post.row,forwardReady)
  await walk.forward()
  assert(!process.exitCode)
}
const done=await finish(last)
// Six ledger checks plus two pairs of duplicate/conflict requests on R and C.
assert.equal(accounted().shared,backR?10:scene==='warm-research-down'?1:0)
if (addedRows) {
  await accounting({full:true})
  const totals=accounted()
  assert(totals.full===2 && totals.verified>totals.full)
  if(fixture.kind==='wide-4k') {
    assert.equal(totals.historyReads,totals.verified)
    assert(totals.historyBytes>0)
  }
  console.log('TASK_VERIFY',JSON.stringify(totals))
}
images.capacity('retirement')
assert.equal(await images.inspect(),images.pins.at(-1).after)
assert.equal(identity(),syntheticLedger)
await checkBackups(restored ? await nativeHashes('retire') : null)
const result={scene,mode:pin.mode,syntheticLedger,recoveryLedger,times,recovered,continuedOnce,workload,
  slots:images.pins,controller:controller.info.pid,backup:manifest.sha256,done,notes}
assert.equal(notes.filter(n=>n.label==='concurrent-refused').length,2)
clearInterval(meter)
console.log(dispatch ? 'DISPATCH_CONTROL' : 'HANDOVER',JSON.stringify(result))
