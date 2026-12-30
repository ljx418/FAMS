import { createHash } from 'node:crypto'
import { sequence } from './windows.mjs'

// Numeric test vectors, not run logs. No business data or services.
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
const target = {
  binding, proof:h('field'), ledgerBytes:10000, backupCount:3, backupBytes:30000,
  closedPairMs:1000, readsMs:[500,500], openMs:10000,
  timing:{ closedMs:2000, launchMs:3000, schedulerMs:2000, historyMs:3000 },
}
function measured() {
  const data = series()
  data.runs[5] = sample(5, sequence[5], 'R')
  for (const run of [...data.calibration,...data.runs]) run.workload = {
    mode:'windows', ledgerBytes:10000, backupCount:3, backupBytes:30000, backupScheduled:true,
    closedPairMs:1000, readsMs:[...target.readsMs], openMs:10000, timing:{...target.timing},
    ...(run.recovered === 'R' ? { candidateOpenMs:10000, candidateTiming:{...target.timing},
      returnPairMs:1000, returnReadsMs:[...target.readsMs] } : {}),
    ...(run.recovered === 'N' ? { candidateClosedMs:2000 } : {}),
  }
  return data
}

export { h, binding, sample, series, target, measured }

// The fixed 242 RAM fixture has one 9,003,008-byte ledger and three
// independent copies. Never substitute the observed workload for this vector.
export function dispatchControl() {
  const input = measured()
  const sizes = { ledgerBytes:9003008, backupBytes:27009024 }
  const profile = { ...target, ...sizes }
  for (const run of [...input.calibration, ...input.runs]) Object.assign(run.workload,sizes)
  const review = { input, target:profile, binding }
  const sealed = createHash('sha256').update(JSON.stringify([input,profile])).digest('hex')
  return { review, sealed, binding }
}
