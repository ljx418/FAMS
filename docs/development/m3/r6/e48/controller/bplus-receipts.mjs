import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'

// These functions are embedded only in the in-memory controller driver. Its
// isolation checks, empty mount and ordinary H2 seed all precede this fixture.
function fixture(kind) {
  return {
    id: 'history-bplus-' + kind,
    op: 'op-history-bplus-' + kind,
    body: { userId: 'default', sessionType: 'manual', triggerSource: 'user',
      portfolioChangedSinceLastCapture: false, idempotencyKey: 'key-history-bplus-' + kind },
  }
}

async function seedReceiptHistory() {
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(APP_DB, '/work/C/app/backend/prisma/dev.db')
  assert.equal(fs.statfsSync(APP_DB).type, TMPFS)
  assert.equal(backendProcesses().length, 0)
  assert.equal(writerRecord().present, false)
  const { prisma } = await import('/work/C/backend/src/db/prisma.js')
  const { hash } = await import('/work/C/backend/dist/platform/account-context/contracts.js')
  const { buildAlipayReviewReport, decideAlipayReviewBusiness } =
    await import('/work/C/backend/dist/services/review/reviewKernel.js')
  const completedAt = new Date('2025-01-01T01:00:00Z')
  const validUntil = '2025-01-02T01:00:00Z'
  assert(Date.parse(validUntil) < Date.now())
  const before = counts(APP_DB)
  try {
    for (const kind of ['saved','contradiction']) {
      const { id, op, body } = fixture(kind)
      const { userId, sessionType, triggerSource, portfolioChangedSinceLastCapture, idempotencyKey } = body
      const currentAdvice = { status: 'no_action', validUntil }
      const business = decideAlipayReviewBusiness({ adviceStatus: currentAdvice.status, draftCount: 0,
        completedAt: completedAt.toISOString(), validUntil, frozen: true })
      assert.equal(business.status,'completed')
      assert.equal(business.released,false)
      assert.equal(business.draftAvailability,'blocked_by_risk_freeze')
      const { report, dataQuality } = buildAlipayReviewReport({ context: { currentAdvice },
        business, preflight: {}, completedAt: completedAt.toISOString(), tradeDrafts: [] })
      if (kind === 'contradiction') dataQuality.explanation = { ...dataQuality.explanation, attempted: true }
      const input = { currentAdviceRequestHash: hash([userId, sessionType, triggerSource, portfolioChangedSinceLastCapture]),
        currentAdviceIdentity: hash(['synthetic-receipt', id]), currentAdviceEvidenceHash: hash(currentAdvice),
        sessionType, triggerSource, oneClickContext: { currentAdvice }, requireLlmSuccess: true }
      await prisma.operation.create({ data: {
        id: op, userId, type: 'daily_portfolio_review', idempotencyKey, createdBy: triggerSource,
        status: 'completed', progressPct: 100, completedAt, inputJson: JSON.stringify(input),
        resultJson: JSON.stringify({ reviewId: id, status: 'completed' }),
        dailyReviewRun: { create: { id, userId, sessionType, triggerSource, status: 'completed',
          generatedAt: completedAt, completedAt, reportJson: JSON.stringify(report),
          dataQualityJson: JSON.stringify(dataQuality) } },
      } })
    }
  } finally { await prisma.$disconnect() }
  assert.deepEqual(counts(APP_DB), { ...before, Operation: before.Operation + 2, DailyReviewRun: before.DailyReviewRun + 2 })
}

async function readReceiptHistory(leg, pid) {
  assert.equal(BACKEND, 'http://127.0.0.1:4000')
  assert.equal(writerRecord().record.pid,pid)
  const before = effects()
  const rows = []
  for (const path of ['alipay-one-click/run','alipay-research-workflow/run']) {
    for (const kind of ['saved','contradiction']) {
      const { body, id, op } = fixture(kind)
      const { status, json } = await http(BACKEND,'POST',P + path,body)
      assert.equal(json?.started,true)
      assert.equal(json.reused,true)
      assert.deepEqual([json.review?.id,json.review?.operationId,json.operation?.id],[id,op,op])
      const progress = json.operation.progressMessage
      if (leg === 'R' && kind === 'contradiction') {
        assert.equal(status,409)
        assert.equal(json.code,'CURRENT_ADVICE_REVIEW_READ_ONLY')
        assert.deepEqual(json.recorded,{ reviewStatus:'completed', operationStatus:'completed' })
        assert.deepEqual(Object.keys(json.review).sort(),['id','operationId'])
        assert.deepEqual(Object.keys(json.operation).sort(),['id','progressMessage'])
        assert.match(progress,/仅可查看原复盘.*不要重新提交/)
      } else {
        assert.equal(status,200)
        assert.equal(json.review.status,'completed')
        assert.equal(json.operation.status,'completed')
        if (leg === 'R') assert.match(progress,/复盘已记录，未请求解释，未交易.*不要重新提交/)
      }
      assert.equal(effects(),before)
      const changed = await http(BACKEND,'POST',P + path,{ ...body, portfolioChangedSinceLastCapture:true })
      assert.equal(changed.status,409)
      // R sends the typed one-click error. C maps it through the global 409 handler.
      const conflictCode = leg === 'R' ? 'daily_review_idempotency_key_conflict' : 'CONFLICT'
      assert.deepEqual(changed.json,{ success:false, code:conflictCode,
        message:'daily_review_idempotency_key_conflict', error:'daily_review_idempotency_key_conflict' })
      assert.equal(effects(),before)
      rows.push({ path, kind, id:json.review.id, operation:json.operation.id, reused:json.reused,
        status, code:json.code ?? null, conflict:changed.status, envelope:changed.json.code, cause:changed.json.message })
    }
  }
  assert.equal(writerRecord().record.pid,pid)
  console.log('E48_BPLUS_RECEIPTS ' + JSON.stringify({ leg, pid, before, after:effects(), rows }))
}

export function receiptDriver(input) {
  let source = input.toString()
  function after(anchor, call) {
    const parts = source.split(anchor)
    assert.equal(parts.length,2,'receipt probe anchor: ' + anchor)
    source = parts.join(anchor + '\n' + (call === 'seedReceiptHistory()' ? '  ' : '    ') + 'await ' + call)
  }
  after("const holdings = await seedHoldingsCaptures([holdId,holdId+'-next'])",'seedReceiptHistory()')
  after("need('C 启动恢复扫描回执存在', cStart.recovery.present === true && cStart.recovery.scansCompleted > 0, cStart.recovery)","readReceiptHistory('C1',cStart.pid)")
  after("await continueOnce('R',unacknowledged,afterCWrite)","readReceiptHistory('R',rStart.pid)")
  after("await continueOnce('C',unacknowledged,afterCWrite)","readReceiptHistory('C2',cStart2.pid)")
  source += '\n' + [fixture,seedReceiptHistory,readReceiptHistory].join('\n') + '\n'
  execFileSync(process.execPath,['--input-type=module','--check'],{input:source})
  return Buffer.from(source)
}

// Never accept the old 54 checks alone for the two history endpoints. Tie each
// receipt to its real server boot and to the surrounding journal in this pipe.
export function verifyReceiptHistory(bytes, lifecycle) {
  const prefix = 'E48_BPLUS_RECEIPTS '
  const order = [], observed = []
  let stable
  for (const line of bytes.toString().split(/\r?\n/)) {
    if (line.startsWith(prefix)) {
      const item = JSON.parse(line.slice(prefix.length))
      observed.push(item)
      order.push(item.leg)
    } else if (line.startsWith('{"phase":')) {
      const {phase} = JSON.parse(line)
      if (['start-C','h2-ths','start-R','readback-R','stop-R-start-C','readback-C-same-id'].includes(phase)) order.push(phase)
    } else if (line.startsWith('E48_ACK ')) {
      const event = JSON.parse(line.slice(8))
      if (event.point === 'committed') stable = event.after
    }
  }
  assert.deepEqual(order,['start-C','C1','h2-ths','start-R','R','readback-R','stop-R-start-C','C2','readback-C-same-id'])
  assert.match(stable,/^[0-9a-f]{64}$/)
  assert.notEqual(observed[0].before,stable)
  for (const [i, item] of observed.entries()) {
    assert.equal(item.pid,lifecycle[2 + i*2].pid)
    assert.match(item.before,/^[0-9a-f]{64}$/)
    assert.equal(item.after,item.before)
    if (i > 0) assert.equal(item.before,stable)
    const expected = []
    for (const path of ['alipay-one-click/run','alipay-research-workflow/run']) {
      for (const kind of ['saved','contradiction']) {
        const blocked = i === 1 && kind === 'contradiction'
        expected.push({ path, kind, id:'history-bplus-' + kind, operation:'op-history-bplus-' + kind,
          reused:true, status:blocked ? 409 : 200, code:blocked ? 'CURRENT_ADVICE_REVIEW_READ_ONLY' : null,
          conflict:409, envelope:i === 1 ? 'daily_review_idempotency_key_conflict' : 'CONFLICT',
          cause:'daily_review_idempotency_key_conflict' })
      }
    }
    assert.deepEqual(item.rows,expected)
  }
  return observed.map(item=>({leg:item.leg, same:item.rows.map(r=>r.status), changed:item.rows.map(r=>r.conflict)}))
}
