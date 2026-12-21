// Run after the entire unchanged 074 suite, including the original uninstrumented timing.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'

export function withDetailChecks(suite) {
  assert.equal(createHash('sha256').update(suite).digest('hex'),
    'f9ab7b335b7d0bf99731a7c0caa66a017cb66c4c2166df8a02de9b30b1520b92')
  assert(suite.endsWith('  })\n}\n'))
  return suite.slice(0, -2) + `
  test('374 history GET projection keeps the full service contract and all integrity checks', async t => {
    const { alipayResearchWorkflowService: current } = await load('C', 'services/review/alipayResearchWorkflowService')
    const { alipayResearchWorkflowService: prior } = await load('N', 'services/review/alipayResearchWorkflowService')
    const path = '/alipay-comparison/runs/'
    const corrupt = [
      { id: 'bad-digest', reason: /comparison_payload_checksum_mismatch/ },
      { id: 'bad-source', reason: /comparison_payload_source_mismatch/ },
      { id: 'bad-owner', reason: /comparison_payload_identity_mismatch/ },
    ]
    for (const {id} of corrupt) {
      const saved = JSON.parse(comparison(4))
      if (id === 'bad-digest') saved.payload.sha256 = '0'.repeat(64)
      if (id === 'bad-source') saved.summary.sourceHash = '0'.repeat(64)
      await oldDb.operation.create({ data: { id, userId: id === 'bad-owner' ? 'other' : access.userId,
        type: 'alipay_portfolio_comparison_run', status: 'partial', resultJson: JSON.stringify(saved),
        requestedAt: new Date('2026-01-01'), completedAt: new Date('2026-01-01') } })
    }
    const before = await writes()
    for (const id of ['v3', 'v4']) {
      const full = await current.loadStudy(id)
      assert.deepEqual(full, await prior.loadStudy(id, access.userId))
      assert.equal(Object.keys(full.operation).length, 27)
      const { userId, status, resultJson } = full.operation
      const detail = await current.loadStudy(id, userId, 'detail')
      assert.deepEqual(detail, { ...full, operation: { id, userId, status, resultJson } })
      const response = await get(newApp, path + id)
      assert.equal(response.statusCode, 200)
      assert.equal(hash(response.json()), legacyDigests.get(path + id)![1])
      assert.equal((await get(newApp, path + id + '?userId=other')).statusCode, 403)
    }
    for (const [id, owner] of [['v3','other'], ['classic',access.userId], ['absent',access.userId],
      [' ',access.userId], [undefined,access.userId], ['v4',' ']]) {
      await assert.rejects(current.loadStudy(id, owner, 'detail'), /comparison_run_not_found/)
    }
    for (const { id, reason } of corrupt) {
      const owner = id === 'bad-owner' ? 'other' : access.userId
      await assert.rejects(current.loadStudy(id, owner), reason)
      await assert.rejects(current.loadStudy(id, owner, 'detail'), reason)
      const response = await get(newApp, path + id)
      assert.equal(response.statusCode, id === 'bad-owner' ? 404 : 409)
      assert.deepEqual(response.json(), { error: id === 'bad-owner' ? 'ARCHIVE_NOT_FOUND' : 'CORRUPT', retryable: false })
    }
    await assertNoWrites(t, before)
  })
}
`
}
