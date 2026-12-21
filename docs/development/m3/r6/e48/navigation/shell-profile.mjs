import assert from 'node:assert/strict'
import { valid, api } from './guard.mjs'
import { readProfile } from './read-profile.mjs'

export function shellProfile(options) {
  const scope = readProfile(options)
  return Object.freeze({
    ...scope,
    describe(req) {
      if (valid(req) && req.resourceType === 'fetch' && req.url === api + '/health') return 'health'
      return scope.describe(req)
    },
    verify(kind,data) {
      if (kind !== 'health') return scope.verify(kind,data)
      assert(['ok','degraded'].includes(data.status))
      assert.equal(data.database,'ok')
    }
  })
}
