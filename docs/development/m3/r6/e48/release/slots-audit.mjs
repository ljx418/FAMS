// Read-only receipt checks. An original proxy run cannot prove a slot switch.
import assert from 'node:assert/strict'
import { pathToFileURL } from 'node:url'
import { read,sha } from '../integration/plan.mjs'
import { audit as proxy } from '../navigation/proxy-audit.mjs'
import { decode } from '../controller/verify.mjs'
import { k11Identity } from './identity.mjs'
import { classify } from './slots.mjs'
import { reconcile } from './slots-prepare.mjs'

export function verifySlots(bytes, summary) {
  const proxyResult = proxy(bytes,'slots')
  const { receipt } = decode(bytes,'K11L')
  const states = [], events = []
  for (const line of bytes.toString().split(/\r?\n/)) {
    if (line.startsWith('E48_SLOT ')) {
      const event = JSON.parse(line.slice(9))
      events.push(event)
      states.push(event.state + (event.role || ''))
    } else if (line.startsWith('{"phase":')) states.push(JSON.parse(line).phase)
    else if (line.startsWith('E48_PROXY ')) states.push(JSON.parse(line.slice(10)).state)
  }
  assert.deepEqual(states, [
    'prepared','boot','attachedN','online','offline','attachedC','start-C','h2-ths',
    'after-C-write','online','stop-C','offline','resumed','attachedR','start-R',
    'readback-R','continuation-R','online','offline','attachedC','stop-R-start-C',
    'readback-C-same-id','projections-C','h2-alipay','online','stop-final','offline',
    'closed','stop-trace','controller-stop','e48-cgroup-probe',
  ])
  const [begin,n,c,resume,r,end] = events
  const ledger = k11Identity().ledger
  assert.deepEqual(begin.summary,summary)
  assert.equal(begin.ledger,ledger)
  assert.equal(begin.kib,80856)
  assert.equal(begin.kib,summary.N.kib4 + summary.C.kib4 + summary.add.kib4)
  assert.equal(begin.kib,summary.R.kib4 + summary.C.kib4 + summary.save.kib4)
  assert(begin.freeBefore >= 112 * 2**20 && begin.freeBefore - begin.freeAfter >= begin.kib * 1024)
  const {pins} = resume
  assert.equal(pins.ledger,ledger)
  assert.equal(classify(pins,{target:null,candidate:pins.c,base:pins.r}),'interrupted')
  assert.deepEqual(resume,{state:'resumed',status:74,missingTarget:true,secondMove:false,
    pins,hash:sha(JSON.stringify(pins))})
  for (const [round,entry] of [n,c,r,end].entries()) {
    const role = 'NCRC'[round]
    assert.deepEqual(entry,{state:'attached',role,round,committed:round>=2,
      free:entry.free,tree:summary[role].hash})
    assert.equal(receipt.lifecycle[2*round].loaded.mountSource,'/root/tmp/target/backend/dist')
  }
  const free = [begin.freeBefore,begin.freeAfter,n.free,c.free,r.free,end.free]
  assert(free.every(v=>Number.isSafeInteger(v) && v > 16 * 2**20 && v <= 256 * 2**20))
  return { ...proxyResult, ledger, summary, fileBlocksKiB:begin.kib,
    freeBytesAtCheckpoints:free, interruptedExit:resume.status,
    rebootAfterPowerLoss:false, volume:'private tmpfs', production:false }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [,,work,pipe] = process.argv
  console.log(JSON.stringify(verifySlots(read(pipe),await reconcile(work)),null,2))
}
