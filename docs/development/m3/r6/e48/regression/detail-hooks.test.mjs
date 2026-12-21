import test from 'node:test'
import assert from 'node:assert/strict'
import { additions, adapt } from './detail-hooks.mjs'

const root = 'file:///work/C/backend/src/'
const operation = root + 'services/operation/operationService.ts'
const review = root + 'services/review/dailyReviewService.ts'
const reader = '../../db/detailReads.js'
function resolve(test, parentURL, id = reader) {
  const code = additions(test + '.test.ts', 'ctx', 'next(id, ctx)').join('\n')
  const hook = new Function('id', 'ctx', 'next', code)
  return hook(id, { parentURL }, (spec, ctx) => [spec, ctx.parentURL])
}

test('only the designated service may resolve the new reader', () => {
  for (const test of ['m3r0-volatility', 'r2review', 'r3ops-continuity', 'r4binding', 'r4positionRead', 'r4vol-baseline']) {
    assert.deepEqual(resolve(test, review), [reader, review])
    assert.equal(resolve(test, operation), undefined)
  }
  for (const test of ['r2operation', 'r2operation-race', 'r2route']) {
    assert.deepEqual(resolve(test, operation), [reader, operation])
    assert.equal(resolve(test, review), undefined)
  }
  for (const parent of [review, operation])
    assert.deepEqual(resolve('r3auth', parent), [reader, parent])
})

test('no sibling database, strategy, N or R2 import is admitted', () => {
  for (const id of ['../../db/prisma.js', reader + '?v=2', '../strategy/gridStrategyService.js'])
    assert.equal(resolve('r3auth', review, id), undefined)
  for (const other of [undefined, 'N', 'R2', 'R']) {
    const parent = other && review.replace('/C/', '/' + other + '/')
    assert.equal(resolve('r3ops-continuity', parent), undefined)
  }
})

test('r2route can load the real reader without opening arbitrary imports', () => {
  const parent = root + 'db/detailReads.ts'
  assert.deepEqual(resolve('r2route', parent, './prisma.js'), ['./prisma.js', parent])
  assert.equal(resolve('r2route', parent, './databaseUrl.js'), undefined)
  assert.equal(resolve('r2route', parent, '../other.js'), undefined)
  assert.equal(resolve('r2operation', parent, './prisma.js'), undefined)
  const guard = '../../../scripts/fams-environment-boundary.mjs'
  const config = root + 'db/databaseUrl.ts'
  assert.deepEqual(resolve('r2route', config, guard), [guard, config])
  assert.equal(resolve('r2route', parent, guard), undefined)
  assert.equal(resolve('r2route', config, '../../../scripts/fams-task-recovery-marker.mjs'), undefined)
})

test('wrong test or different preimage must not be rewritten', () => {
  assert.throws(() => additions('other.test.ts', 'ctx', 'next(id)'))
  assert.throws(() => adapt('r2route.test.ts', 'resolve(id, ctx, next) {\n}'))
})
