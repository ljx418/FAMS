import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { fieldFiles, stopForHandoff, checkClosed, closedTimeout, openAfterReadback } from './maintenance-session.mjs'
import { fileIdentity, watermarks } from './maintenance-reader.mjs'
import { backupReady, probeFiles } from './maintenance-probe.mjs'
import { abortWindow, beginFieldHandoff, checkOpening, distributedBytes, distributedFixture,
  evaluate, evaluateField, evaluateProgress, sequence } from './windows.mjs'

import { h, binding, sample, series, target, measured } from './window-controls.mjs'

test('operator probes use one active index and both page chunks per sealed role', () => {
  const item = name => ({ bytes:1234, sha256:h(name) })
  const page = { path:'frontend/dist/index.html', N:item('old'), C:item('new'), R:item('old') }
  const chunk = (name, suffix) => {
    const path = 'frontend/dist/assets/' + name + '-' + suffix + '.js'
    const old = suffix === '-XKmppcv' ? item(path) : null
    return { path, N:old, R:old, C:old ? null : item(path) }
  }
  const names = ['index','DailyReviews','SbAccountWorkspace']
  const rows = [page, ...names.flatMap(name => [chunk(name, '-XKmppcv'), chunk(name, 'current_')])]
  for (const role of ['N','R','C']) {
    const files = probeFiles(rows, role)
    const suffix = role === 'C' ? 'current_' : '-XKmppcv'
    assert.deepEqual(files.map(f => f.path), ['/', ...names.map(name => '/assets/' + name + '-' + suffix + '.js')])
    assert.deepEqual(files.map(f => f.sha256), rows.filter(row => row[role]).map(row => row[role].sha256))
  }
  assert.throws(() => probeFiles(rows,'other'), /WEB_ROLE/)
  for (const invalid of [rows.slice(1), rows.slice(0,-1), [...rows, chunk('index','other')],
    [...rows.slice(0,-1), { ...rows.at(-1), C:{ bytes:0, sha256:h('bad') } }],
    [...rows.slice(0,-1), { ...rows.at(-1), C:{ bytes:1234, sha256:'bad' } }]]) {
    assert.throws(() => probeFiles(invalid, 'C'), /WEB_FILES/)
  }
})

test('a late reader remains a timeout; only bound, plausible timing survives', () => {
  const reader = { role:'N', mode:'archive', pid:43, expectedWatermark:h('source') }
  const good = { role:'N', mode:'archive', pid:43, service:'maintenance', released:true,
    verdict:'RETAINED_VIEWS_READ_ONLY', requests:14, watermark:reader.expectedWatermark,
    scanMs:[71000,62000], httpMs:300, extra:'not evidence' }
  const err = closedTimeout(JSON.stringify(good), reader, 141067.5)
  assert.equal(err.message, 'MAINTENANCE_TIMEOUT')
  assert.deepEqual({ ...err }, { closedReadTiming:{ totalMs:141068, beforeMs:71000, httpMs:300, afterMs:62000 } })
  const parts = { pending:500, operation:800, taskStatus:400, taskCompletion:61000000,
    dailyReviewRun:500, leases:900 }
  const detailed = scanPartsUs => closedTimeout(JSON.stringify({ ...good, scanPartsUs }), reader, 141067.5)
  assert.deepEqual(detailed([parts,parts]).closedReadTiming.scanPartsUs,[parts,parts])
  for (const bad of [[], [parts], [parts,null], ...[
    { account:'not telemetry' }, { leases:undefined }, { pending:-1 }, { operation:0.2 },
    { taskCompletion:62000000 }, { dailyReviewRun:'1' },
  ].map(change=>[parts,{...parts,...change}])]) {
    assert.equal(detailed(bad).closedReadTiming,undefined)
  }
  for (const out of ['{', 'null', JSON.stringify(good).padEnd(2048), ...[
    { pid:44 }, { released:false }, { service:'normal' }, { role:'C' }, { mode:'strict' },
    { verdict:'STRICT_HISTORY' }, { requests:15 }, { watermark:h('other') }, { watermark:[good.watermark] },
    { scanMs:[100] }, { scanMs:[0,-1] }, { scanMs:[2.3,1] }, { scanMs:[150000,0] },
    { scanMs:[71000,70000] }, { httpMs:30001, scanMs:[1,1] },
  ].map(change => JSON.stringify({ ...good, ...change }))]) {
    const rejected = closedTimeout(out, reader, 141067.5)
    assert.equal(rejected.message, 'MAINTENANCE_TIMEOUT')
    assert.deepEqual({ ...rejected }, {})
  }
})

test('quiet scans keep the original digest without recounting finished work', async () => {
  const pending = { operations:0, dailyReviews:0, classification:{ operations:{
    cleanQueuedCheckAlertsExcluded:0, checkAlertScanCapped:false, reanchorScanCapped:false,
  } } }
  const now = new Date(300)
  const calls = []
  let missing, lease, changed, invalid, rows = 2, active = 0
  function model(name) {
    return {
      async aggregate(query) {
        if (query.where) {
          assert.equal(name,'operationTask')
          calls.push('status')
          return { _count:{ status:0 } }
        }
        const _max = { updatedAt:invalid === name || !rows ? null : changed === name ? new Date(301) : now }
        if (query._max) {
          assert.deepEqual(query._max,{updatedAt:true})
          if (name !== 'operationTask') {
            assert.equal(query._count,undefined)
            calls.push(name + ':max')
            return { _max }
          }
        }
        assert.equal(Boolean(query._max),name === 'operationTask')
        calls.push(name)
        const _count = { _all:rows, completedAt:missing === name ? rows - 1 : rows }
        if (name === 'operation') {
          for (const key of ['leaseOwner','leaseToken','leaseExpiresAt']) {
            assert.equal(query._count[key],true)
            _count[key] = lease === key ? 1 : 0
          }
        }
        return query._max ? { _count, _max } : { _count }
      },
      async count({where}) {
        assert.equal(name,'operation')
        assert.deepEqual(where.OR,[{leaseExpiresAt:{gt:now}},
          {leaseOwner:{not:null},leaseExpiresAt:null},{leaseToken:{not:null},leaseExpiresAt:null}])
        return active
      },
    }
  }
  const db = { operation:model('operation'), operationTask:model('operationTask'),
    dailyReviewRun:model('dailyReviewRun'), schedulerLease:{ findMany:async()=>[] } }
  const parts = {}
  const scan = () => watermarks(db,async()=>pending,now,parts)
  const stats = { _count:2, _max:{ updatedAt:now } }
  const original = createHash('sha256').update(JSON.stringify({
    pending, operation:stats, operationTask:stats, dailyReviewRun:stats, leases:[],
  })).digest('hex')
  assert.equal(await scan(),original)
  assert.deepEqual(calls,['operation','operation:max','status','operationTask','dailyReviewRun','dailyReviewRun:max'])
  assert.deepEqual(Object.keys(parts),['pending','operation','taskStatus','taskCompletion','dailyReviewRun','leases'])
  for (const us of Object.values(parts)) assert(Number.isSafeInteger(us) && us >= 0)
  for (changed of ['operation','operationTask','dailyReviewRun']) {
    assert.notEqual(await scan(),original)
    invalid = changed
    await assert.rejects(scan(),new RegExp('WATERMARK_'+changed))
    invalid = undefined
  }
  changed = undefined
  rows = 0
  assert.notEqual(await scan(),original)
  rows = 2
  for (missing of ['operation','operationTask','dailyReviewRun']) {
    await assert.rejects(scan(),new RegExp('UNSETTLED_'+missing))
  }
  missing = undefined
  for (lease of ['leaseOwner','leaseToken','leaseExpiresAt']) {
    active = 1
    await assert.rejects(scan(),/UNSETTLED_operation/)
    active = 0
    assert.equal(await scan(),original)
  }
})

test('field check keeps the original laboratory evaluation separate and rejects missing scale', () => {
  const old = series()
  old.runs[5] = sample(5, sequence[5], 'R')
  assert.equal(evaluate(old,binding).scope,'timing-only')
  assert.throws(() => evaluateField(old,binding), /FIELD_PROFILE_REQUIRED/)
  assert.throws(() => evaluateField(old,binding,target), /FIELD_WORKLOAD/)
  assert.throws(() => evaluateField(old,binding,{...target, closedPairMs:163813}), /FIELD_PREFIX_OVER_BUDGET/)
  assert.throws(() => evaluateField(measured(),binding,{...target, binding:{...binding,controller:h('other')}}),
    /FIELD_BINDING/)
  const out = evaluateField(measured(),binding,target)
  assert.equal(out.scope,'field-budget-only')
  assert.equal(out.slowestMs,80000)
  assert.equal(out.cutoffMs,120000)
  assert.equal(out.prefixes.length,8)
})

test('field series must keep the measured 4 KiB profile, exact indexes and backup allocation', () => {
  const ledgerBytes = 5006020608 + 6 * 4096
  const fixture = { kind:'wide-4k', indexes:'operation', operations:1537, reviews:192, tasks:1536 }
  const load = { ledgerBytes, backupBytes:ledgerBytes*3, backupCount:3, fixture }
  const actual = { ...target,...load }
  const data = measured()
  const all = [...data.calibration,...data.runs]
  for (const row of all) Object.assign(row.workload,load)
  assert.equal(evaluateField(data,binding,actual).prefixes.length,8)
  assert.throws(()=>evaluateField(data,binding,{ ...actual,fixture:undefined }),/FIELD_INDEX_SCOPE/)
  assert.throws(()=>evaluateField(data,binding,target),/FIELD_FIXTURE_REQUIRED/)
  for (const patch of [{ fixture:{ ...fixture,indexes:'both' } }, { fixture:{ ...fixture,tasks:1537 } },
    { fixture:{kind:'task-stress'} }, { fixture:undefined }, { backupBytes:load.backupBytes+1 },
    { ledgerBytes:ledgerBytes+4096,backupBytes:(ledgerBytes+4096)*3 }]) {
    for (const row of all) {
      Object.assign(row.workload,patch)
      assert.throws(()=>evaluateField(data,binding,actual),/FIELD_/)
      Object.assign(row.workload,load)
    }
  }
})

function timedBuild() {
  return {
    action:'create', before:{ version:345, hash:h('before') }, after:{ version:347, hash:h('after') },
    statements:[{name:'Operation_updatedAt_idx',ms:200},{name:'DailyReviewRun_updatedAt_idx',ms:100}],
    ms:800, lockMs:400, commitMs:50, waitMs:10, integrityMs:350, integrity:'ok', foreignKeyViolationCount:0,
  }
}

test('a distributed target requires eight matching images, widths, row increments and backup sets', () => {
  const legacy = {kind:'wide-4k', indexes:'both', operations:1537, reviews:192, tasks:1536}
  const data = measured()
  const all = [...data.calibration, ...data.runs]
  const load = { ledgerBytes:distributedBytes, backupBytes:3 * distributedBytes, backupCount:3,
    fixture:distributedFixture, indexBuild:timedBuild() }
  const actual = { ...target, ...load }
  for (const row of all) Object.assign(row.workload, structuredClone(load))
  const result = evaluateField(data, binding, actual)
  const live = { ...actual, ledgerBytes:5006020608, backupBytes:3 * 5006020608 }
  assert.deepEqual(evaluateField(data, binding, live), result)
  for (const bad of [legacy, ...[{ widths:h('wrong') }, { ledger:h('wrong') },
    {operations:1750}, {reviews:191}, {tasks:1663}, {indexes:'operation'}]
    .map(patch => ({...distributedFixture,...patch}))]) {
    assert.throws(() => evaluateField(data, binding, {...actual, fixture:bad}), /FIELD_FIXTURE/)
    for (const row of all) {
      row.workload.fixture = bad
      assert.throws(() => evaluateField(data, binding, actual), /FIELD_FIXTURE/)
      row.workload.fixture = distributedFixture
    }
  }
  all.at(-1).workload.backupCount = 2
  assert.throws(() => evaluateField(data, binding, actual), /FIELD_UNDERSIZED/)
  for (const row of all) Object.assign(row.workload, {ledgerBytes:live.ledgerBytes,
    backupBytes:live.backupBytes, backupCount:3})
  assert.throws(() => evaluateField(data, binding, live), /FIELD_DISTRIBUTED_SIZE/)
})

test('dual indexes require timed installation after vacancy, including both calibrations', () => {
  const ledgerBytes = 5006020608
  const fixture = { kind:'wide-4k', indexes:'both', operations:1537, reviews:192, tasks:1536 }
  const build = timedBuild()
  const load = { ledgerBytes, backupBytes:ledgerBytes*3, backupCount:3, fixture, indexBuild:build }
  const actual = { ...target, ...load }
  const data = measured()
  const all = [...data.calibration,...data.runs]
  for (const row of all) Object.assign(row.workload,structuredClone(load))
  const result = evaluateField(data,binding,actual)
  assert.equal(result.minimumMs, target.closedPairMs + target.openMs + build.ms)
  assert.throws(()=>evaluateField(data,binding,{...actual,indexBuild:undefined}),/FIELD_INDEX_BUILD/)
  for (const row of all) {
    for (const bad of [undefined, {action:'drop'}, {ms:1001}, {ms:750}, {commitMs:101},
      {integrity:'corrupt'}, {foreignKeyViolationCount:1}, {waitMs:-1},
      {statements:build.statements.toReversed()}, {after:build.before},
      {before:{...build.before,hash:h('other')}}, {after:{...build.after,hash:h('other')}}]) {
      row.workload.indexBuild = bad && {...build,...bad}
      assert.throws(()=>evaluateField(data,binding,actual),/FIELD_INDEX_/)
    }
    row.workload.indexBuild = structuredClone(build)
  }
  // Two steps grew; the matching savings in overhead cannot subsidize them.
  all[0].workload.indexBuild.statements[0].ms += 30
  all.at(-1).workload.indexBuild.integrityMs += 30
  const slower = evaluateField(data,binding,actual)
  assert.deepEqual(slower.prefixes, result.prefixes.map(v => v + 60))
  assert.deepEqual(slower.recoveryMs, result.recoveryMs)
})

test('field envelope applies to both calibrations and all six samples', () => {
  for (const patch of [{mode:'memory'}, {backupScheduled:false}, {ledgerBytes:9999},
    {backupCount:2}, {backupBytes:29999}, {closedPairMs:2001}, {openMs:80001}]) {
    for (const at of [0,1,2,7]) {
      const data = measured()
      Object.assign([...data.calibration,...data.runs][at].workload,patch)
      assert.throws(() => evaluateField(data,binding,target), /FIELD_/)
    }
  }
  const data = measured()
  delete data.runs[3].workload.returnPairMs
  assert.throws(() => evaluateField(data,binding,target), /FIELD_COMMITTED/)
})

test('a reviewed record and live custody must match before any admission change', () => {
  const input = measured()
  const set = { input, binding, target }
  const sealed = createHash('sha256').update(JSON.stringify([input,target])).digest('hex')
  const live = { binding, sealed, ledgerBytes:10000, backupCount:3, backupBytes:30000, held:true }
  let calls = 0
  const stop = window => { calls++; return window }
  for (const invalid of [{}, { input:evaluateField(input,binding,target),binding,target },
    { ...set, target:{...target,proof:h('new-proof')} }, { ...set, input:series() }])
    assert.throws(() => beginFieldHandoff(invalid,()=>live,stop))
  for (const drift of [{held:false},{ledgerBytes:10001},{backupCount:4},{backupBytes:0},
    {binding:{...binding,ledger:h('different')}},{sealed:h('other')}])
    assert.throws(() => beginFieldHandoff(set,()=>({...live,...drift}),stop),/FIELD_LIVE_DRIFT/)
  assert.throws(() => beginFieldHandoff(set,async()=>live,stop),/FIELD_LIVE_DRIFT/)
  assert.equal(calls,0)
  const out = beginFieldHandoff(set,()=>live,stop)
  assert.equal(calls,1)
  assert(Object.isFrozen(out))
  assert(Math.abs(out.decideBy - out.t0 - 120000) < 0.001)
  assert(Math.abs(out.recoverBy - out.t0 - 300000) < 0.001)
  assert(out.recoverBy - out.decideBy >= out.slowestMs + 30000)
})

// Isolated controller controls only. No real receipts or deployment authority.
function controlled(t) {
  const root = fs.mkdtempSync('/dev/shm/fams-window-')
  const database = root + '/test.db', backupDir = root + '/backups', lease = root + '/lease'
  const owner = lease + '/owner.json'
  t.after(() => fs.rmSync(root, { recursive:true }))
  fs.mkdirSync(backupDir)
  fs.mkdirSync(lease)
  fs.writeFileSync(owner, '{}')
  fs.writeFileSync(database, Buffer.alloc(10000, 42))
  for (let i = 0; i < 3; i++) {
    const backupPath = backupDir + '/' + i + '.db'
    fs.copyFileSync(database, backupPath)
    fs.writeFileSync(backupPath + '.manifest.json', JSON.stringify({
      schemaVersion:'fams.sqlite-verified-backup.v1', databasePath:database, backupPath,
      backupSizeBytes:10000, integrityCheck:'ok', foreignKeyViolationCount:0,
      sha256:createHash('sha256').update(fs.readFileSync(backupPath)).digest('hex'),
    }))
  }
  const review = { input:measured(), binding, target }
  const sealed = createHash('sha256').update(JSON.stringify([review.input,target])).digest('hex')
  const approved = { binding, sealed, journal:root, files:fieldFiles({ database, backupDir }).files,
    owner:fileIdentity(owner) }
  const calls = []
  const runtime = { async stopReviewed(expected, fence, admission) {
    fence()
    calls.push(['backend', expected, admission()])
    fence()
  } }
  const args = { review, approved, lease, database, backupDir, runtime, expected:123,
    liveBinding:() => binding, fence:() => true }
  return { args, calls, owner }
}

test('field stop rejects mismatches before the lifecycle writes its first record', t => {
  const { args, calls, owner } = controlled(t)
  for (const patch of [
    { approved:{ ...args.approved, sealed:h('other') } },
    { liveBinding:() => ({ ...binding, environment:h('other') }) },
    { fence:async () => true }, { review:{} },
  ]) assert.throws(() => stopForHandoff({ ...args, ...patch }), /FIELD_/)
  fs.renameSync(owner, args.database + '.previous')
  fs.writeFileSync(owner, '{}')
  assert.throws(() => stopForHandoff(args), /FIELD_LEASE_DRIFT/)
  fs.appendFileSync(args.database, 'x')
  assert.throws(() => stopForHandoff(args), /FIELD_FILES_DRIFT/)
  assert.deepEqual(calls, [])
})

test('backup identity, active partial and ledger size are independently binding', t => {
  const { args, calls } = controlled(t)
  const path = args.backupDir + '/0.db'
  fs.copyFileSync(path, path + '.partial')
  assert.throws(() => stopForHandoff(args), /FIELD_BACKUP_SET/)
  fs.renameSync(path + '.partial', path)
  assert.throws(() => stopForHandoff(args), /FIELD_FILES_DRIFT/)
  fs.truncateSync(args.database, 9999)
  args.approved.files = fieldFiles(args).files
  assert.throws(() => stopForHandoff(args), /FIELD_LIVE_DRIFT/)
  assert.deepEqual(calls, [])
})

test('during handoff an intact latest backup does not excuse earlier backup drift', async t => {
  for (const change of ['overwrite','replace','manifest','remove','partial']) {
    const { args } = controlled(t)
    const clock = await stopForHandoff(args)
    const old = args.backupDir + '/0.db', manifest = old + '.manifest.json'
    if (change === 'overwrite') fs.writeFileSync(old, Buffer.alloc(10000, 43))
    if (change === 'replace') {
      fs.copyFileSync(old, old + '.partial')
      fs.renameSync(old + '.partial', old)
    }
    if (change === 'manifest') fs.appendFileSync(manifest, ' ')
    if (change === 'remove') {
      fs.unlinkSync(manifest)
      fs.unlinkSync(old)
    }
    if (change === 'partial') fs.writeFileSync(old + '.partial', 'incomplete')
    const expected = change === 'partial' ? /FIELD_BACKUP_SET/ : /FIELD_BACKUPS_DRIFT/
    assert.throws(() => checkClosed({ ...args, clock }), expected, change)
    await assert.rejects(openAfterReadback({ ...args, clock, input:{role:'C'} }), expected)
    assert.equal(clock.custody(),true)
    assert.throws(() => clock.finish('C'), expected)
  }
})

test('a handoff cannot open a slot on a caller-supplied drain watermark alone', async t => {
  for (const role of ['C','N','R']) {
    const { args } = controlled(t)
    const clock = await stopForHandoff(args)
    if (role !== 'C') clock.recover({
      outcome:role === 'R' ? 'committed' : 'no-write', externalEffects:0, proof:h(role),
    })
    const options = { ...args, clock, digest:h('ledger'), expectedWatermark:h('caller'),
      input:{role,mode:'archive'} }
    await assert.rejects(openAfterReadback(options), /FIELD_DRAIN_PAIR/)
    const wrongSource = role === 'R' ? 'N' : 'C'
    assert.throws(() => checkClosed({ ...options, input:{role:wrongSource,mode:'archive'} }),
      /FIELD_DRAIN_SOURCE/)
    assert.equal(clock.custody(),true)
  }
})

test('a same-size replacement is not a commit on the original ledger', async t => {
  const { args } = controlled(t)
  const clock = await stopForHandoff(args)
  fs.copyFileSync(args.database,args.database + '.other')
  fs.renameSync(args.database + '.other',args.database)
  assert.throws(() => checkClosed({ ...args, clock, input:{role:'N'} }), /FIELD_LEDGER_REPLACED/)
  assert.throws(() => clock.recover({ outcome:'committed', externalEffects:0, proof:h('committed') }),
    /FIELD_LEDGER_REPLACED/)
  assert.equal(clock.custody(),true)
})

test('return to R permits a ledger write but still checks the full backup set', async t => {
  const { args } = controlled(t)
  const clock = await stopForHandoff(args)
  fs.appendFileSync(args.database, 'local-commit')
  clock.recover({ outcome:'committed', externalEffects:0, proof:h('committed') })
  const open = () => openAfterReadback({ ...args, clock, input:{role:'R'} })
  // An expected commit is not proof of the new C drain.
  await assert.rejects(open(), /FIELD_DRAIN_PAIR/)
  fs.writeFileSync(args.backupDir + '/1.db', Buffer.alloc(10000, 19))
  assert.throws(() => clock.finish('R'), /FIELD_BACKUPS_DRIFT/)
})

test('one dispatch per owner, one monotonic budget through recovery and no invented success', async t => {
  let ms = 400
  t.mock.method(performance, 'now', () => ms)
  const { args, calls } = controlled(t)
  const clock = await stopForHandoff(args)
  assert.deepEqual(calls, [['backend',123,20000]])
  assert.throws(() => stopForHandoff(args), /FIELD_ALREADY_DISPATCHED/)
  assert.throws(() => checkClosed({ ...args, clock, lease:'elsewhere' }), /FIELD_SCOPE/)
  assert.throws(() => checkClosed({ ...args, clock:{...clock} }), /FIELD_SESSION/)
  ms += 119999
  assert.equal(clock.remaining(45000),1)
  ms += 1
  assert.throws(() => clock.remaining(45000), /FIELD_DECISION_TIMEOUT/)
  const effect = { outcome:'no-write', externalEffects:0, proof:h('failure') }
  assert.equal(clock.recover(effect).role,'N')
  assert.throws(() => clock.recover(effect), /FIELD_ALREADY_DECIDED/)
  assert.throws(() => clock.finish('N'), /FIELD_WRONG_TARGET/)
  await assert.rejects(openAfterReadback({ ...args, clock, input:{role:'R'} }), /FIELD_WRONG_TARGET/)
  ms += 179999
  assert.equal(clock.remaining(30000),1)
  ms += 1
  assert.throws(() => clock.remaining(30000), /FIELD_RECOVERY_TIMEOUT/)
})

test('a fresh process cannot dispatch again after an uncertain first stop', async t => {
  const { args } = controlled(t)
  args.runtime.stopReviewed = () => { throw Error('uncertain stop') }
  await assert.rejects(stopForHandoff(args), /uncertain stop/)
  const session = new URL('./maintenance-session.mjs', import.meta.url)
  const src = `
    import assert from 'node:assert/strict'
    import { stopForHandoff } from '${session}'
    const approved = { journal:process.argv[1] }
    const runtime = { stopReviewed:() => assert.fail('second dispatch') }
    assert.throws(() => stopForHandoff({ approved, runtime }), /FIELD_ALREADY_DISPATCHED/)
  `
  execFileSync(process.execPath, ['--input-type=module','-e',src,args.approved.journal])
})

test('unknown outcome holds custody; known commit selects R and cannot restart the clock', async t => {
  for (const outcome of [null,undefined,'unknown','committed']) {
    const { args, owner } = controlled(t)
    const clock = await stopForHandoff(args)
    const proof = { outcome, externalEffects:0, proof:h('rollback') }
    if (outcome !== 'committed') {
      assert.throws(() => clock.recover(outcome ? proof : outcome), /FIELD_UNKNOWN_EFFECT/)
      assert.throws(() => clock.recover({ ...proof, outcome:'no-write' }), /FIELD_ALREADY_DECIDED/)
      assert.throws(() => clock.remaining(1), /FIELD_FINISHED/)
    } else {
      assert.equal(clock.recover(proof).role,'R')
      fs.renameSync(owner,args.database + '.old')
      fs.writeFileSync(owner,'{}')
      assert.throws(() => clock.remaining(1), /FIELD_LEASE_DRIFT/)
    }
  }
})

test('registration starts the shared scheduler and history budget, including synchronous checks', () => {
  const atLimit = { closedMs:45000, launchMs:60000, schedulerMs:28000, historyMs:2000 }
  assert.deepEqual(checkOpening(atLimit,60000), [45000,60000,28000,2000])
  for (const k of Object.keys(atLimit)) {
    assert.throws(() => checkOpening({ ...atLimit, [k]:atLimit[k] + 0.001 },60000), /FIELD_PHASE_LIMIT/)
  }
  assert.throws(() => checkOpening({ ...atLimit, schedulerMs:30106.528, historyMs:123.413 }), /FIELD_PHASE_LIMIT/)
  assert.throws(() => checkOpening(atLimit,120001), /FIELD_OPENING/)
})

test('only the enabled, bound scheduler can wait; a mismatched backup never becomes ready', () => {
  const now = 1000
  const expected = { databasePath:'/work/db', backupPath:'/work/backups/db', sha256:h('backup'),
    createdAt:new Date(0).toISOString() }
  const pending = { schemaVersion:'fams.sqlite-backup-scheduler.v1', enabled:true,
    databasePath:expected.databasePath, status:'initializing' }
  assert.equal(backupReady(pending,expected,now),false)
  for (const patch of [{enabled:false},{schemaVersion:'unknown'},{databasePath:'/other'}])
    assert.throws(() => backupReady({...pending,...patch},expected,now), /BACKUP_SCHEDULER/)
  const ready = { ...pending, status:'scheduled', lastBackupPath:expected.backupPath,
    lastBackupSha256:expected.sha256, lastCompletedAt:expected.createdAt, nextRunAt:new Date(now+1).toISOString() }
  assert.equal(backupReady(ready,expected,now),true)
  for (const patch of [{status:'error'},{lastBackupPath:'/other'},{lastBackupSha256:h('wrong')},
    {lastCompletedAt:ready.nextRunAt},{nextRunAt:new Date(now).toISOString()}])
    assert.throws(() => backupReady({...ready,...patch},expected,now), /BACKUP_MISMATCH/)
})

test('only measured backup initialization can sit outside the normal HTTP window', () => {
  const cold = { ...target.timing, schedulerMs:180000, initializingMs:178000,
    backupPolls:170, historyMs:28000 }
  assert.deepEqual(checkOpening(cold), [2000,3000,180000,28000])
  for (const patch of [{ backupPolls:0 }, { backupPolls:1.1 }, { backupPolls:180 },
    { backupPolls:undefined }, { initializingMs:undefined }, { initializingMs:0 },
    { initializingMs:180000 }, { initializingMs:-1 }, { initializingMs:NaN }])
    assert.throws(() => checkOpening({...cold,...patch}), /FIELD_BACKUP_WAIT/)
  for (const patch of [{ schedulerMs:180001, initializingMs:178001 },
    { historyMs:28001 }, { initializingMs:177999 }])
    assert.throws(() => checkOpening({...cold,...patch}), /FIELD_PHASE_LIMIT/)
})

test('a slower original image only raises the N tail, retaining the full reserve', () => {
  const original = { role:'N', proof:h('original'), openMs:120000,
    timing:{ ...target.timing, schedulerMs:112000, initializingMs:110000, backupPolls:105 } }
  const floor = { ...target, noWriteOpening:original }
  const out = evaluateField(measured(),binding,floor)
  assert.deepEqual(out.recoveryMs,{N:190000,R:80000})
  assert.equal(out.cutoffMs,80000)
  assert.equal(out.headroomMs,0)
  assert.throws(() => evaluateField(measured(),binding,{...floor,
    noWriteOpening:{...original,openMs:120001}}), /FIELD_MISSED_CUTOFF/)
  for (const patch of [{role:'C'},{proof:target.proof},{proof:null},{openMs:119999}])
    assert.throws(() => evaluateField(measured(),binding,{...floor,
      noWriteOpening:{...original,...patch}}), /FIELD_|MISSING_DIGEST/)
})

test('charge actual initializing time once, including both sides of a committed rollback', () => {
  const data = measured()
  const run = data.runs[3]
  const wait = { ...target.timing, schedulerMs:32000, initializingMs:30000, backupPolls:29 }
  Object.assign(run.workload,{ candidateTiming:wait, candidateOpenMs:40000,
    timing:wait, openMs:40000 })
  const out = evaluateField(data,binding,target)
  assert.equal(out.prefixes[5],60000)
  assert.equal(out.prefixes[2],110000)
  assert.deepEqual(out.recoveryMs,{N:80000,R:110000})
  run.workload.candidateOpenMs = 39999
  assert.throws(() => evaluateField(data,binding,target), /FIELD_OPEN_SPAN/)
})

test('a short poll cannot conceal an overrun across the same image', () => {
  const data = measured()
  const last = data.runs[1]
  retime(last,last.decisionAt+190000)
  Object.assign(last.workload, { openMs:186000,
    timing:{...target.timing,historyMs:2000,schedulerMs:179000,initializingMs:178000,backupPolls:170} })
  data.calibration[0].workload.timing.schedulerMs = 3000
  data.calibration[0].workload.openMs = 11000
  assert.throws(() => evaluateField(data,binding,target), /FIELD_BACKUP_BUDGET/)
})

test('field evidence must account for each cold read and recovery phase', () => {
  const data = measured()
  for (const patch of [{readsMs:[1000]}, {readsMs:[0,1000]}, {readsMs:[400,500]},
    {closedPairMs:46000, readsMs:[45001,999]}, {timing:undefined},
    {timing:{...target.timing, closedMs:0}}, {openMs:9999}])
    assert.throws(() => evaluateField(data,binding,{...target,...patch}), /FIELD_/)
  const wrongPath = measured()
  wrongPath.runs[5] = sample(5,sequence[5],'N')
  assert.throws(() => evaluateField(wrongPath,binding,target), /FIELD_RECOVERY_PATHS/)
  const extraCalibration = measured()
  extraCalibration.calibration.unshift(sample(-3,'calibration','N'))
  assert.throws(() => evaluateField(extraCalibration,binding,target), /FIELD_RECOVERY_PATHS/)
  for (const [index, key] of [[1,'candidateClosedMs'],[3,'candidateTiming'],[5,'returnReadsMs']]) {
    const missing = measured()
    delete missing.runs[index].workload[key]
    assert.throws(() => evaluateField(missing,binding,target), /FIELD_/)
  }
})

test('equal totals do not conceal a slower stage or a failed pre-launch read', () => {
  const floor = { ...target, readsMs:[200,800], timing:{...target.timing, closedMs:3000,launchMs:2000} }
  const out = evaluateField(measured(),binding,floor)
  assert.deepEqual(out.prefixes.slice(2),[81300,61300,81300,61300,81300,61300])
  assert.equal(out.slowestMs,81300)
  const data = measured()
  data.runs[3].workload.candidateTiming.historyMs = 20000
  data.runs[3].workload.candidateOpenMs = 27000
  assert.throws(() => evaluateField(data,binding,{
    ...target,openMs:28000,timing:{...target.timing,schedulerMs:20000}
  }),/FIELD_HTTP_BUDGET/)
})

test('offline rehearsal checks the same 60 s registration deadline for every slot', () => {
  for (const i of [0,1,3]) {
    const data = measured()
    const w = data.runs[i].workload
    w.timing.launchMs = 60000
    w.openMs = 67000
    if (i === 0) {
      // The other C runs must have room for the extra 57 s of registration.
      assert.throws(() => evaluateField(data,binding,target), /FIELD_MISSED_CUTOFF/)
      for (const r of [data.runs[2],data.runs[4]]) retime(r,r.t0+60000)
    }
    assert.doesNotThrow(() => evaluateField(data,binding,target))
    w.timing.launchMs++
    w.openMs++
    assert.throws(() => evaluateField(data,binding,target), /FIELD_PHASE_LIMIT/)
  }
  const data = measured(), run = data.runs[3]
  run.decisionAt += 20000
  retime(run,run.t1+20000)
  run.workload.candidateTiming.launchMs = 60001
  run.workload.candidateOpenMs = 67001
  assert.throws(() => evaluateField(data,binding,target), /FIELD_PHASE_LIMIT/)
})

test('a slower history and a slower scheduler cannot offset across runs of the same image', () => {
  for (const role of ['N','C','R']) {
    const data = measured()
    const slots = [...data.calibration,...data.runs].filter(r => r.recovered === role)
    const a = slots[0].workload, b = slots.at(-1).workload
    a.timing.schedulerMs = 26000
    a.openMs = 34000
    b.timing.historyMs = 4000
    b.openMs = 11000
    assert.doesNotThrow(() => evaluateField(data,binding,target))
    b.timing.historyMs = 26000
    b.openMs = 33000
    assert.throws(() => evaluateField(data,binding,target), /FIELD_HTTP_BUDGET/)
  }
  const data = measured(), a = data.calibration[1].workload, b = data.runs[0].workload
  a.candidateTiming.schedulerMs = 26000
  a.candidateOpenMs = 34000
  a.timing.historyMs = 26000
  a.openMs = 33000
  assert.doesNotThrow(() => evaluateField(data,binding,target)) // C and R are different images.
  b.timing.historyMs = 26000
  b.openMs = 33000
  assert.throws(() => evaluateField(data,binding,target), /FIELD_HTTP_BUDGET/)
})

test('recompute earlier budgets when later samples raise the slowest serial costs', () => {
  const data = measured()
  data.runs[1].workload.candidateClosedMs = 6000
  data.runs[2].workload.readsMs = [800,200]
  data.runs[4].workload.readsMs = [200,800]
  data.runs[3].workload.returnReadsMs = [700,300]
  data.runs[5].workload.returnReadsMs = [300,700]
  const budget = evaluateField(data,binding,target)
  assert.deepEqual(budget.prefixes,[64600,64600,84600,60600,84600,64600,84600,64600])
  assert.deepEqual(budget.recoveryMs,{N:80000,R:80400})
  assert.equal(budget.headroomMs,35400)
  retime(data.calibration[1],data.calibration[1].decisionAt+185000)
  assert.equal(evaluateField(data,binding,target).headroomMs,0)
  retime(data.calibration[1],data.calibration[1].t1+1)
  assert.throws(() => evaluateField(data,binding,target), /FIELD_MISSED_CUTOFF/)
})

test('field accounting charges both openings and both drain pairs on committed recovery', () => {
  const data = measured()
  const stress = { ...target, closedPairMs:11000, readsMs:[5500,5500], openMs:30000 }
  const out = evaluateField(data,binding,stress)
  assert.equal(out.prefixes[2],110000)
  assert.equal(out.prefixes[3],70000)
  assert.equal(out.prefixes[5],90000)
  assert.equal(out.slowestMs,110000)
  assert.throws(() => evaluateField(data,binding,{...stress,openMs:40001}), /FIELD_MISSED_CUTOFF/)
  // An extended last recovery shrinks the cutoff for the first normal sample.
  retime(data.runs[3], data.runs[3].decisionAt + 140001)
  assert.throws(() => evaluateField(data,binding,stress), /FIELD_MISSED_CUTOFF/)
})

// A contiguous prefix of the same receipts. Later runs are simply absent, never invented.
function prefix(n, mutate) {
  const input = series()
  input.runs = input.runs.slice(0,n)
  if (mutate) mutate(input)
  return input
}
// Move the verification steps with t1 so the handoff order stays checkable.
function retime(run, t1) {
  run.t1 = t1
  run.positionReadyAt = t1 - 4000
  run.volatilityReadyAt = t1 - 3000
  run.verifiedAt = t1 - 2000
}

test('calibrate N and R separately and reserve 30 seconds before the 300 s limit', () => {
  assert.deepEqual(abortWindow([80000],[50000]),{slowestMs:80000,cutoffMs:120000})
  assert.deepEqual(abortWindow([190000],[50000]),{slowestMs:190000,cutoffMs:80000})
  assert.equal(abortWindow([1],[269999]).cutoffMs,1)
  for (const invalid of [[], [0], [undefined], ['10'], [NaN], [Infinity], [-1], [270000]]) {
    assert.throws(() => abortWindow([10], invalid))
    assert.throws(() => abortWindow(invalid,[10]))
  }
})

test('normal and failed runs keep their full elapsed time', () => {
  const input = series()
  input.runs[0].t1 = input.runs[0].t0+120000
  const out = evaluate(input,binding)
  assert.equal(out.scope, 'timing-only')
  assert.equal(out.timings.length,6)
  assert.equal(out.timings[0].requiredMs,120000)
  assert.equal(out.timings[3].totalMs,140000)
  assert.equal(out.timings[3].rollbackMs,80000)
  input.runs[0].t1 += .001
  assert.throws(()=>evaluate(input,binding), /TOTAL_TIME:1/)
  const late = series()
  late.runs[1].decisionAt = late.runs[1].t0 + 120001
  late.runs[1].t1 = late.runs[1].t0 + 300001
  assert.throws(()=>evaluate(late,binding), /TOTAL_TIME:2/)
})

test('late rollback updates the cutoff for every earlier run', () => {
  const input = series()
  input.runs[5].t1 = input.runs[5].decisionAt+190000
  const out = evaluate(input,binding)
  assert.deepEqual(out.windows.map(w=>w.cutoffMs),[120000,120000,120000,120000,120000,80000])
  input.runs[5].t1 += .001
  assert.throws(()=>evaluate(input,binding), /MISSED_CUTOFF:1/)
  const missed = series()
  missed.runs[1].decisionAt += 30000
  missed.calibration[1].t1 = missed.calibration[1].decisionAt + 190000
  assert.throws(()=>evaluate(missed,binding), /MISSED_CUTOFF:2/)
})

test('reject incomplete or mixed input, missing artifacts and unsafe handoffs', () => {
  for (const mutate of [
    s=>s.calibration.pop(), s=>{s.calibration[1].outcome='no-write';s.calibration[1].recovered='N'},
    s=>s.runs.pop(), s=>s.runs.reverse(), s=>{s.runs[1].seq=3},
    s=>{s.runs[0].binding.controller=h('old')}, s=>{s.runs[0].binding.ledger=h('old')},
    s=>{s.runs[3].syntheticLedger=s.runs[1].syntheticLedger},s=>{s.runs[5].receipt=s.runs[3].receipt},
    s=>{s.runs[0].t0=s.calibration[1].t1-1},s=>{s.runs[0].drainedAt=Infinity},
    s=>{s.runs[0].releasedAt=s.runs[0].handoffAt+1},s=>{s.runs[1].decisionAt=NaN},
    s=>{s.runs[0].elapsedOrigin='boot'},s=>{s.runs[2].positionReadyAt=s.runs[2].t1+1},
    s=>{s.runs[2].peakWriters=2},s=>{s.runs[4].losses=1},s=>{s.runs[4].error='blocked'},
    s=>{s.runs[3].recovered='N'},s=>{s.runs[1].externalEffects=null},s=>{s.runs[5].outcome='unknown'},
    s=>{s.runs[3].continuedOnce=false},s=>{s.runs[5].resumedSameBatch=false},s=>{s.runs[3].replays=1},
    s=>{s.runs[1].recoveryLedger=h('second-db')},s=>{s.runs[5].proof.failure=''},
    s=>{delete s.runs[5].proof.resources},s=>{delete s.runs[1].proof.release},
  ]) {
    const input = series()
    mutate(input)
    assert.throws(()=>evaluate(input,binding),String(mutate))
  }
  assert.throws(()=>evaluate(series(),{...binding,volume:'tmpfs'}),/VOLUME_CLASS/)
})

test('progress over 0..6 contiguous runs agrees with the full review, prefix by prefix', () => {
  const full = evaluate(series(), binding)
  assert.deepEqual(Object.keys(full).sort(), ['initial','scope','timings','windows'])
  assert.equal(full.scope, 'timing-only')
  assert.deepEqual(full.initial, { slowestMs:80000, cutoffMs:120000 })
  for (const w of full.windows) assert.deepEqual(w, { slowestMs:80000, cutoffMs:120000 })
  for (let n = 0; n <= sequence.length; n += 1) {
    const out = evaluateProgress(prefix(n), binding)
    assert.deepEqual(Object.keys(out).sort(), ['completed','cutoffMs','next','scope','slowestMs','timings'])
    assert.equal(out.scope, 'progress-timing-only')
    assert.equal(out.completed, n)
    assert.equal(out.next, n < sequence.length ? sequence[n] : null)
    const latest = n === 0 ? full.initial : full.windows[n-1]
    assert.equal(out.slowestMs, latest.slowestMs)
    assert.equal(out.cutoffMs, latest.cutoffMs)
    assert.deepEqual(out.timings, full.timings.slice(0,n))
  }
})

test('progress never fills a future run, and the full entry still refuses any prefix', () => {
  for (let n = 0; n < sequence.length; n += 1) {
    assert.throws(()=>evaluate(prefix(n), binding), /INCOMPLETE_SERIES/)
  }
  const extra = series()
  extra.runs.push(sample(6,'idle','C'))
  assert.throws(()=>evaluateProgress(extra, binding), /EXTRA_RUNS/)
  assert.throws(()=>evaluate(extra, binding), /INCOMPLETE_SERIES/)
  const hole = prefix(4)
  delete hole.runs[1]
  assert.throws(()=>evaluateProgress(hole, binding), /GAP_IN_SERIES/)
  const blank = prefix(4)
  blank.runs[2] = undefined
  assert.throws(()=>evaluateProgress(blank, binding), /GAP_IN_SERIES/)
  const skipped = prefix(4)
  skipped.runs.splice(1,1)
  assert.throws(()=>evaluateProgress(skipped, binding), /GAP_IN_SERIES/)
})

test('any defect in an already collected run rejects at once and yields no next run', () => {
  const cases = [
    [s=>{s.runs[0].binding.controller=h('old')}, /MIXED_BUILD/],
    [s=>{s.runs[0].binding.ledger=h('old')}, /MIXED_BUILD/],
    [s=>{s.runs[1].receipt=s.runs[0].receipt}, /DUPLICATE_RUN/],
    [s=>{s.runs[3].syntheticLedger=s.runs[1].syntheticLedger}, /DUPLICATE_RUN/],
    [s=>{s.runs[1].t0=s.runs[0].t1-1}, /ORDER_OR_OVERLAP/],
    [s=>{s.runs[1].decisionAt=NaN}, /INVALID_DECISION/],
    [s=>{s.runs[0].drainedAt=Infinity}, /MISSING_STEP/],
    [s=>{s.runs[2].seq=4}, /GAP_IN_SERIES/],
    [s=>{s.runs[2].scenario='idle'}, /WRONG_SCENARIO/],
    [s=>{s.runs[0].peakWriters=2}, /WRITER_COUNT/],
    [s=>{s.runs[0].t1=s.runs[0].t0+120001}, /TOTAL_TIME:1/],
    [s=>{s.runs[3].recovered='N'}, /WRONG_TARGET/],
    [s=>{s.calibration.pop()}, /UNCALIBRATED/],
  ]
  for (const [mutate, code] of cases) {
    let out = null
    try { out = evaluateProgress(prefix(4, mutate), binding) } catch (e) { assert.match(e.message, code); continue }
    assert.fail('expected rejection, got ' + JSON.stringify(out))
  }
})

test('progress tightens unknown outcome and external effect but keeps normal internal writes', () => {
  for (const [mutate, code] of [
    [s=>{s.runs[0].externalEffects=1}, /EXTERNAL_EFFECT/],
    [s=>{s.runs[0].externalEffects=null}, /EXTERNAL_EFFECT/],
    [s=>{s.runs[0].externalEffects=NaN}, /EXTERNAL_EFFECT/],
    [s=>{s.runs[2].externalEffects='0'}, /EXTERNAL_EFFECT/],
    [s=>{s.runs[1].externalEffects=2}, /EXTERNAL_EFFECT/],
    [s=>{s.runs[0].outcome='unknown'}, /UNKNOWN_OUTCOME/],
    [s=>{s.runs[0].outcome='partial'}, /UNKNOWN_OUTCOME/],
    [s=>{s.runs[0].outcome=undefined}, /UNKNOWN_OUTCOME/],
    [s=>{s.runs[1].outcome='committed'}, /UNKNOWN_EFFECT/],
    [s=>{s.runs[3].continuedOnce=false}, /UNKNOWN_EFFECT/],
  ]) {
    assert.throws(()=>evaluateProgress(prefix(4, mutate), binding), code)
  }
  const internal = prefix(4, s=>{s.runs[0].outcome='committed'})
  const out = evaluateProgress(internal, binding)
  assert.equal(out.completed, 4)
  assert.equal(out.next, sequence[4])
  assert.equal(out.timings[0].totalMs, 80000)
  assert.equal(out.timings[0].requiredMs, 80000)
  assert.equal(out.timings[0].rollbackMs, undefined)
  assert.equal(out.cutoffMs, 120000)
})

test('a slow later rollback is looked back onto earlier normal and earlier failed runs', () => {
  const earlier = prefix(4, s=>{s.runs[3].t1 = s.runs[3].decisionAt + 190000})
  const out = evaluateProgress(earlier, binding)
  assert.equal(out.completed, 4)
  assert.equal(out.slowestMs, 190000)
  assert.equal(out.cutoffMs, 80000)
  assert.throws(()=>evaluateProgress(prefix(4, s=>{s.runs[3].t1 = s.runs[3].decisionAt + 190001}), binding),
    /MISSED_CUTOFF:1/)
  const judged = prefix(4, s=>{
    retime(s.runs[0], s.runs[0].t0 + 70000)
    s.runs[1].decisionAt = s.runs[1].t0 + 110000
    s.runs[1].t1 = s.runs[1].decisionAt + 80000
    s.runs[3].t1 = s.runs[3].decisionAt + 190000
  })
  assert.throws(()=>evaluateProgress(judged, binding), /MISSED_CUTOFF:2/)
  const clean = prefix(4, s=>{
    retime(s.runs[0], s.runs[0].t0 + 70000)
    s.runs[1].decisionAt = s.runs[1].t0 + 110000
    s.runs[1].t1 = s.runs[1].decisionAt + 80000
  })
  const ok = evaluateProgress(clean, binding)
  assert.equal(ok.cutoffMs, 120000)
  assert.equal(ok.timings[0].requiredMs, 70000)
  assert.equal(ok.timings[1].requiredMs, 110000)
})

test('window boundaries hold to the millisecond and reject one microsecond past them', () => {
  const normalAt = prefix(4, s=>{retime(s.runs[0], s.runs[0].t0 + 120000)})
  const out = evaluateProgress(normalAt, binding)
  assert.equal(out.timings[0].totalMs, 120000)
  assert.equal(out.timings[0].requiredMs, 120000)
  assert.throws(()=>evaluateProgress(prefix(4, s=>{retime(s.runs[0], s.runs[0].t0 + 120000.001)}), binding),
    /TOTAL_TIME:1/)
  const cutoffAt = prefix(4, s=>{
    retime(s.runs[0], s.runs[0].t0 + 80000)
    s.runs[3].t1 = s.runs[3].decisionAt + 190000
  })
  assert.equal(evaluateProgress(cutoffAt, binding).cutoffMs, 80000)
  const cutoffOver = prefix(4, s=>{
    retime(s.runs[0], s.runs[0].t0 + 80000.001)
    s.runs[3].t1 = s.runs[3].decisionAt + 190000
  })
  assert.throws(()=>evaluateProgress(cutoffOver, binding), /MISSED_CUTOFF:1/)
  // Past 300 s a failed run is refused on total time before its cutoff is compared.
  const failedOver = prefix(2, s=>{
    retime(s.runs[0], s.runs[0].t0 + 12000)
    s.runs[1].t1 = s.runs[1].t0 + 300001
  })
  assert.throws(()=>evaluateProgress(failedOver, binding), /TOTAL_TIME:2/)
})
