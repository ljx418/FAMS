// Attach to the two sealed, isolated Fastify journeys, after the existing B+ checks.
// No response data or fixture database is exported from the private tmpfs.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

const fixtures = {
  658: '3d4fc53087716531aef0dab946c08230caaaaf9080dd47ea99dc9cd2be7f20ba',
  359: '10d8b53206d2f6359f68364d05fbaf2ad6051b3506a772dcdadc25e1c8844bdd',
}

export function withOriginalReceipts(id, source) {
  assert.equal(createHash('sha256').update(source).digest('hex'), fixtures[id])
  const position = id === 658
  const replace = (anchor, value) => {
    assert.equal(source.split(anchor).length, 2, anchor)
    source = source.replace(anchor, () => value)
  }
  const register = position ? '  await app.register(positionRoutes,' : '  await app.register(dailyReviewRoutes,'
  replace(register, `
  ${position ? "await ensureTable('OperationTask')" : ''}
  const { operationRoutes } = await import('../dist/routes/operation.js')
  await app.register(operationRoutes, { prefix: '/api/v1/operations' })
  const sent: any[] = []
  const envelope = (res: any, path: string, payload?: unknown) => ({
    method: payload === undefined ? 'GET' : 'POST', path,
    status: res.statusCode, contentType: res.headers['content-type'],
    redirected: res.headers.location !== undefined, body: res.body,
    requestBody: payload === undefined ? undefined : JSON.stringify(payload),
  })
  const receipt = async (pin: any, stored: string) => {
    // Pin the published shape from storage, never by hashing the response under test.
    const { projectReviewReportForPublic } = await import('../dist/services/allocation/portfolioPublicProjection.js')
    const expected = projectReviewReportForPublic(JSON.parse(stored))
    assert.equal(expected.precisionRedacted, true)
    const reportSha256 = createHash('sha256').update(JSON.stringify(expected)).digest('hex')
    const owner = pin.continuity ?? pin
    owner.reportSha256 = reportSha256
    const replies: Record<string, any> = {}
    const base = '/api/v1/daily-reviews/' + pin.reviewId
    for (const [key, path] of Object.entries({
      detail: base, workflow: base + '/workflow', reportHtml: base + '/report.html',
      operation: '/api/v1/operations/' + pin.operationId,
    })) {
      const url = path + '?userId=default'
      replies[key] = envelope(await app!.inject({
        method: 'GET', url, remoteAddress:'127.0.0.1', headers:{origin:'http://localhost'},
      }), url)
    }
    const detail = JSON.parse(replies.detail.body)
    assert.equal(detail.reportJson, JSON.stringify(expected))
    assert.deepEqual(detail.report, JSON.parse(detail.reportJson))
    assert.equal(sent.length, 2)
    const fs = await import('node:fs')
    assert.equal(fs.statfsSync('/work').type, 0x01021994)
    fs.writeFileSync('/work/receipts-${id}.json', JSON.stringify({
      pin: {userId:'default', ...pin}, group: {...replies, first: sent[0], repeat: sent[1]},
    }), { flag:'wx', mode:0o600 })
  }
` + register)
  if (position) {
    const first = '  const response = await post(body)'
    replace(first, '  const requestSha256 = sha(JSON.stringify(body))\n' + first)
    const end = '  assert.equal(reused.reviewId, created.reviewId)'
    replace(end, end + `
  for (const result of [response, replay]) {
    sent.push(envelope(result, '/api/v1/positions/allocation-plan/default/review', body))
  }
  await receipt({account:'alipay', sessionType:'alipay_transition_analysis', requestSha256,
    reviewId:created.reviewId, operationId:created.operationId, ledgerDigest:evidence.ledgerDigest,
    stageId:'S1_CONSERVATIVE_REBUILD'}, run.reportJson)
`)
  } else {
    const call = '    const res=await raw(method,url,payload)'
    replace(call, call + `
    if (url === '/run' && (payload as any)?.idempotencyKey === 'joined-next')
      sent.push(envelope(res, prefix+url, payload))
`)
    const first = "  const next=await launch('joined-next')"
    replace(first, `  const requestSha256=hash(JSON.stringify({...request,confirmation,idempotencyKey:'joined-next'}))
` + first)
    const end = '  assert.equal(duplicate.operationId,next.operationId)'
    replace(end, end + `
  await receipt({account:'tonghuashun', sessionType:'manual', requestSha256,
    reviewId:next.reviewId, operationId:next.operationId, continuity:{
      auditDigest:later.report.volatilityAudit.digest,
      reviewBatches:[hxA,hxB], orderIds:['d-a-parent','d-b-child','d-b-parent'],
      fillIds:['t-a-buy','t-b-buy','t-b-sell'], historicalFees:1500, draftCount:1,
      historicalPairs:[{parent:'d-b-parent',child:'d-b-child',batch:hxB,filled:100}],
    }}, later.row.reportJson)
`)
  }
  return source
}
