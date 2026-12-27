// E48 实退驱动生成器：只在生成阶段读一次 B107 已审原补丁，把物理恢复块、
// beginReturnWindow 源码与同批 signal 私有闭包注入真实驱动；运行时不 eval 补丁，
// 运行时不引用 target（预算在生成期钉成常量），生成文本不再含原 NCRC 成功标签。
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { read } from '../integration/plan.mjs'
import { beginReturnWindow } from './return-window.mjs'

const PATCH_REL = '../release/bplus/return-n-isolated.patch'
const PATCH_PIN = '23f36b963705758d31964c8ed8e879731e688d7e845aa855b5baaf3e358de2c8'
const SOURCE_PIN = 'cdcda5181a370184b6f6bf0120f97c36b7d9ec97596cc46b7434585a44703158'
const FIRST_LINES = 447
const RANGES = [[15, 23], [39, 91], [94, 216], [231, 380], [423, 432]]
const BUDGET = { kib: 62264, consolidated: 575, retained: 43, moves: [575, 652, 618] }
const RESTORED = '/tmp/target/backend/dist'
const NL = String.fromCharCode(10)

const firstFileSource = (patch) => {
  assert.ok(Buffer.isBuffer(patch), 'PATCH_NOT_BUFFER')
  const added = patch.toString('utf8').split(NL).slice(3, 3 + FIRST_LINES)
  assert.equal(added.length, FIRST_LINES, 'FIRST_FILE_LINES')
  assert.ok(added.every((l) => l.startsWith('+')), 'FIRST_FILE_PLUS')
  const source = added.map((l) => l.slice(1)).join(NL) + NL
  assert.equal(createHash('sha256').update(source).digest('hex'), SOURCE_PIN, 'SOURCE_PIN')
  return source
}

const extract = (source) => {
  const lines = source.split(NL)
  assert.ok(lines.length >= 432, 'SOURCE_TOO_SHORT')
  const out = []
  for (const [a, b] of RANGES) {
    for (let i = a; i <= b; i += 1) out.push(lines[i - 1])
  }
  return out.map((l) => l.replace(/^(\s*)export(?:\s+|(?=\{))/, '$1'))
}

const once = (text, from, to) => {
  assert.equal(text.split(from).length - 1, 1, 'ANCHOR_NOT_UNIQUE: ' + from)
  return text.split(from).join(to)
}

const after = (text, anchor, lines) => once(text, anchor, anchor + NL + lines.join(NL))

export function withReturnDriver(text, budget) {
  assert.equal(typeof text, 'string')
  assert.deepEqual(budget, BUDGET, 'RETURN_BUDGET')
  const patch = read(fileURLToPath(new URL(PATCH_REL, import.meta.url)), PATCH_PIN)
  const body = extract(firstFileSource(patch))
  assert.ok(body.some((l) => /SIGNAL_SOURCES\.includes/.test(l)), 'SIGNAL_SOURCES_USE')
  assert.ok(body.every((l) => !/^\s*(?:const|let|var)\s+SIGNAL_SOURCES\s*=/.test(l)), 'SIGNAL_SOURCES_DEFINED')
  const block = [
    "const here = (await import('node:url')).fileURLToPath(import.meta.url), staged = '/work/e48-tools/e48-control-k11.mjs'",
    'assert.equal(here, staged)',
    "const shared = await import('./slots.mjs')",
    "const { compact, digest, direction, inventory, phase } = await import('./compact.mjs')",
    "const SIGNAL_SOURCES = Object.freeze(['e48-return-window'])",
    ...body,
    "const digestOf = (v) => createHash('sha256').update(JSON.stringify(v)).digest('hex')",
    beginReturnWindow.toString(),
    "const assertReviewContract = (review, id) => {",
    "  assert.ok(review && typeof review === 'object', 'REVIEW_MISSING')",
    "  assert.equal(review.id, review.reviewId, 'REVIEW_ID')",
    "  assert.equal(review.reviewId, id, 'REVIEW_ID')",
    "  assert.equal(review.http, 200, 'REVIEW_HTTP')",
    "  assert.equal(review.userId, 'default', 'REVIEW_USER')",
    "  assert.equal(review.status, 'completed', 'REVIEW_STATUS')",
    "  assert.equal(review.operationStatus, 'completed', 'REVIEW_OPERATION_STATUS')",
    "  assert.equal(review.operationId, 'op-' + id, 'REVIEW_OPERATION_ID')",
    "  assert.equal(review.reportReviewId, id, 'REVIEW_REPORT_ID')",
    "  assert.equal(review.hasOneClickWorkflow, true, 'REVIEW_WORKFLOW')",
    '  return review',
    '}',
    'const bindReturnSignal = (evidence, nStart, effectDigest) => {',
    "  assert.ok(evidence && evidence.schema === 'e48.return-window.evidence.v1', 'NO_EVIDENCE')",
    "  assert.equal(evidence.observer.beforeDigest, evidence.observer.afterDigest, 'WINDOW_DRIFT')",
    "  assert.equal(evidence.observer.ledgerEvents, 0, 'LEDGER_EVENTS')",
    "  assert.deepEqual(evidence.ledger0, evidence.ledger, 'LEDGER_ANCHOR')",
    "  assert.deepEqual(evidence.report.nCommandIds, evidence.nCommandIds, 'COMMAND_CHAIN')",
    "  assert.equal(evidence.report.ledgerDigest, evidence.ledger.digest, 'LEDGER_CHAIN')",
    "  assert.equal(evidence.controllerPid, receipt.boot.controllerPid, 'CONTROLLER_CHAIN')",
    "  assert.ok(Array.isArray(evidence.nCommandIds) && evidence.nCommandIds.length === 2, 'NO_LEG1')",
    "  assert.equal(nStart.writerLock.present, true, 'NO_WRITER_LOCK')",
    "  assert.equal(nStart.writerLock.pid, nStart.pid, 'WRITER_PID')",
    '  const effects = evidence.probes.backend + evidence.probes.ports + evidence.probes.lifecycle',
    "  assert.equal(effects, 0, 'EXTERNAL_EFFECTS')",
    '  const peak = 1 + evidence.probes.writers',
    "  assert.equal(peak, 1, 'DUAL_WRITER')",
    '  const signal = {',
    '    source: SIGNAL_SOURCES[0],',
    '    proof: {',
    '      effects: digestOf([evidence.probes, evidence.observer.beforeDigest,',
    '        evidence.observer.afterDigest, effectDigest]),',
    '      failure: digestOf([evidence.report.requestId, evidence.report.commandId]),',
    '      writer: digestOf([evidence.nCommandIds, evidence.controllerPid]),',
    '      ledger: evidence.ledger.digest,',
    '      version: evidence.report.loadedDigest,',
    '    },',
    '    writer: {',
    '      holder: digestOf([nStart.pid, nStart.writerLock.nonce]),',
    '      exit: digestOf([evidence.ledger0.digest, evidence.observer.afterDigest]),',
    '      peakWriters: peak,',
    '    },',
    '    externalEffects: effects,',
    "    outcome: 'no-write',",
    '  }',
    "  assert.equal(SIGNAL_SOURCES.length, 1, 'SIGNAL_SOURCES')",
    '  signal[BOUND] = true',
    '  return signal',
    '}',
  ]
  let out = text
  out = after(out, 'let earlyPrior = null', [
    'let returnWindowClose = null',
    'let returnBefore = null',
    'let restoredConsumed = 0',
  ])
  out = after(out, 'async function diagnose() {', block)
  out = once(out, 'function mountDist(version) {', 'function mountDist(version, restored = null) {')
  out = once(out, 'const dir = attachSlot(version, wrote)',
    'const dir = restored === null ? attachSlot(version, wrote) : (' +
    "assert.equal(version, 'N', 'RESTORED_ONLY_N'), " +
    "assert.equal(wrote, false, 'RESTORED_NO_WRITE'), " +
    "assert.equal(restored, '" + RESTORED + "', 'RESTORED_ROOT'), " +
    "assert.equal(mounted, null, 'RESTORED_UNMOUNTED'), " +
    'restoredConsumed += 1, ' +
    "assert.equal(restoredConsumed, 1, 'RESTORED_ONCE'), restored)")
  out = once(out, 'async function startVersion(cookie, version, leg) {',
    'async function startVersion(cookie, version, leg, restored = null) {')
  out = once(out, 'const loaded = mountDist(version)', 'const loaded = mountDist(version, restored)')
  out = once(out, "const receipt = { lifecycle: [], phase: 'e48-b107-control-ncrc', startedAt: mark(), checks: [], findings: [], segments: [] }",
    "const receipt = { lifecycle: [], phase: 'e48-return-n', startedAt: mark(), checks: [], findings: [], segments: [] }")
  out = after(out, "await web.online('N')", [
    "    assertReviewContract(history[0], 'buy')",
    "    assertReviewContract(history[1], 'vol')",
  ])
  out = once(out, "    const nStop = await stopVersion(cookie, 'N-before-C')",
    '    const returnT0 = mark()' + NL +
    "    assert.equal(effects(), nBefore, 'EFFECTS_BEFORE_STOP')" + NL +
    "    const nStop = await stopVersion(cookie, 'N-before-C')")
  out = after(out, 'earlyPrior = { nStart: nStart, nStop: nStop }', [
    '    returnBefore = { effects: nBefore, buy: history[0], vol: history[1] }',
    '    returnWindowClose = await beginReturnWindow(nStart, nStop, receipt.boot.controllerPid)',
    "    assert.equal(typeof returnWindowClose, 'function', 'NO_WINDOW')",
  ])
  out = after(out, "console.log('E48_PRESTART ' + JSON.stringify(report))", [
    '        if (returnWindowClose) {',
    '          const evidence = await returnWindowClose(prior, loaded, command, done.body)',
    '          const owner = [fs.statSync(APP_DIST).dev, fs.statSync(APP_DIST).ino]',
    "          assert.deepEqual(owner, mounted, 'C_MOUNT_OWNER')",
    "          assert.equal(layerDigest(APP_DIST).digest, loaded.digest, 'C_MOUNT_DIGEST')",
    '          umount(APP_DIST)',
    '          mounted = null',
    "          return { version: 'C', loaded: loaded, failed: true, status: 'failed',",
    '            commandId: command.body.commandId, evidence: evidence,',
    '            request: { command: command, done: done.body }, transitions: [] }',
    '        }',
  ])
  const lines = out.split(NL)
  const cLine = "const cStart = await startVersion(cookie, 'C', 'N-before-C')"
  const tLine = 'receipt.timings = { startC: cStart.transitions'
  const iC = lines.findIndex((l) => l.trim() === cLine)
  const iT = lines.findIndex((l) => l.trim().startsWith(tLine))
  assert.equal(lines.filter((l) => l.trim() === cLine).length, 1, 'C_START_ANCHOR')
  assert.equal(lines.filter((l) => l.trim().startsWith(tLine)).length, 1, 'TIMINGS_ANCHOR')
  assert.ok(iC >= 0 && iT > iC, 'SEGMENT_ORDER')
  const segment = [
    '    receipt.lifecycle.push(cStart)',
    "    assert.equal(cStart.failed, true, 'NOT_A_C_FAILURE')",
    "    assert.equal(cStart.status, 'failed', 'NOT_A_C_FAILURE')",
    '    const evidence = cStart.evidence',
    "    assert.equal(evidence.report.commandId, cStart.commandId, 'COMMAND_ID')",
    "    assert.deepEqual(evidence.nCommandIds, [nStart.commandId, nStop.commandId], 'LEG_IDS')",
    "    assert.deepEqual(evidence.ledger0, evidence.ledger, 'LEDGER_ANCHOR')",
    "    assert.equal(evidence.observer.ledgerEvents, 0, 'LEDGER_EVENTS')",
    '    const effectsTicket = effects()',
    "    assert.equal(effectsTicket, nBefore, 'EFFECTS_BEFORE_TICKET')",
    '    const world = stagedWorld()',
    '    const prepared = await livePrepared(world)',
    '    const manifest = { budget: ' + JSON.stringify(BUDGET) + ', kib: ' + BUDGET.kib + ' }',
    '    const signal = bindReturnSignal(evidence, nStart, digestOf([nBefore, effectsTicket]))',
    '    const ticket = returnTicket(world, { manifest: manifest, prepared: prepared, signal: signal })',
    '    const first = returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket })',
    "    assert.equal(first.moved, 575, 'MOVED')",
    "    assert.equal(first.preimage, first.postimage, 'PREIMAGE')",
    "    assert.equal(first.restored, true, 'FIRST_RESTORED')",
    '    const again = returnToN(world, { manifest: manifest, prepared: prepared, signal: signal, ticket: ticket })',
    "    assert.equal(again.moved, 0, 'NOT_IDEMPOTENT')",
    "    assert.equal(again.restored, first.restored, 'RESTORED')",
    "    assert.deepEqual(stoppedLedger(), evidence.ledger, 'LEDGER_BEFORE_N')",
    "    const nAgain = await startVersion(cookie, 'N', 'C-failed-return-N', world.active + '/backend/dist')",
    '    backendUp = true',
    '    receipt.lifecycle.push(nAgain)',
    "    assert.ok(Number.isSafeInteger(nAgain.pid) && nAgain.pid > 0, 'N_PID')",
    "    assert.ok(nAgain.writerLock && typeof nAgain.writerLock.nonce === 'string' &&",
    "      nAgain.writerLock.nonce.trim().length > 0, 'N_NONCE')",
    "    assert.equal(nAgain.writerLock.pid, nAgain.pid, 'N_WRITER_PID')",
    "    assert.equal(nAgain.gate.busy, true, 'N_GATE')",
    "    assert.notEqual(nAgain.pid, nStart.pid, 'PID_REPLAY')",
    "    assert.notEqual(nAgain.writerLock.nonce, nStart.writerLock.nonce, 'NONCE_REPLAY')",
    "    assert.equal(nAgain.loaded.digest, nStart.loaded.digest, 'N_DIGEST')",
    "    await web.online('N')",
    '    const returnAfter = {',
    '      effects: effects(),',
    "      buy: assertReviewContract(await readReview(BACKEND, 'buy'), 'buy'),",
    "      vol: assertReviewContract(await readReview(BACKEND, 'vol'), 'vol'),",
    '    }',
    "    assert.deepEqual(returnAfter, returnBefore, 'REVIEW_DRIFT')",
    '    const returnElapsed = mark() - returnT0',
    "    assert.ok(returnElapsed <= 300000, 'ELAPSED')",
    '    receipt.returnN = { evidence: evidence, ticket: ticket, moved: first.moved,',
    '      batch: first.batch, preimage: first.preimage, postimage: first.postimage,',
    '      restored: first.restored, againRestored: again.restored, againMoved: again.moved,',
    '      before: returnBefore, after: returnAfter, elapsed: returnElapsed }',
  ]
  out = [...lines.slice(0, iC + 1), ...segment, ...lines.slice(iT + 1)].join(NL)
  out = once(out, '  } finally {' + NL + '    if (backendUp && cookie) {',
    '  } finally {' + NL +
    '    if (returnWindowClose) await returnWindowClose.cancel()' + NL +
    '    if (backendUp && cookie) {')
  out = once(out, "const finalStop = await stopVersion(cookie, 'C-final')",
    "const finalStop = await stopVersion(cookie, 'N-final')")
  out = once(out,
    "  need('N/C/R/C handoffs', receipt.lifecycle.map(s => s.version ?? s.label).join(',') ===" + NL +
    "    'N,N-before-C,C,C-before-R,R,R-before-C,C,C-final')",
    "  need('N/C-failed/N handoffs', receipt.lifecycle.map(s => s.version ?? s.label).join(',') ===" + NL +
    "    'N,N-before-C,C,N,N-final')" + NL +
    "  need('return-n unique ids', receipt.lifecycle.length === 5 &&" + NL +
    "    receipt.lifecycle.every(s => typeof s.commandId === 'string' && s.commandId.length > 0) &&" + NL +
    "    new Set(receipt.lifecycle.map(s => s.commandId)).size === 5)" + NL +
    "  need('return-n failed position', receipt.lifecycle[2].failed === true &&" + NL +
    "    receipt.lifecycle[2].status === 'failed')")
  out = once(out, "console.log('E48_B107_CONTROL ' + JSON.stringify(receipt))",
    "console.log('E48_RETURN_N ' + JSON.stringify(receipt))")
  return out
}
