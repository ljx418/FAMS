import assert from 'node:assert/strict'
import { bindNavigation, origin, api, pages, valid } from './guard.mjs'
import { routes } from './page-probe.mjs'

const key = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

// Only the commit identified independently by the synthetic controller is
// readable from the history landing page. Do not take an ID from the DOM.
export function readProfile({ rows, client, server, page, committed, target = 'K11' }) {
  assert(pages.slice(1).includes(page))
  const scope = bindNavigation({rows,client,server,page,subject:'synthetic:default',target})
  const task = page === pages[3]
  const list = page === pages[4]
  const selected = list && server !== 'N' ? committed?.reviewId
    : page === pages[2] ? 'vol' : 'buy'
  if (list && server !== 'N') {
    assert.match(selected, key)
    assert.match(committed.operationId, key)
    assert.notEqual(selected, committed.operationId)
  }
  const operationId = list && server !== 'N' ? committed.operationId : 'op-' + selected
  const reads = task
    ? routes.slice(5,9).map(([url]) => origin + new URL(url).pathname + new URL(url).search)
    : [routes[0][0], ...['','/workflow'].map(suffix => api + '/api/v1/daily-reviews/' + selected + suffix + '?userId=default')]
  const badge = routes[9][0]
  function describe(req) {
    if (!valid(req)) return null
    if (req.resourceType === 'fetch' && req.url === badge) return 'badge'
    if (req.resourceType === (task ? 'xhr' : 'fetch')) {
      const i = reads.indexOf(req.url)
      return i === -1 ? null : i
    }
    if (['document','script','stylesheet'].includes(req.resourceType) && scope.allowed(req)) return 'static'
    return null
  }
  function verify(index, data) {
    if (index === 'badge') return assert(Array.isArray(data))
    if (task) {
      if (index === 0) {
        assert(data.some(o => o.id === operationId && o.status === 'completed'))
        assert(data.every(o => o.userId === 'default'))
      } else if (index === 1) {
        assert(data.config && data.runtime && Object.hasOwn(data,'lease'))
      } else if (index === 2) {
        assert.equal(data.userId,'default')
        assert.equal(data.scope,'active_strategy')
      } else {
        assert.equal(index,3)
        assert.equal(data.id,operationId)
        assert.equal(data.userId,'default')
        assert.equal(data.status,'completed')
      }
    } else if (index === 0) {
      assert(!data.items.some(i=>i.id==='foreign'))
      const item = list ? data.items[0] : data.items.find(i=>i.id===selected)
      assert.equal(item.id,selected)
      assert.equal(item.operationId,operationId)
    } else if (index === 1) {
      assert.equal(data.userId,'default')
      assert.equal(data.status,'completed')
      assert.equal(data.operationId,operationId)
      assert.equal(data.operation.id,operationId)
      assert.equal(data.report.reviewId,selected)
      assert.equal(data.id,selected)
    } else {
      assert.equal(index,2)
      assert.equal(data.reviewId,selected)
    }
  }
  return Object.freeze({ describe, verify, staticMatch:scope.staticMatch, selected, operationId,
    urls:Object.freeze(reads), badge, task, list })
}
