import assert from 'node:assert/strict'
import test from 'node:test'
import { read, sha } from '../integration/plan.mjs'
import { absentAdvice, assertKernelFlags, controlRuntime, historyContext, historyReturnNMode,
  HISTORY_RETURN_N_OPTION, joinHistoryReturnNHandoff, returnDriverKind } from './bplus-handoff.mjs'
import { HISTORY_ASSEMBLY_RECEIPT, HISTORY_ASSEMBLY_RECEIPT_SHA, HISTORY_CONTROL_TARGET,
  HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION } from './history-target.mjs'
import { verifyReceiptHistory } from './bplus-receipts.mjs'
import { verifyContinuation } from './continuation-audit.mjs'
import { controlManifest, decode, isCandidate } from './verify.mjs'

const target = 'B107'
const current = controlManifest(target)
const old = controlManifest('C84')

test('same N, separately pinned C and R, active and rollback allocations agree', () => {
  assert(isCandidate(target))
  assert.equal(isCandidate('B108'),false)
  assert.equal(current.N.digest,old.N.digest)
  assert.deepEqual(current.slots.N,old.slots.N)
  assert.equal(current.ledgerBefore,old.ledgerBefore)
  for (const role of ['C','R']) {
    assert.notEqual(current[role].digest,old[role].digest)
    assert.notEqual(current.slots[role].hash,old.slots[role].hash)
  }
  assert.deepEqual(current.rollback.map(item=>item.path),[
    'backend/dist/services/review/alipayOneClickReviewService.js',
    'backend/dist/routes/dailyReview.js',
  ])
  assert.deepEqual(current.contract.legs.map(v=>v.actions),[1989,1946,1946])
  const { N, C, R, add, save } = current.slots
  assert.equal(N.kib4+C.kib4+add.kib4,81076)
  assert.equal(R.kib4+C.kib4+save.kib4,81076)
})

test('select the K11 matrix before dispatch, not the generic G6 runner', {
  skip: process.env.E48_WORK && process.env.E48_SPACE ? false : 'no isolated matrix provided',
},async()=>{
  const {root,variables} = await controlRuntime(process.env.E48_WORK,process.env.E48_SPACE)
  for (const key of ['G5','G6']) assert.equal(variables[key],root+'/k11-run-01')
  assert.equal(sha(read(variables.G6+'/rows.json')),'2be785a91a17503cfef928bff392d3f173c81e5f13af46ca3bac7e22560bc9b6')
  assert.equal(variables.G5_FILES,2046)
  assert.equal(variables.EXP_C,variables.G5_DIGEST)
})

test('unconfigured explanation is optional; reject false reasons, extra blockers and missing facts',()=>{
  const llm = { configured:false, enabled:false, required:false, failureCode:'llm_not_configured' }
  const absent = ['CURRENT_ADVICE_CONSUMER_NOT_READY']
  assert(absentAdvice(llm,absent))
  for (const patch of [{required:true},{required:undefined},{enabled:true},{configured:true},
    {failureCode:'llm_not_configured_or_disabled'}]) {
    assert(!absentAdvice({...llm,...patch},absent))
  }
  for (const blockers of [null,[],absent[0],['strict_llm_unavailable'],[...absent,'strict_llm_unavailable']]) {
    assert(!absentAdvice(llm,blockers))
  }
})

test('a renamed C84 run cannot evidence B107', {
  skip: process.env.E48_CONTROL_PIPE_C84 ? false : 'C84 evidence not supplied',
},()=>{
  const bytes=read(process.env.E48_CONTROL_PIPE_C84)
  verifyContinuation(bytes,'C84')
  assert.throws(()=>decode(Buffer.from(bytes.toString().replaceAll('C84',target)
    .replaceAll('c84',target.toLowerCase())),target))
})

test('read the same service run; reject stale ledger, missing rollback, and a changed risk reason', {
  skip: process.env.E48_CONTROL_PIPE_B107 ? false : 'B107 evidence not supplied',
},()=>{
  const bytes = read(process.env.E48_CONTROL_PIPE_B107)
  const summary = verifyContinuation(bytes,target)
  assert.equal(summary.positiveWorkflowAcceptance,false)
  assert.equal(summary.observed.samples,38)
  assert.equal(summary.checks.length,4)
  assert.throws(()=>decode(bytes,'C84'))
  const bad = (oldValue,changed) => {
    const text = bytes.toString()
    assert(text.includes(oldValue))
    assert.throws(()=>verifyContinuation(Buffer.from(text.replace(oldValue,changed)),target))
  }
  bad('E48_G6_LEDGER_INSTALLED '+current.contract.rows.sha256,'E48_G6_LEDGER_INSTALLED '+old.contract.rows.sha256)
  bad('"label":"b107-rollback-runtime"','"label":"b107-rollback-missing"')
  bad('E48_BPLUS_ASSEMBLED ','E48_OLD_ASSEMBLY ')
  bad('{"phase":"audit","ok":true,"links":5,"escaping":0}',
    '{"phase":"audit","ok":true,"links":5,"escaping":1}')
  bad('{"phase":"stream-check","ok":true', '{"phase":"stream-check","ok":false')
  const marker = 'E48_B107_CONTROL '
  const row = bytes.toString().split(/\r?\n/).find(s=>s.startsWith(marker))
  const record = JSON.parse(row.slice(marker.length))
  record.alipay.riskRefusal.blockers = JSON.stringify(['strict_llm_unavailable'])
  bad(row,marker + JSON.stringify(record))
})

test('HTTP historical receipts require both endpoints, same effects, conflicts, order and matching live PIDs', {
  skip: process.env.E48_RECEIPT_PIPE ? false : 'no isolated history HTTP run',
},()=>{
  const bytes = read(process.env.E48_RECEIPT_PIPE)
  assert.equal(verifyContinuation(bytes,target).positiveWorkflowAcceptance,false)
  const { lifecycle } = decode(bytes,target).receipt
  const verify = data=>verifyReceiptHistory(data,lifecycle)
  const legs = verify(bytes)
  assert.deepEqual(legs.map(x=>x.same),[[200,200,200,200],[200,409,200,409],[200,200,200,200]])
  const prefix = 'E48_BPLUS_RECEIPTS '
  const raw = bytes.toString()
  const row = raw.split(/\r?\n/).filter(l=>l.startsWith(prefix))[1]
  const reject = altered=>assert.throws(()=>verify(Buffer.from(raw.replace(row,altered))))
  reject('')
  reject(row+'\n'+row)
  for (const change of [
    x=>{x.pid++}, x=>{x.after=x.before.split('').reverse().join('')}, x=>{x.leg='C2'},
    x=>x.rows.pop(), x=>{x.rows[1].status=200}, x=>{x.rows[3].operation='other'},
    x=>{x.rows[2].conflict=200}, x=>{x.rows[0].reused=false}, x=>{x.rows[0].code='CONFLICT'},
    x=>{x.rows[1].envelope='CONFLICT'}, x=>{x.rows[1].cause='generic'},
  ]) {
    const value = JSON.parse(row.slice(prefix.length))
    change(value)
    reject(prefix+JSON.stringify(value))
  }
})
test('HIST context factory keeps one copy of target, receipt, plan and checks; wide switches stay off by default', () => {
  const ordinary = historyContext()
  assert.equal(ordinary.identity, HISTORY_CONTROL_TARGET)
  assert.equal(ordinary.receiptPath, HISTORY_ASSEMBLY_RECEIPT)
  assert.equal(ordinary.receiptSha, HISTORY_ASSEMBLY_RECEIPT_SHA)
  assert.equal(ordinary.shareToolsDir, null)
  assert.equal(ordinary.allowPrestart, false)
  assert.equal(ordinary.allowReturnN, false)
  assert.notEqual(ordinary.historyReturn, true)
  assert.equal(typeof ordinary.plan, 'function')
  assert.equal(typeof ordinary.verifyReceipt, 'function')
  assert.equal(typeof ordinary.checkController, 'function')
  const wide = historyContext(true)
  assert.equal(wide.identity, ordinary.identity)
  assert.deepEqual(wide.target, ordinary.target)
  assert.notEqual(wide.target, ordinary.target)
  assert.equal(wide.receiptPath, ordinary.receiptPath)
  assert.equal(wide.receiptSha, ordinary.receiptSha)
  assert.equal(wide.shareToolsDir, null)
  assert.equal(wide.allowPrestart, true)
  assert.equal(wide.allowReturnN, true)
  assert.equal(wide.historyReturn, true)
  // 覆盖对象与非布尔值一律拒绝：plan、identity、verifyReceipt 不能被替换，普通路径仍为假。
  const injected = { identity: 'X', plan: () => ({ manifest: {}, priorBytes: Buffer.alloc(0) }),
    verifyReceipt: () => {}, allowPrestart: true, allowReturnN: true, historyReturn: true }
  for (const bad of [injected, { plan: () => ({}) }, { identity: 'X' }, { verifyReceipt: () => {} },
    1, 0, 'true', null, []]) {
    assert.throws(() => historyContext(bad))
  }
  const plain = historyContext(false)
  assert.equal(plain.allowPrestart, false)
  assert.equal(plain.allowReturnN, false)
  assert.notEqual(plain.historyReturn, true)
  assert.equal(plain.identity, HISTORY_CONTROL_TARGET)
  assert.equal(typeof plain.plan, 'function')
  assert.equal(typeof plain.verifyReceipt, 'function')
  assert.notEqual(plain.plan, injected.plan)
  assert.notEqual(plain.verifyReceipt, injected.verifyReceipt)
})

test('kernel flags refuse the wide switch on ordinary HIST and S1 targets', () => {
  const ordinary = historyContext()
  const wide = historyContext(true)
  assertKernelFlags(wide, true, true, true)
  assertKernelFlags(ordinary, false, false, false)
  assertKernelFlags(wide, false, false, false)
  for (const flags of [[true, true, true], [false, true, true], [true, false, false], [false, false, true]]) {
    assert.throws(() => assertKernelFlags(ordinary, ...flags))
  }
  assert.throws(() => assertKernelFlags(wide, true, false, true))
  assert.throws(() => assertKernelFlags({ allowPrestart: true, allowReturnN: false }, true, true, true))
  assert.throws(() => assertKernelFlags({ allowPrestart: false, allowReturnN: true }, true, true, true))
})

test('return-n driver kind: HIST takes the history driver and the original N path is unchanged', () => {
  const ordinary = historyContext()
  const wide = historyContext(true)
  assert.equal(returnDriverKind(wide, true), 'history')
  assert.equal(returnDriverKind(ordinary, true), 'original')
  assert.equal(returnDriverKind(wide, false), null)
  assert.equal(returnDriverKind(ordinary, false), null)
  for (const context of [{ historyReturn: 'true' }, { historyReturn: 1 }, { historyReturn: false }, {}]) {
    assert.equal(returnDriverKind(context, true), 'original')
  }
})

test('history return-n batch id: three digits, 134..999, no leading zero; every other option stays legacy', () => {
  const option = HISTORY_RETURN_N_OPTION
  assert.notEqual(HISTORY_HANDOFF_OPTION, option)
  assert.notEqual(HISTORY_RECEIPTS_OPTION, option)
  for (const id of ['134', '135', '500', '999']) {
    assert.equal(historyReturnNMode(id, option), 'relocated')
  }
  for (const id of ['133', '127', '100', '13', '012', '0134', '1000', '1340', 'abc', '', '13a', ' 134',
    134, 999, ['134'], null, undefined]) {
    assert.throws(() => historyReturnNMode(id, option))
  }
  for (const other of ['--sealed-history-assembly', HISTORY_HANDOFF_OPTION, HISTORY_RECEIPTS_OPTION,
    '--sealed-return-n', '--sealed-prestart', '--sealed-start-fault', undefined]) {
    assert.equal(historyReturnNMode('134', other), 'legacy')
  }
})

test('custody batch id: only a string id may reach the HIST return-n kernel; anything else is refused before any read', async () => {
  for (const bad of [136, 0, true, {}, [], ['136'], () => '136', NaN]) {
    await assert.rejects(() => joinHistoryReturnNHandoff('/nonexistent-work', '/nonexistent-space', {}, bad),
      (e) => String(e && e.message) === 'CUSTODY_ID')
  }
  // 省略或显式 null 仍是旧路径：交锁批号不带，第四参不参与。
  assert.equal(joinHistoryReturnNHandoff.length, 3)
})
