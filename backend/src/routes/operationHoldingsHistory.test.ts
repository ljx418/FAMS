import test from 'node:test'
import assert from 'node:assert/strict'
import Fastify from 'fastify'
import { operationRoutes } from './operation.js'
import { operationService } from '../services/operation/operationService.js'

test('history refresh routes accept only current-user scope and return pollable DTO', async () => {
  const originalStart = operationService.startHoldingsHistoryRefreshOperation
  const originalGet = operationService.getHoldingsHistoryRefreshOperation
  const calls: unknown[] = []
  ;(operationService as any).startHoldingsHistoryRefreshOperation = async (input: unknown) => {
    calls.push(['start', input])
    return { id: 'operation-1', status: 'queued', progressPct: 0, result: { items: [] } }
  }
  ;(operationService as any).getHoldingsHistoryRefreshOperation = async (id: string, userId: string) => {
    calls.push(['get', id, userId])
    return { id, status: 'completed', progressPct: 100, result: { items: [{
      symbol: '002611', name: '博时黄金', beforeLastDate: '2026-11-27', afterLastDate: '2026-11-30',
      insertedRows: 1, status: 'refreshed', source: 'eastmoney_cumulative_nav', errorCode: null,
    }] } }
  }
  const app = Fastify()
  try {
    await app.register(operationRoutes, { prefix: '/api/v1/operations' })
    const invalid = await app.inject({ method: 'POST', url: '/api/v1/operations/holdings-history-refresh',
      payload: { userId: 'user-a', symbols: ['002611'] } })
    assert.equal(invalid.statusCode, 400)
    const started = await app.inject({ method: 'POST', url: '/api/v1/operations/holdings-history-refresh',
      payload: { userId: 'user-a', idempotencyKey: 'retry-1' } })
    assert.equal(started.statusCode, 200)
    assert.equal(started.json().id, 'operation-1')
    const missingUser = await app.inject({ method: 'GET', url: '/api/v1/operations/holdings-history-refresh/operation-1' })
    assert.ok(missingUser.statusCode >= 400)
    const polled = await app.inject({ method: 'GET', url: '/api/v1/operations/holdings-history-refresh/operation-1?userId=user-a' })
    assert.equal(polled.statusCode, 200)
    assert.equal(polled.json().result.items[0].source, 'eastmoney_cumulative_nav')
    assert.deepEqual(calls, [['start', { userId: 'user-a', idempotencyKey: 'retry-1' }], ['get', 'operation-1', 'user-a']])
  } finally {
    ;(operationService as any).startHoldingsHistoryRefreshOperation = originalStart
    ;(operationService as any).getHoldingsHistoryRefreshOperation = originalGet
    await app.close()
  }
})
