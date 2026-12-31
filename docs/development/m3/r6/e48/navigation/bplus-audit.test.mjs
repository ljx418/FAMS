import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import { checkInitialPageGate, checkPages } from './bplus-audit.mjs'
import { checkIntentDetails } from './intent-audit.mjs'
import { checkPositions } from './bplus-position-audit.mjs'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { bindInstalledRun, controlManifest } from '../controller/verify.mjs'
import { auditNavigation, auditSameTab } from './paired-audit.mjs'
import { verifyContinuation } from '../controller/continuation-audit.mjs'

const sha = bytes => createHash('sha256').update(bytes).digest('hex')

function unpack(journal, name) {
  let encoded = ''
  const lines = journal.toString().split('\n')
  for (const row of lines.filter(s => s.startsWith('WIRE319 ' + name + ' '))) {
    const [, , offset, part] = row.split(' ')
    assert.equal(+offset, encoded.length)
    encoded += part
  }
  const capture = lines.filter(s => s.startsWith('CAPTURE319 ' + name + ' '))
  assert.equal(capture.length, 1)
  assert.equal(encoded.length, +capture[0].split(' ')[2])
  return execFileSync('/usr/bin/xz', ['-dc'], { input: Buffer.from(encoded, 'base64'), maxBuffer: 2500000 })
}

function guard340() {
  const ledger = controlManifest('CAP340').contract.rows.sha256
  const base = readFileSync(new URL('guard.mjs', import.meta.url), 'utf8')
  const text = base.slice(0, base.indexOf('import { k11Identity')) +
    `export function navigationBuild(target) {
  assert.equal(target, 'CAP340')
  return { folder: null, ledger: '${ledger}' }
}
` + base.slice(base.indexOf('export const origin'))
  return Buffer.from(text)
}

const root340 = process.env.E48_PACKAGED_RUNS_340
for (const [n, tag, pipesHash, timeOnly] of [
  [251, 'eb03803fbd57a81709141212a90d76db108b8318226fa0a70051def17136f27c',
    '549aa649c1fc9f347a651db90d9bb91a2e253cc537f7299ff4acd3a8a7207e99', true],
  [252, '1124b51b06fe44cdfc6e2bc3f2508fa445ff43bf0aeb375bc9e1229416abe79b',
    'ee6561c08c6a3fa630d8447993684b7b19086a2d9113b0f747b08f654eee4a8a', true],
]) test('CAP340 ordered navigation evidence ' + n, { skip: !root340 }, async () => {
  const journal = ['check', ...Array.from({ length: n === 251 ? 11 : 10 }, (_, i) => i + n - 251)]
    .map(id => readFileSync(root340 + '/340-p' + n + '-' + id + '.log'))
  assert.equal(sha(JSON.stringify(journal.map(sha))), tag)
  const pipes = journal.map(row => {
    const stdout = unpack(row, 'stdout'), stderr = unpack(row, 'stderr')
    const bytes = bindInstalledRun(row, n, stdout, stderr, 'CAP340')
    assert.throws(() => bindInstalledRun(row, n, stdout, stderr, 'CAP331'))
    assert.throws(() => bindInstalledRun(row, 503 - n, stdout, stderr, 'CAP340'))
    assert.throws(() => bindInstalledRun(row.toString().replace('SEED333 ', 'SEED0 '), n, stdout, stderr, 'CAP340'))
    return bytes
  })
  const audit = n === 251 ? auditNavigation : auditSameTab
  const guard = guard340()
  const result = await audit(guard, pipes, pipesHash, 'CAP340')
  assert.equal(result.timeOnly, timeOnly)
  assert.equal(result.candidateWrites, 0)
  assert.deepEqual(result.overflow, [])
  if (n === 251) {
    assert.equal(result.physical, 165)
    assert.equal(result.strictFailures, result.physical)
    assert.deepEqual(result.otherFailures, [])
  }
  await assert.rejects(audit(guard, [...pipes].reverse(), pipesHash, 'CAP340'))
  await assert.rejects(audit(guard.subarray(1), pipes, pipesHash, 'CAP340'))
})

function guard331() {
  const ledger = controlManifest('CAP331').contract.rows.sha256
  const base = readFileSync(new URL('guard.mjs', import.meta.url), 'utf8')
  const text = base.slice(0, base.indexOf('import { k11Identity')) +
    `export function navigationBuild(target) {
  assert.equal(target, 'CAP331')
  return { folder: null, ledger: '${ledger}' }
}
` + base.slice(base.indexOf('export const origin'))
  return Buffer.from(text)
}

const root331 = process.env.E48_PACKAGED_RUNS_331
for (const [n, tag, pipesHash, timeOnly] of [
  [251, '151eafe342c83ea075f174484f5ba7dc163086c084a633df7d4699cd6a3ffd8d',
    'e089c90c100fbf62ee0ddbfcd05012bcca6360fa087d6878a53ee1a72c1968e3', false],
]) test('CAP331 ordered navigation evidence ' + n, { skip: !root331 }, async () => {
  const journal = ['check', ...Array.from({ length: n === 251 ? 11 : 10 }, (_, i) => i + n - 251)]
    .map(id => readFileSync(root331 + '/333-p' + n + '-' + id + '.log'))
  assert.equal(sha(JSON.stringify(journal.map(sha))), tag)
  const pipes = journal.map(row => {
    const stdout = unpack(row, 'stdout'), stderr = unpack(row, 'stderr')
    const bytes = bindInstalledRun(row, n, stdout, stderr, 'CAP331')
    assert.throws(() => bindInstalledRun(row, n, stdout, stderr, 'CAP328'))
    assert.throws(() => bindInstalledRun(row, 503 - n, stdout, stderr, 'CAP331'))
    assert.throws(() => bindInstalledRun(row.toString().replace('SEED333 ', 'SEED0 '), n, stdout, stderr, 'CAP331'))
    return bytes
  })
  const audit = n === 251 ? auditNavigation : auditSameTab
  const guard = guard331()
  const result = await audit(guard, pipes, pipesHash, 'CAP331')
  assert.equal(result.timeOnly, timeOnly)
  assert.equal(result.candidateWrites, 0)
  assert.deepEqual(result.overflow, [])
  if (n === 251) {
    assert.equal(result.physical, 165)
    assert.equal(result.strictFailures, result.physical)
    assert.deepEqual(result.otherFailures, [])
  }
  await assert.rejects(audit(guard, [...pipes].reverse(), pipesHash, 'CAP331'))
  await assert.rejects(audit(guard.subarray(1), pipes, pipesHash, 'CAP331'))
})

const journalRoot = process.env.E48_PACKAGED_RUNS
const journals = [
  'c06f63f8c5f59794d97768c790fd3e9852fde7f4c7b3688228b1ba3e5ee6fd10',
  '1d1d9e63b407ec169fab537784ade0825fad8476a80a8489c48c8e34aad99a39',
  'a4a39cfd4af402fdb9962e0eb53b0bce7c34500477a6e1a91560d2772e23e844',
  '0bb96162201279dd3bd93dd672f2de2cd62102a3e560344a12e6aaef41c7dd68',
]
const journals328 = [
  'ce83063323dee05d4dcd265d8fbb654e0b11feb208268cdc395b91ec47ceecb8',
  '589e2fdc6c0e0427abfe70d77afcdcc689691bbb1aff9064db3232878119b7fe',
  '070b3a4cd5c36ecd2fac23df8a23d42e19883297fec1e5b6613c8aaa71f0c91b',
  '0ac976be579cc48930645e9596ee1c5c9c644a83274ce5fe2fe841ed679019f2',
]
const journals331 = [
  '85b1b6f01440dc067fab7ffb7da35079a88cbc21526d60fc9f3ebfa26bfa0f27',
  'f4ca34a91ca134a4a3eb52bea4b4cdb2206290caa658031679b42e535e6ab1ec',
  'a718d5bbc865d3f0c12fc85e075b108b6b55a9bc11a328c8b3c2cc69c2a5d224',
  '7f564a2503c5e5c5847a3b981e39dce8dcbf968768733c80938cb94b157a4f4f',
]
const journals340 = [
  'cfc06c76388253995bdc4026b309f69f03f171c180c600cd0a5a71420b07fc78',
  '99b82f418434a2147501f4d1603880ccb194fd278a16c836bc69b2d2413f2139',
  'd7c7ba056f4debbd73baee37003a522ad6adec41206dc0e3ff9005863d115f2c',
  '8873e6b1d230ce13b9f43e046f63d4303c44d47738cd18dca1a87ba637c3a931',
]
for (const [target,root,logs] of [
  ['CAP323',journalRoot,journals],
  ['CAP328',process.env.E48_PACKAGED_RUNS_328,journals328],
  ['CAP331',process.env.E48_PACKAGED_RUNS_331,journals331],
  ['CAP340',process.env.E48_PACKAGED_RUNS_340,journals340],
]) for (const [i,digest] of logs.entries()) {
  const n = 246 + i
  test(target + ' installed receipt ' + n, { skip: !root }, () => {
    const prefix = { CAP323: '', CAP328: '329-', CAP331: '332-nav-', CAP340: '340-nav-' }[target]
    const journal = readFileSync(root + '/' + prefix + n + '.log')
    assert.equal(createHash('sha256').update(journal).digest('hex'), digest)
    const stdout = unpack(journal, 'stdout'), stderr = unpack(journal, 'stderr')
    const audit = (bytes, t = target) => {
      if (n === 246) return verifyContinuation(bytes, t)
      if (n === 249) return checkPositions(bytes, t)
      return checkIntentDetails(bytes, n === 247 ? 'pre' : 'live', t)
    }
    const result = audit(bindInstalledRun(journal, n, stdout, stderr, target))
    if (n === 246) assert.equal(result.positiveWorkflowAcceptance, false)
    if (n === 247) assert.deepEqual([result.groups, result.reads], [16, 52])
    if (n === 248) assert.deepEqual([result.visits, result.resolved, result.crossChannelLocked], [19, 3, 2])
    if (n === 249) assert.equal(result.observations, 26)
    const other = target === 'CAP340' ? 'CAP331' : target === 'CAP328' ? 'CAP323' : 'CAP328'
    assert.throws(() => audit(stdout, other))
    assert.throws(() => bindInstalledRun(journal, n, stdout, stderr, other))
    assert.throws(() => audit(stdout, 'CAP242'))
    assert.throws(() => audit(Buffer.from(stdout)))
    assert.throws(() => bindInstalledRun(journal.toString().replace(/"pkg":"\w{64}"/,'"pkg":"bad"'), n, stdout, stderr, target))
    assert.throws(() => bindInstalledRun(journal, n === 246 ? 247 : 246, stdout, stderr, target))
    assert.throws(() => bindInstalledRun(journal.toString().replace('oom_kill 0','oom_kill 1'), n, stdout, stderr, target))
    stdout[stdout.length - 4] ^= 1
    assert.throws(() => audit(stdout))
  })
}

test('CAP137 starts only after admission release, with the identical gate on the initial mount', () => {
  const stat = { ino: '42', size: '133', nlink: '1' }
  const line = row => 'E48_PAGE_GATE ' + JSON.stringify(row)
  const released = line({ point: 'released', stat })
  const mount = 'E48_OBSERVATION ' + JSON.stringify({ leg: 'initial', event: 'mount-request', evidence: { version: 'N' } })
  const held = line({ point: 'reopened', stat, version: 'N' })
  const check = (...rows) => checkInitialPageGate(Buffer.from(rows.join('\n')), 'N')
  check(released, mount, held)
  for (const rows of [[mount, held], [released, mount], [mount, released, held], [released, held, mount],
    [released, mount, held, held], [released, mount, held.replace('42', '41')], [released, mount, held.replace('N', 'C')],
    [released.replace('133', '0'), mount, held.replace('133', '0')]]) {
    assert.throws(() => check(...rows))
  }
})

function edit(bytes,tag,change) {
  const lines = bytes.toString().split('\n')
  const index = lines.findIndex(line=>line.startsWith(tag+' '))
  assert(index>=0)
  const value = JSON.parse(lines[index].slice(tag.length+1))
  lines[index] = change ? tag+' '+JSON.stringify(change(value)) : ''
  return Buffer.from(lines.join('\n'))
}

for (const [target, other, live, position] of [
  ['CAP137', 'CAP144', process.env.E48_CAPTURE_LIVE, process.env.E48_CAPTURE_POSITION],
  ['CAP144', 'CAP137', process.env.E48_CAPTURE_ROW_LIVE, process.env.E48_CAPTURE_ROW_POSITION],
  ['CAP151', 'CAP144', process.env.E48_CHANNEL_LIVE, process.env.E48_CHANNEL_POSITION],
  ['CAP175', 'CAP151', process.env.E48_SLEEVE_LIVE, process.env.E48_SLEEVE_POSITION],
  ['CAP185', 'CAP175', process.env.E48_REANCHOR_LIVE, process.env.E48_REANCHOR_POSITION],
  ['CAP242', 'CAP185', process.env.E48_TRANSITION_LIVE, process.env.E48_TRANSITION_POSITION],
]) {
  if (live) test(target + ': changed tab reads and missing pending keys are not live evidence', async () => {
    const { checkCaptureLive } = await import('./history-live.mjs')
    const bytes = readFileSync(live)
    const check = pipe => checkCaptureLive(pipe, target)
    assert.equal(check(bytes).visits, 19)
    assert.throws(() => checkCaptureLive(bytes, other))
    for (const tag of ['E48_PAGE_GATE', 'E48_PENDING', 'E48_KEYS']) {
      assert.throws(() => check(edit(bytes, tag)))
    }
    const drift = edit(bytes, 'E48_TAB', row => {
      row.calls[0]++
      return row
    })
    assert.throws(() => check(drift))
  })

  if (position) test(target + ': only the original controller can confirm both sessions stopped', () => {
    const bytes = readFileSync(position)
    const check = pipe => checkPositions(pipe, target)
    const { pids, observations } = check(bytes)
    assert.equal(observations, 26)
    assert.throws(() => checkPositions(bytes, other))
    for (const tag of ['E48_PAGE_GATE', 'E48_PAGE_CONTROLLER', 'E48_POSITION_STOP']) {
      assert.throws(() => check(edit(bytes, tag)))
    }
    const wrong = edit(bytes, 'E48_PAGE_CONTROLLER', () => ({ pid: pids[0] }))
    assert.throws(() => check(wrong))
    const sameBackend = edit(wrong, 'E48_POSITION_STOP', stop => ({ ...stop, pid: pids[0] }))
    assert.throws(() => check(sameBackend))
  })
}

if (process.env.E48_B107_POSITION) test('B107 positions: real restart, expiry and re-entry are distinct', ()=>{
  const bytes = readFileSync(process.env.E48_B107_POSITION)
  const result = checkPositions(bytes)
  assert.equal(result.accounts.length,2)
  const reject = (event,change)=>assert.throws(()=>checkPositions(edit(bytes,'E48_POSITION_'+event,change)))
  assert.equal(result.observations,26)
  assert.throws(()=>checkPositions(edit(bytes,'E48_OBSERVATION')))
  assert.throws(()=>checkPositions(edit(bytes,'E48_OBSERVATION',v=>({...v,seq:2}))))
  reject('HTTP',v=>({...v,statuses:Array(15).fill(200)}))
  reject('RESTART',v=>({...v,pid:v.pid+10}))
  reject('RESTART',v=>({...v,newPid:v.pid}))
  reject('RESTART',v=>({...v,code:'C84'}))
  reject('RESTART',v=>({...v,sameEffects:false}))
  reject('HELD',v=>({...v,accountId:'tonghuashun'}))
  reject('HELD',v=>({...v,flow:{...v.flow,cleared:false}}))
  reject('HELD',v=>({...v,flow:{...v.flow,denied:0,cancelled:2}}))
  reject('TAB',v=>({...v,rowCount:v.rowCount+1}))
  reject('TAB',v=>({...v,flow:{...v.flow,responseCount:7}}))
  reject('EXIT')
  assert.throws(()=>checkPages(bytes,'live'))
})

for (const kind of ['pre','live']) {
  const intent = process.env[kind === 'pre' ? 'E48_INTENT_PRE' : 'E48_INTENT_LIVE']
  if (intent) test('B107 intent '+kind+': reject missing, stale, misbound or unrelated keys', ()=>{
    const bytes = readFileSync(intent)
    assert.equal(checkIntentDetails(bytes,kind).lookupLegs,3)
    const reject = fn => assert.throws(()=>checkIntentDetails(edit(bytes,'E48_KEYS',fn),kind))
    reject()
    reject(v=>({...v,role:'R'}))
    reject(v=>({...v,records:5}))
    for (const i of [0,1]) for (const j of [0,1,2]) {
      reject(v=>{v.matches[i][j]=v.matches[1-i][j]; return v})
    }
    if (kind==='live') {
      for (const change of [undefined,v=>({...v,focus:'hint'}),v=>({...v,retained:false}),v=>({...v,overflow:1})]) {
        assert.throws(()=>checkIntentDetails(edit(bytes,'E48_PENDING',change),kind))
      }
      for (const change of [['sameDocument',false],['cleared',false],['reads',[1,0,1,1,1,1,1,1]]]) {
        const rows = bytes.toString().split('\n')
        const i = rows.findIndex(line=>line.startsWith('E48_PENDING ') && line.includes('"point":"resolved"'))
        assert(i>=0)
        const item = JSON.parse(rows[i].slice('E48_PENDING '.length))
        item[change[0]] = change[1]
        rows[i]='E48_PENDING '+JSON.stringify(item)
        assert.throws(()=>checkIntentDetails(Buffer.from(rows.join('\n')),kind))
      }
    }
  })
  const path = process.env[kind === 'pre' ? 'E48_B107_PRE' : 'E48_B107_LIVE']
  test('B107 '+kind+': reject a different profile, missing data or a first risk', {skip:!path}, ()=>{
    const bytes = readFileSync(path)
    const result = checkPages(bytes,kind)
    assert.equal(result.hash,kind === 'pre'
      ? 'da340e7c15ee12ea8447b1e93761a7ad16e5b4648fc49359d317c53234bfea52'
      : '2a7aeed489d421b263409b83c38352702eebf82662899e7e065767b590c4164d')
    const fail = (tag,change)=>{
      const changed = edit(bytes,tag,change)
      assert(!changed.equals(bytes))
      assert.throws(()=>checkPages(changed,kind))
    }
    assert.throws(()=>checkPages(bytes,kind==='pre'?'live':'pre'))
    fail('E48_B_START',e=>{ e.parts.install.size+=4096; return e })
    fail('E48_B_EXIT',e=>{ e.summary.firstRisk='low'; return e })
    fail('E48_B_EXIT',e=>({ ...e, left:1 }))
    fail('E48_ACK')
    fail('E48_B107_CONTROL')
    if (kind === 'pre') {
      assert.deepEqual([result.groups,result.reads],[16,52])
      fail('E48_READ')
      fail('E48_READ',e=>({ ...e, ledger:'a'.repeat(64) }))
      fail('E48_READ',e=>({ ...e, reads:e.reads+1 }))
      fail('E48_B_EXIT',e=>{e.summary.peakBrowserCount=1;return e})
    } else {
      assert.deepEqual([result.visits,result.held,result.documents],[19,7,13])
      fail('E48_TAB')
      fail('E48_TAB',e=>({ ...e, doc:'0'.repeat(64) }))
      fail('E48_TAB',e=>({ ...e, link:'a'.repeat(64) }))
      fail('E48_TAB',e=>({ ...e, over:1 }))
      fail('E48_TAB_OFFLINE',e=>({ ...e, held:false }))
    }
  })
}
