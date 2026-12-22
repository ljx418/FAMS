import assert from 'node:assert/strict'
import { sha } from '../../integration/plan.mjs'

// Extend only the sealed synthetic fixture. Its normal pinning, verification,
// settlements and chronology must also apply to the no-trade cases.
export function stageBoundaryTest(fixture) {
  assert.equal(sha(fixture), '49d632439fb35b46b77328af41ad8bab7233991a7323ba0c3006a129baadf9b4')
  const extended = fixture
    .replace('sell?: boolean;', 'empty?: PortfolioWeights; orphan?: boolean; sell?: boolean;')
    .replace("hash(['new', opt.gold ?? 10])", "hash(['new', opt.empty ?? opt.gold ?? 10])")
    .replace('const weights = {', 'const weights = opt.empty ?? {')
    .replace('String(weights.cash * 100)', 'String(Math.round(weights.cash * 100))')
    .replace("gold: String(gold * 100), bond: '4000', equity: '2000'",
      "gold: String(Math.round(weights.gold * 100)), bond: String(weights.bond * 100), equity: String(weights.equity * 100)")
    .replace("artifact('funding_links', opt.sell ?", "artifact('funding_links', opt.sell || (opt.empty && !opt.orphan) ?")
    .replace('legs: opt.duplicate ?', 'legs: opt.empty ? [] : opt.duplicate ?')
  return extended + `
import test from 'node:test'
import { buildPortfolioDecisionKernel, type PortfolioWeights } from '../src/services/allocation/portfolioDecisionKernel.js'

const s1 = policy.stages.find(row => row.stageId === 'S1_CONSERVATIVE_REBUILD')!
const terminal = policy.stages.at(-1)!.weights
const cases = [
  ['balanced', {cash:10,gold:20,bond:42.5,equity:27.5}, []],
  ['exact threshold', {cash:13,gold:17,bond:42.5,equity:27.5}, []],
  ['over threshold', {cash:13.01,gold:16.99,bond:42.5,equity:27.5}, ['cash','gold']],
  ['other buckets over threshold', {cash:23,gold:17,bond:40,equity:20}, ['cash','equity']],
] as const

for (const [name,empty,expected] of cases) {
  test('S1 empty legs: '+name, t => {
    const kernel = buildPortfolioDecisionKernel({ asOfDate: asOf.slice(0,10), accountTotal: 10000,
      currentWeights: empty, terminalTargetWeights: terminal, stages:[s1], driftThresholdPercentagePoints:3 })
    const triggered = kernel.bucketDecisions.filter(row=>row.trigger.satisfied).map(row=>row.bucket)
    assert.deepEqual(triggered,expected)
    assert.equal(kernel.amountSemantics.automaticOrderCreationAllowed,false)
    t.diagnostic(JSON.stringify({name,triggered}))
    const {verify} = positionFixture({empty})
    if (expected.length) return assert.throws(()=>verify(),{message:'PP_NO_EXECUTABLE_GAP'})
    const stage = verify()
    assert.deepEqual(stage.reviewLegs,[])
    assert.deepEqual(stage.purchases,[])
    assert.deepEqual(stage.basketWeights,empty)
    assert.deepEqual(stage.stage.weights,s1.weights)
    assert.deepEqual(stage.terminalWeights,{cash:10,gold:30,bond:30,equity:30})
    assert.ok(stage.validityUntil > Date.parse(asOf))
  })
}

test('S1 no action still requires correct exposure, validity and no orphan funding', () => {
  const empty = cases[0][1]
  assert.throws(()=>positionFixture({empty,missing:true}).verify(),{message:'PP_EXPOSURE_INSUFFICIENT'})
  assert.throws(()=>positionFixture({empty,stageEnd:prior}).verify(),{message:'PP_STAGE_REVIEW_REQUIRED'})
  assert.throws(()=>positionFixture({empty,orphan:true}).verify(),{message:'PP_SETTLEMENT_UNPROVEN'})
})

test('S1 existing buy, sell, risk and threshold protections', () => {
  assert.equal(positionFixture().verify().purchases.length,1)
  assert.equal(positionFixture({sell:true}).verify().reviewLegs?.length,1)
  assert.throws(()=>positionFixture({danger:true}).verify(),{message:'PP_GOLD_RISK_LIMIT'})
  assert.throws(()=>positionFixture({gold:17}).verify(),{message:'PP_NO_EXECUTABLE_GAP'})
})
`
}
