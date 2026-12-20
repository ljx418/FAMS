import test from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { db, isolation } from './r6switchServer.js'
import { effects, identity, drained, seed } from './r6switchEvidence.js'

const digest = (val: unknown) => JSON.stringify(val)
const stats = (xs: number[]) => {
  assert.equal(xs.length, 160)
  const ns = xs.slice().sort((a,b) => a-b)
  return [ns[79], ns[151]].map(x => Number(x.toFixed(6)))
}

test('unmodified and specialized detail renderers agree', async t => {
  isolation('installed')
  await seed()
  const initial = [identity(), effects()]
  const witness = new DatabaseSync(db, { readOnly: true })
  const version = () => witness.prepare('PRAGMA data_version').get()!.data_version
  const start = version()
  const { prisma } = await import('../dist/db/prisma.js')
  const { projectReviewStorageForPublic, projectReviewReportForPublic,
    projectTradePrecisionForPublic } = await import('../dist/services/allocation/portfolioPublicProjection.js')
  const { dailyReviewService } = await import('../dist/services/review/dailyReviewService.js')
  // @projection
  try {
    const outcomes = []
    for (const id of ['buy', 'vol']) {
      const review = await prisma.dailyReviewRun.findUniqueOrThrow({
        where: { id, userId: 'default' }, include: { operation: true, advice: true, gridPlans: true }
      })
      const actual = await dailyReviewService.getReview(id, 'default')
      const matches = (r: typeof review) => {
        const input = digest(r)
        const a = before(r), b = after(r)
        assert.deepEqual(a,b)
        assert.equal(digest(a),digest(b))
        assert.equal(digest(r),input)
        return b
      }
      const specialized = matches(review)
      assert.deepEqual(actual,specialized)
      assert.equal(digest(actual),digest(specialized))
      await assert.rejects(dailyReviewService.getReview(id,'foreign'), { statusCode: 404 })
      const leg = { legId:'fixture', amount:123, price:71, limitPrice:28, facts:'notes' }
      const storage = {
        operation: { ...review.operation, inputJson: JSON.stringify({ humanDecision:leg }) },
        advice: { actions:[{...leg, execution:{ ...leg }}] },
        gridPlans: [{ constraintsJson: JSON.stringify(leg), orders:[leg] }],
      }
      let deep: unknown = leg
      for (let i = 0; i < 68; i++) deep = { actions:[deep] }
      const unbound = { oneClickWorkflow:{ tradeDrafts:[leg], allocation:{plan:{ executionDecisionBindingValid:false }} } }
      const values = ['{bad', '', '{}', digest(unbound), digest({ oneClickWorkflow:{tradeDrafts:[deep]} }),
        digest({ ...unbound, allocation:{ plan:{executionDecisionBindingValid:true} } }),
        digest({ oneClickWorkflow:{ tradeDrafts:[leg], allocation:{plan:{executionDecisionBindingValid:true}} } })]
      for (const reportJson of values) {
        const copy = { ...review, ...storage, dataQualityJson:'{broken', reportJson }
        const result = matches(copy)
        if (reportJson === digest(unbound)) {
          assert.equal(result.report.oneClickWorkflow.tradeDrafts[0].price, null)
          assert.equal(result.advice.actions[0].price, null)
          assert.equal(result.gridPlans[0].orders[0].price, null)
          assert.equal(JSON.parse(result.operation.inputJson).humanDecision.price, null)
        }
      }
      const times: [number[],number[]] = [[],[]]
      const length = digest(specialized).length
      for (let i = -10; i < 160; i++) {
        for (const run of (i % 2 ? [after,before] : [before,after])) {
          const begin = performance.now()
          const value = digest(run(review))
          const elapsed = performance.now() - begin
          assert.equal(value.length, length)
          if (i >= 0) times[run === before ? 0 : 1].push(elapsed)
        }
      }
      outcomes.push({ id, length, controls:values.length, before:stats(times[0]), after:stats(times[1]) })
    }
    assert.equal(version(), start)
    assert.deepEqual([identity(),effects()], initial)
    t.diagnostic('DETAIL_DIFF ' + JSON.stringify(outcomes))
  } finally {
    witness.close()
    await prisma.$disconnect()
  }
  drained()
})
