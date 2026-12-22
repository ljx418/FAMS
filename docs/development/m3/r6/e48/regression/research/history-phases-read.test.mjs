import assert from 'node:assert/strict'
import test from 'node:test'
import { read } from '../../integration/plan.mjs'
import { audit } from './history-read.mjs'
import { auditIdentity, auditTrace } from './history-phases-read.mjs'

const { E48_WORK, E48_TRACE_67, E48_FILE_68 } = process.env
test('isolate callback duration, require complete pairs and reject as HTTP evidence',{skip:!E48_FILE_68},()=>{
  const bytes = read(E48_FILE_68,'8b0f06ecd2b9225e0992ab6a66a67f0ff3f3395f7727154c9b78340548ad84e0')
  const report = auditIdentity(E48_WORK,bytes)
  assert.deepEqual(report.file,[0.09525,0.229554])
  assert.equal(report.valid,90)
  assert.deepEqual(report.results.map(r=>r.faster),[50,50])
  for (const check of [auditTrace,audit]) assert.throws(()=>check(E48_WORK,bytes),assert.AssertionError)
  for (const change of [
    r=>r.pairs.pop(), r=>r.pairs[0][0]++, r=>r.pairs[5][1]=0, r=>r.controls[2]=true,
  ]) {
    const altered=bytes.toString().replace(/^E48_HISTORY_FENCE (.*)$/m,(_,s)=>{
      const row=JSON.parse(s)
      change(row)
      return 'E48_HISTORY_FENCE '+JSON.stringify(row)
    })
    assert.notEqual(altered,bytes.toString())
    assert.throws(()=>auditIdentity(E48_WORK,Buffer.from(altered)),assert.AssertionError)
  }
  const outside=bytes.toString().replace(/^E48_HISTORY_PARTS (.*)$/m,(_,s)=>{
    const rows=JSON.parse(s)
    rows[0][8]=rows[0][1]
    return 'E48_HISTORY_PARTS '+JSON.stringify(rows)
  })
  assert.throws(()=>auditIdentity(E48_WORK,Buffer.from(outside)),assert.AssertionError)
})

test('the C60 observation must not count as a scored service sample',{skip:!E48_TRACE_67},()=>{
  const bytes = read(E48_TRACE_67,'794b589836c93e0d220cd6eac2b00d059d44698e1e501a4018fdceea45ef413f')
  const report = auditTrace(E48_WORK,bytes)
  assert.equal(report.tail,5)
  assert.equal(report.service.C.serverLonger,1)
  assert.deepEqual(report.service.N.server,[0.95334,1.289563])
  assert.deepEqual(report.service.C.server,[1.629666,3.090315])
  assert.deepEqual(report.components.admission.ms,[0.507136,1.112064])
  assert.deepEqual(report.components.writer.ms,[0.038244,0.089231])
  const all = ['writer','otherAdmission','schema','detail','rest'].reduce((a,key)=>a+report.components[key].tailShare,0)
  assert(Math.abs(all-1)<1e-12)
  assert.throws(()=>audit(E48_WORK,bytes),assert.AssertionError)
  assert.throws(()=>auditTrace(E48_WORK,Buffer.concat([bytes,bytes])),assert.AssertionError)
  const change = [
    r=>r.samples.pop(), r=>r.samples[0][0]++, r=>r.samples[5][1]=1, r=>r.samples[6][3]=-1,
    r=>r.tree='C',r=>r.original='0'.repeat(64),
  ]
  for (const mutate of change) {
    const input = bytes.toString().replace(/^E48_HISTORY_HTTP (\{"order":.*)$/m,(_,s)=>{
      const row = JSON.parse(s)
      mutate(row)
      return 'E48_HISTORY_HTTP '+JSON.stringify(row)
    })
    assert.notEqual(input,bytes.toString())
    assert.throws(()=>auditTrace(E48_WORK,Buffer.from(input)),assert.AssertionError)
  }
  for (const mutate of [r=>r.pop(),r=>r[0][1]=-1,r=>r[1].pop(),r=>r[2][7]=r[2][1]+1]) {
    const input = bytes.toString().replace(/^E48_HISTORY_PARTS (.*)$/m,(_,s)=>{
      const rows = JSON.parse(s)
      mutate(rows)
      return 'E48_HISTORY_PARTS '+JSON.stringify(rows)
    })
    assert.throws(()=>auditTrace(E48_WORK,Buffer.from(input)),assert.AssertionError)
  }
})
