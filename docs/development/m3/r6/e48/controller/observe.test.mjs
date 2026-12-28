import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { candidateIdentity } from '../release/candidate-review.mjs'
import { verifyContinuation } from './continuation-audit.mjs'
import { controlManifest } from './verify.mjs'
import { HISTORY_GUARD_MARK, guardClock, historyGuard, historyGuardUpdates, switchClock, withClock } from './observe.mjs'
import { read } from '../integration/plan.mjs'

const saved = JSON.parse(readFileSync(new URL('observed-result.json',import.meta.url)))
const current = JSON.parse(readFileSync(new URL('observed-60.json',import.meta.url)))
const check = data => verifyContinuation(data,'C48')

test('controller uses the exact candidate budget, layer and prior ledger', () => {
  const a = controlManifest('C48'), b = controlManifest('C60')
  assert.throws(()=>controlManifest('C61'), /unknown controller candidate/)
  for (const key of ['N','R','ledgerBefore']) assert.deepEqual(a[key],b[key])
  assert.notEqual(a.C.digest,b.C.digest)
  assert.notEqual(a.contract.rows.sha256,b.contract.rows.sha256)
  assert.deepEqual([a.contract.rows.bytes,b.contract.rows.bytes],[1114787,1114796])
  assert.deepEqual([a.changes.length,b.changes.length],[5,15])
  assert.deepEqual(b.budget,{kib:62000,consolidated:579,retained:43,moves:[579,656,622]})
})

test('clock preserves a partial observation and has no synthetic completion', () => {
  const out = []
  const clock = switchClock(s=>out.push(JSON.parse(s.slice('E48_OBSERVATION '.length))))
  clock('N-before-C','stop-request',{pid:2})
  clock('N-before-C','stop-reply',{http:409})
  assert.deepEqual(out.map(o=>[o.seq,o.event]),[[1,'stop-request'],[2,'stop-reply']])
  assert(BigInt(out[1].ns) >= BigInt(out[0].ns))
  assert.throws(()=>withClock('',''),/preimage/)
})

test('archived controller diagnostic is not switch or business acceptance', () => {
  assert.equal(saved.profile,'C48')
  const {inflight} = saved.manual
  assert.equal(inflight.ledger,candidateIdentity().contract.rows.sha256)
  assert.equal(inflight.checks,54)
  assert.equal(inflight.fullSwitchDrills,0)
  assert.equal(saved.positiveWorkflowAcceptance,false)
  assert.equal(saved.production,false)
  assert.deepEqual(saved.receipts,['blocked','blocked'])
  assert.deepEqual(saved.observed.legs.map(x=>x.leg),['N-before-C','C-before-R','R-before-C'])
  assert.equal(saved.observed.samples,38)
  for(const leg of saved.observed.legs)
    assert(leg.requestToVacantMs <= leg.requestToMountMs && leg.requestToMountMs < leg.requestToWriterCheckMs)
})

test('C60 archive is a distinct isolated handoff with one synthetic commit', () => {
  assert.equal(current.profile,'C60')
  assert.notEqual(current.manual.inflight.raw,saved.manual.inflight.raw)
  assert.equal(current.manual.inflight.ledger,controlManifest('C60').contract.rows.sha256)
  assert.equal(current.manual.commits,1)
  assert.equal(current.manual.inflight.checks,54)
  assert.equal(current.manual.inflight.fullSwitchDrills,0)
  assert.equal(current.observed.samples,38)
  assert(current.syntheticOnly && !current.production && !current.positiveWorkflowAcceptance)
})

if (process.env.E48_CONTROL_PIPE_C60) {
  const data = read(process.env.E48_CONTROL_PIPE_C60, current.manual.inflight.raw)
  test('C60 replay requires both verified layers and the complete build receipt', () => {
    assert.deepEqual(verifyContinuation(data,'C60'),current)
    assert.throws(()=>verifyContinuation(data,'C48'))
    const rows = data.toString().split('\n')
    for (const prefix of ['E48_C60_COMPILED ','E48_G6_LEDGER_PRIOR ','{"label":"c60-runtime",',
      '{"label":"c60-input",','E48_C60_CONTROL ','E48_OBSERVATION ']) {
      const i = rows.findIndex(x=>x.startsWith(prefix))
      assert(i>=0,prefix)
      assert.throws(()=>verifyContinuation(rows.toSpliced(i,1).join('\n'),'C60'))
    }
    const altered = data.toString().replace(current.manual.inflight.ledger,saved.manual.inflight.ledger)
    assert.throws(()=>verifyContinuation(altered,'C60'))
  })
}

if (process.env.E48_CONTROL_PIPE) {
  const b = read(process.env.E48_CONTROL_PIPE, saved.manual.inflight.raw)
  test('reconcile all events with the original commands and ledger', () => {
    assert.deepEqual(check(b),saved)
    assert.throws(()=>verifyContinuation(b))
    assert.throws(()=>verifyContinuation(b,'C60'))
    assert.throws(()=>verifyContinuation(b.toString().replaceAll('C48','C60').replaceAll('c48','c60'),'C60'))
  })
  test('reject missing, changed, delayed or wrongly attributed evidence', () => {
    const lines = b.toString().split('\n')
    const prefix = 'E48_OBSERVATION '
    const at = event => lines.findIndex(s=>s.startsWith(prefix) && JSON.parse(s.slice(prefix.length)).event===event)
    for(const [event,mutate] of [
      ['stop-reply',x=>x.evidence.id='other'], ['writer-checked',x=>x.evidence.pid++],
      ['wire-checked',x=>x.ns='1'], ['mounted',x=>x.evidence.digest='0'.repeat(64)],
      ['listener-sample',x=>x.evidence.pending++], ['drain-checked',x=>x.leg='R-before-C'],
      ['stop-request',x=>x.seq++], ['ledger-idle',x=>x.ns='NaN'],
    ]) {
      const i = at(event)
      const eventData = JSON.parse(lines[i].slice(prefix.length))
      mutate(eventData)
      assert.throws(()=>check(lines.with(i,prefix+JSON.stringify(eventData)).join('\n')))
    }
    const start = at('mount-request'), ack = at('wire-checked')
    assert.throws(()=>check(lines.toSpliced(ack,1).join('\n')))
    assert.throws(()=>check(lines.toSpliced(ack,0,lines[ack]).join('\n')))
    assert.throws(()=>check(lines.toSpliced(start,2,lines[start+1],lines[start]).join('\n')))
    assert.throws(()=>check(lines.filter(l=>!l.startsWith('E48_C48_COMPILED ')).join('\n')))
  })
}
// 首次 C 接管前双路历史保全：正反例都实际运行内嵌体，不另造验证框架。
const guardRow = (id, extra) => Object.assign({
  http: 200, id, reviewId: id, reportReviewId: id, userId: 'default',
  operationId: 'op-' + id, status: 'completed', operationStatus: 'completed',
  hasOneClickWorkflow: true, error: null }, extra || {})
const guardHistory = () => [guardRow('buy'), guardRow('vol')]
const guardEnv = over => {
  const calls = []
  const state = { n: 0 }
  const env = {
    calls,
    lines: [],
    readReview: async (backend, id) => {
      calls.push([backend, id])
      return over && over.rows ? over.rows(id) : guardRow(id)
    },
    effects: () => (over && over.effects ? over.effects(state) : state),
    history: over && over.history ? over.history : guardHistory(),
  }
  env.emit = guardClock(line => env.lines.push(JSON.parse(line.slice('E48_HISTORY_GUARD '.length))))
  return env
}

test('history guard: normal reads buy then vol, matches N object by object, effects unchanged', async () => {
  const env = guardEnv()
  await historyGuard('normal', env.readReview, 'BACKEND', env.effects, env.history, env.emit, null)
  assert.deepEqual(env.calls, [['BACKEND', 'buy'], ['BACKEND', 'vol']])
  assert.deepEqual(env.lines.map(row => [row.mode, row.phase]),
    [['normal', 'route-readback'], ['normal', 'route-readback'], ['normal', 'group-review']])
  assert.deepEqual(Object.keys(env.lines[0]).sort(), ['mode', 'ns', 'phase'])
  for (const row of env.lines) assert.match(row.ns, /^[1-9]\d{0,19}$/)
})

test('history guard: same error, route switch, missing item, drift and effect change are refused', async () => {
  for (const over of [
    { rows: id => guardRow(id, { error: 'boom' }) },
    { rows: id => guardRow(id === 'buy' ? 'vol' : 'buy') },
    { rows: id => (id === 'vol' ? undefined : guardRow(id)) },
    { rows: id => guardRow(id, { http: 500 }) },
    { rows: id => guardRow(id, { operationId: 'op-other' }) },
    { rows: id => guardRow(id, { hasOneClickWorkflow: false }) },
    { history: [guardRow('buy'), guardRow('vol', { userId: 'other' })] },
    { history: [guardRow('vol'), guardRow('buy')] },
  ]) {
    const env = guardEnv(over)
    await assert.rejects(() => historyGuard('normal', env.readReview, 'BACKEND', env.effects, env.history, env.emit, null))
  }
  let flipped = false
  const changed = guardEnv({ effects: () => { const value = { n: flipped ? 1 : 0 }; flipped = true; return value } })
  await assert.rejects(() => historyGuard('normal', changed.readReview, 'BACKEND', changed.effects, changed.history, changed.emit, null),
    /HISTORY_EFFECT_CHANGED/)
})

test('history guard: return branch reads nothing and uses the verified returnAfter rows', async () => {
  const env = guardEnv()
  await historyGuard('return', env.readReview, 'BACKEND', env.effects, env.history, env.emit,
    { buy: guardRow('buy'), vol: guardRow('vol') })
  assert.deepEqual(env.calls, [])
  assert.deepEqual(env.lines.map(row => [row.mode, row.phase]), [['return', 'group-review']])
  const bad = guardEnv()
  await assert.rejects(() => historyGuard('return', bad.readReview, 'BACKEND', bad.effects, bad.history, bad.emit,
    { buy: guardRow('buy'), vol: guardRow('vol', { status: 'failed' }) }), /HISTORY_STATUS/)
})

const guardNormalText = [
  'async function drive(cookie, world, manifest, prepared, signal) {',
  "  await web.online('N')",
  "  const nStop = await stopVersion(cookie, 'N-before-C')",
  "  const cStart = await startVersion(cookie, 'C', 'N-before-C')",
  "  await readReceiptHistory('C1',cStart.pid)",
  '  return null',
  '}',
  ''
].join('\n')
const guardBuyLine = "        buy: assertReviewContract(await readReview(BACKEND, 'buy'), 'buy'),"
const guardVolLine = "        vol: assertReviewContract(await readReview(BACKEND, 'vol'), 'vol'),"
const guardReturnText = [
  'async function drive(cookie, world, manifest, prepared, signal) {',
  "  await web.online('N')",
  "  const nStop = await stopVersion(cookie, 'N-before-C')",
  "  const cStart = await startVersion(cookie, 'C', 'N-before-C')",
  "  const ticket = returnTicket(world, { manifest: manifest, prepared: prepared, signal: signal })",
  '      const returnAfter = {',
  guardBuyLine,
  guardVolLine,
  '      }',
  "  assert.deepEqual(returnAfter, returnBefore, 'REVIEW_DRIFT')",
  '  return ticket',
  '}',
  ''
].join('\n')

test('history guard wiring: unique whole-line anchors, comment, duplicate, missing, order and re-entry are refused', () => {
  const normal = historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(guardNormalText) })['e48-control-k11.mjs'].toString()
  assert(normal.includes('// ' + HISTORY_GUARD_MARK))
  assert(normal.includes("e48Guard('normal', 'stop-before')"))
  assert(normal.includes("e48Guard('normal', 'stop-after')"))
  assert(normal.includes("e48Guard('normal', 'handoff-before')"))
  assert(normal.includes("await e48HistoryGuard('normal', readReview, BACKEND, effects, history, e48Guard, null)"))
  assert(normal.indexOf('stop-before') < normal.indexOf("const nStop = await stopVersion(cookie, 'N-before-C')"))
  assert(normal.indexOf("const nStop = await stopVersion(cookie, 'N-before-C')") < normal.indexOf('stop-after'))
  assert(normal.indexOf('handoff-before') < normal.indexOf("await readReceiptHistory('C1',cStart.pid)"))
  const ret = historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(guardReturnText) })['e48-control-k11.mjs'].toString()
  assert(ret.includes("e48Guard('return', 'return-decision')"))
  assert(ret.includes("await e48HistoryGuard('return', readReview, BACKEND, effects, history, e48Guard, returnAfter)"))
  assert(!ret.includes('readReceiptHistory'))
  assert.throws(() => historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(normal) }), /HISTORY_GUARD_REENTRY/)
  const commented = guardNormalText.replace("  const nStop = await stopVersion(cookie, 'N-before-C')",
    "  // const nStop = await stopVersion(cookie, 'N-before-C')")
  assert.throws(() => historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(commented) }), /HISTORY_GUARD_ANCHOR/)
  assert.throws(() => historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(guardNormalText + guardNormalText) }),
    /HISTORY_GUARD_ANCHOR/)
  const missing = guardNormalText.replace("  await readReceiptHistory('C1',cStart.pid)" + '\n', '')
  assert.throws(() => historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(missing) }), /HISTORY_GUARD_BRANCH/)
  const swapped = [
    'async function drive(cookie, world, manifest, prepared, signal) {',
    "  const cStart = await startVersion(cookie, 'C', 'N-before-C')",
    "  const nStop = await stopVersion(cookie, 'N-before-C')",
    "  await readReceiptHistory('C1',cStart.pid)",
    '  return null',
    '}',
    ''
  ].join('\n')
  assert.throws(() => historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(swapped) }), /HISTORY_GUARD_ORDER/)
  assert.throws(() => historyGuardUpdates({}), /HISTORY_GUARD_ITEM/)
})

const NL = String.fromCharCode(10)

// 实际执行生成的 return 片段：驱动桩只提供片段自身引用的名字，不替换任何被保护语句。
const runReturnFragment = async over => {
  const text = historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(guardReturnText) })['e48-control-k11.mjs'].toString()
  const log = []
  const note = (kind, value) => { log.push([kind, value]) }
  const env = {
    assert,
    console: { log: line => note('emit', JSON.parse(line.slice('E48_HISTORY_GUARD '.length)).phase) },
    cookie: {}, world: {}, manifest: {}, prepared: {}, signal: {},
    BACKEND: 'BACKEND',
    web: { online: async name => { note('online', name) } },
    stopVersion: async (cookie, label) => { note('stop', label); return { pid: 1 } },
    startVersion: async (cookie, label) => { note('start', label); return { pid: 2 } },
    returnTicket: () => { note('ticket'); return { ticket: true } },
    readReview: async (backend, id) => { note('read', id); return over && over.rows ? over.rows(id) : guardRow(id) },
    assertReviewContract: (row, id) => { note('contract', id); return over && over.contract ? over.contract(row, id) : row },
    effects: () => (over && over.effects ? over.effects() : { n: 0 }),
    history: over && over.history ? over.history : guardHistory(),
    returnBefore: { buy: guardRow('buy'), vol: guardRow('vol') },
  }
  const names = Object.keys(env)
  const factory = new Function(...names, text + NL + 'return drive(cookie, world, manifest, prepared, signal)')
  try {
    return { log, ticket: await factory(...names.map(name => env[name])), error: null }
  } catch (error) {
    return { log, ticket: null, error }
  }
}

test('return wiring: each existing GET expression is wrapped once and the normal branch is untouched', () => {
  const ret = historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(guardReturnText) })['e48-control-k11.mjs'].toString()
  const buyWrapped = "buy: await e48RouteReadback(e48Guard, async () => assertReviewContract(await readReview(BACKEND, 'buy'), 'buy')),"
  const volWrapped = "vol: await e48RouteReadback(e48Guard, async () => assertReviewContract(await readReview(BACKEND, 'vol'), 'vol')),"
  assert.equal(ret.split(buyWrapped).length - 1, 1)
  assert.equal(ret.split(volWrapped).length - 1, 1)
  assert(ret.indexOf('return-decision') < ret.indexOf(buyWrapped))
  assert(ret.indexOf(volWrapped) < ret.indexOf("assert.deepEqual(returnAfter, returnBefore, 'REVIEW_DRIFT')"))
  const normal = historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(guardNormalText) })['e48-control-k11.mjs'].toString()
  assert(!normal.includes('e48RouteReadback'))
})

test('return wiring: missing, duplicated, commented or misordered route anchors are refused', () => {
  const run = text => historyGuardUpdates({ 'e48-control-k11.mjs': Buffer.from(text) })
  assert.throws(() => run(guardReturnText.split(guardBuyLine + NL).join('')), /HISTORY_GUARD_ANCHOR/)
  assert.throws(() => run(guardReturnText.split(guardVolLine + NL).join('')), /HISTORY_GUARD_ANCHOR/)
  assert.throws(() => run(guardReturnText.split(guardBuyLine).join(guardBuyLine + NL + guardBuyLine)), /HISTORY_GUARD_ANCHOR/)
  assert.throws(() => run(guardReturnText.split(guardVolLine).join(guardVolLine + NL + guardVolLine)), /HISTORY_GUARD_ANCHOR/)
  assert.throws(() => run(guardReturnText.split(guardBuyLine).join('        // ' + guardBuyLine.trim())), /HISTORY_GUARD_ANCHOR/)
  assert.throws(() => run(guardReturnText.split(guardVolLine).join('        // ' + guardVolLine.trim())), /HISTORY_GUARD_ANCHOR/)
  const swapped = guardReturnText.split(guardBuyLine).join('@@VOL@@')
    .split(guardVolLine).join(guardBuyLine).split('@@VOL@@').join(guardVolLine)
  assert.throws(() => run(swapped), /HISTORY_GUARD_ORDER/)
  const late = [
    'async function drive(cookie, world, manifest, prepared, signal) {',
    "  await web.online('N')",
    "  const nStop = await stopVersion(cookie, 'N-before-C')",
    "  const cStart = await startVersion(cookie, 'C', 'N-before-C')",
    "  const ticket = returnTicket(world, { manifest: manifest, prepared: prepared, signal: signal })",
    "  assert.deepEqual(returnAfter, returnBefore, 'REVIEW_DRIFT')",
    '      const returnAfter = {',
    guardBuyLine,
    guardVolLine,
    '      }',
    '  return ticket',
    '}',
    ''
  ].join(NL)
  assert.throws(() => run(late), /HISTORY_GUARD_ORDER/)
})

test('return fragment runs for real: reads and events alternate, exactly two reads, group review kept', async () => {
  const run = await runReturnFragment()
  assert.equal(run.error, null)
  assert.deepEqual(run.log, [
    ['online', 'N'],
    ['emit', 'stop-before'],
    ['stop', 'N-before-C'],
    ['emit', 'stop-after'],
    ['emit', 'handoff-before'],
    ['start', 'C'],
    ['emit', 'return-decision'],
    ['ticket', undefined],
    ['read', 'buy'],
    ['contract', 'buy'],
    ['emit', 'route-readback'],
    ['read', 'vol'],
    ['contract', 'vol'],
    ['emit', 'route-readback'],
    ['emit', 'group-review'],
  ])
  assert.equal(run.log.filter(row => row[0] === 'read').length, 2)
  assert.deepEqual(run.ticket, { ticket: true })
})

test('return fragment: a failing route emits no later event and adds no read', async () => {
  const buyFail = await runReturnFragment({
    contract: (row, id) => { if (id === 'buy') throw new Error('ROUTE_BUY_FAIL'); return row },
  })
  assert.equal(buyFail.error && buyFail.error.message, 'ROUTE_BUY_FAIL')
  assert.deepEqual(buyFail.log.slice(-2), [['read', 'buy'], ['contract', 'buy']])
  assert(!buyFail.log.some(row => row[0] === 'emit' && row[1] === 'route-readback'))
  assert(!buyFail.log.some(row => row[0] === 'read' && row[1] === 'vol'))
  assert(!buyFail.log.some(row => row[0] === 'emit' && row[1] === 'group-review'))
  const volFail = await runReturnFragment({
    rows: id => { if (id === 'vol') throw new Error('ROUTE_VOL_FAIL'); return guardRow(id) },
  })
  assert.equal(volFail.error && volFail.error.message, 'ROUTE_VOL_FAIL')
  assert.deepEqual(volFail.log.slice(-1), [['read', 'vol']])
  assert.equal(volFail.log.filter(row => row[0] === 'emit' && row[1] === 'route-readback').length, 1)
  assert(!volFail.log.some(row => row[0] === 'emit' && row[1] === 'group-review'))
  assert.equal(volFail.log.filter(row => row[0] === 'read').length, 2)
})
