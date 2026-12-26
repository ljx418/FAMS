import assert from 'node:assert/strict'
import { stoppedLedger } from './stopped-ledger.mjs'
import { comparePrestart } from './compare-prestart.mjs'
import { stageStartFault } from './start-fault.mjs'
const LF = String.fromCharCode(10)
const Q = String.fromCharCode(39)
const q = (s) => s.split('~').join(Q)
const A1 = 'let wrote = false, mounted = null'
const A2 = q('const start = await postCommand(cookie,~backend~,' +
  '~restart~,key)')
const A3A = 'const done = await settle(cookie, command.body.commandId)'
const A3B = q('assert.equal(done.body.status, ~succeeded~,' +
  ' JSON.stringify(done.body))')
const A4 = 'receipt.lifecycle.push(nStop)'
const DRIVER = 'function applyPrestartDelta'
const MARK = 'earlyPrior'
export function withPrestartEvidence(source, fault = false) {
  assert.equal(typeof fault, 'boolean')
  assert.equal(typeof source, 'string')
  assert.ok(!source.includes(MARK))
  assert.equal(source.split(DRIVER).length - 1, 1)
  const lines = source.split(LF)
  const at = (s) => {
    const hits = []
    for (let i = 0; i < lines.length; i += 1) {
      if (lines[i].trim() === s) hits.push(i)
    }
    assert.equal(hits.length, 1)
    return hits[0]
  }
  const i1 = at(A1)
  const i2 = at(A2)
  const i4 = at(A4)
  const s = at('const command = await restartOnce(cookie,version)')
  const f1 = at('async function startVersion(cookie, version, leg) {')
  const f2 = at('async function stopVersion(cookie, label) {')
  const i3 = s + 3
  assert.ok(f1 < i3 && i3 + 1 < f2)
  assert.equal(lines[i3].trim(), A3A)
  assert.equal(lines[i3 + 1].trim(), A3B)
  const pairs = []
  for (let i = f1 + 1; i + 1 < f2; i += 1) {
    const hit = lines[i].trim() === A3A && lines[i + 1].trim() === A3B
    if (hit) pairs.push(i)
  }
  assert.deepEqual(pairs, [i3])
  assert.ok(i1 < i2 && i2 < i3 && i3 < i4)
  const b1 = ['let earlyPrior = null', stoppedLedger.toString(),
    comparePrestart.toString()]
  if (fault) b1.push('let startFaultRestore = null',
    stageStartFault.toString())
  const b2 = [q('assert.ok(earlyPrior && !earlyPrior.key)'),
    q('assert.ok(version === ~C~ && !wrote)'), 'earlyPrior.key = key',
    'earlyPrior.busyId = refused.body.commandId',
    'earlyPrior.ledger = stoppedLedger()']
  if (fault) b2.push('assert.equal(startFaultRestore, null)',
    'startFaultRestore = stageStartFault()')
  const b3 = [q('if (version === ~C~ && leg === ~N-before-C~) {'),
    '  const prior = earlyPrior', '  earlyPrior = null',
    q('  if (done.body.status === ~failed~) {'),
    '    const report = comparePrestart(prior, loaded, command,' +
      ' done.body, stoppedLedger())']
  if (fault) b3.push(
    q('    assert.equal(typeof startFaultRestore, ~function~)'),
    '    startFaultRestore()', '    startFaultRestore = null')
  b3.push(q('    console.log(~E48_PRESTART ~ + JSON.stringify(report))'))
  if (fault) b3.push(q('  } else {'),
    q('    throw new Error(~E48_START_FAULT_UNEXPECTED~)'), '  }', '}')
  else b3.push('  }', '}')
  const b4 = ['assert.equal(earlyPrior, null)',
    'earlyPrior = { nStart: nStart, nStop: nStop }']
  const out = lines.slice()
  out.splice(i4 + 1, 0, ...b4)
  out.splice(i3 + 1, 0, ...b3)
  out.splice(i2, 0, ...b2)
  out.splice(i1 + 1, 0, ...b1)
  return out.join(LF)
}
