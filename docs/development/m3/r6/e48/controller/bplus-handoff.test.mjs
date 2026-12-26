import assert from 'node:assert/strict'
import test from 'node:test'
import { read, sha } from '../integration/plan.mjs'
import { absentAdvice, controlRuntime } from './bplus-handoff.mjs'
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
