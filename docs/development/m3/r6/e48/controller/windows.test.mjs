import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createHash } from 'node:crypto'
import { abortWindow, evaluate, sequence } from './windows.mjs'

// Numeric test vectors, not run logs. No clocks, business data, or services.
const h = s => createHash('sha256').update('control:' + s).digest('hex')
const binding = { volume:'isolated-deployment-equivalent',
  ...Object.fromEntries(['ledger','config','inputs','controller','clients','installation','environment'].map(k=>[k,h(k)])) }
function sample(i,scenario,recovered) {
  const t0 = (i+3) * 400000
  const decisionAt = recovered === 'C' ? null : t0 + 60000
  const t1 = (decisionAt ?? t0) + 80000
  const syntheticLedger = h('db'+i)
  return {
    seq:i+1, scenario, recovered, binding:{...binding}, syntheticLedger, receipt:h('run'+i),
    elapsedOrigin:'first-admission-stop', t0, t1, decisionAt,
    drainedAt:t0+5000, releasedAt:t0+6000, handoffAt:t0+8000,
    positionReadyAt:t1-4000, volatilityReadyAt:t1-3000, verifiedAt:t1-2000,
    peakWriters:1, newFailures:0, losses:0, replays:0, error:null,
    outcome:recovered === 'R' ? 'committed' : 'no-write', externalEffects:0,
    continuedOnce:recovered === 'R', resumedSameBatch:i===5, recoveryLedger:syntheticLedger,
    proof:Object.fromEntries(['drain','controller','writer','boot','capabilities','business','release',
      'resources','failure','rollback'].map(k=>[k,h(k+i)])),
  }
}
function series() {
  return {
    calibration:[sample(-2,'calibration','N'),sample(-1,'calibration','R')],
    runs:sequence.map((name,i)=>sample(i,name,['C','N','C','R','C','N'][i])),
  }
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
