// Run at the root of the restored C/frontend in an offline tmpfs fixture.
// Seed only the two responses normally set after useEffect; render the real page.
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import { networkInterfaces } from 'node:os'
import path from 'node:path'
import { after, test } from 'node:test'

assert.deepEqual(Object.keys(networkInterfaces()).filter(n => n !== 'lo'), [])
assert.equal(fs.statfsSync('.').type, 0x01021994)
assert.equal(process.env.NODE_ENV, 'production')
const entry = path.resolve('src/pages/DailyReviews.tsx')
const original = fs.readFileSync(entry, 'utf8')
const post185 = process.argv.includes('--transition')
const hash = value => createHash('sha256').update(value).digest('hex')
assert.equal(hash(original), post185
  ? '0150b56fea25356a2e4987005bad77997186a51a2c2ca0999dc67c7877121d54'
  : 'c40c286f87bfbda953979b30ec1df1a021e7e4a343816e2fed23a119f6f3207a')
if (post185) {
  assert.equal(hash(fs.readFileSync('src/components/review/TransitionReview.tsx')),
    'f9fa27c44fa08cf69a00722a84d637f65cdcc0e319750f419b50b4e0ec72e6f7')
}
const require = createRequire(entry)
const { createElement } = require('react')
const { renderToStaticMarkup } = require('react-dom/server')
const { MemoryRouter } = require('react-router-dom')
const temp = fs.mkdtempSync(path.resolve('.review-test-'))
after(() => fs.rmSync(temp, { recursive: true }))
let text = original
for (const [type, fixture] of [['ReviewDetail', 'fixture'], ['Workflow', 'chain']]) {
  const hook = 'useState<' + type + '>()'
  assert.equal(text.split(hook).length, 2)
  text = text.replace(hook, 'useState(globalThis.' + fixture + ')')
}
const outfile = path.join(temp, 'review.cjs')
require('esbuild').buildSync({
  stdin: { contents: text, loader: 'tsx', resolveDir: path.dirname(entry) },
  platform: 'node', bundle: true, packages: 'external', jsx: 'automatic',
  define: { 'import.meta.env': '{}' }, outfile,
})
globalThis.fetch = () => { throw Error('network not allowed') }
const Review = require(outfile).default
const emptyStorage = { getItem: () => null }
globalThis.window = { innerWidth: 1200, localStorage: emptyStorage, sessionStorage: emptyStorage, location: { origin: 'http://localhost' } }
globalThis.chain = { reviewId: 'review', nodes: [], edges: [],
  snapshotCounts: { gridOrderDrafts: 0 }, captureSummary: { confirmedCaptureCount: 0, confirmedRowCount: 0 } }

const broker = { volatilityWorkflowSchemaVersion: 'fams.volatility-workflow.v1', tradeDrafts: [] }
const position = { allocation: {}, tradeDrafts: [] }
const brokerInput = { brokerWorkflow: true, oneClickContext: { currentAdvice: null }, currentAdviceIdentity: null }
const cases = [
  ['broker', 'summary', broker, 'tonghuashun'],
  ['explicit null is not an advice', 'summary', { ...broker, currentAdvice: null }, 'tonghuashun', 'tonghuashun_volatility', brokerInput],
  ['legacy broker', 'summary', broker],
  ['mislabeled legacy broker', 'conflict', broker, 'alipay'],
  ['unknown verdict', 'conflict', broker, null, 'unknown'],
  ['unrecognized volatility schema', 'conflict', { ...broker, volatilityWorkflowSchemaVersion: 'other' }],
  ['mixed advice', 'conflict', { ...broker, currentAdvice: {} }, 'tonghuashun'],
  ['mixed identity', 'conflict', broker, null, null, { currentAdviceIdentity: 'unexpected' }],
  ['broker verdict contradicts version', 'conflict', broker, null, 'tonghuashun_broker'],
  ['regular position', 'position', position, 'alipay', null, null, 'v2'],
  ['legacy position', 'position', position, null, null, null, 'v2'],
  ['null position advice stays blocked', 'current', { ...position, currentAdvice: null }, 'alipay', 'alipay_position', null, 'v2'],
  ['ordinary review', 'summary', null, null, null, null, 'v2'],
  ['broker input and position result', 'conflict', position, 'alipay', 'alipay_position', brokerInput, 'v2'],
  ['no channel identity', 'conflict', {}, null, null, null, 'v2'],
]
for (const [name, expected, flow, account, channel, input, version = 'v3'] of cases) {
  test(name, () => {
    const report = {
      reviewId: 'review', status: 'completed', assets: [], oneClickWorkflow: flow,
      schemaVersion: 'fams.daily-portfolio-review.' + version,
      decisionSummary: {
        ...(account && { portfolioActionSummary: { account } }),
        ...(channel && { oneClickChannel: { decisive: channel !== 'unknown', channel } }),
      },
    }
    globalThis.fixture = {
      id: 'review', userId: 'test', status: 'completed', operationId: 'task', sessionType: 'manual',
      generatedAt: '2026-11-12T03:01:01Z', operation: { inputJson: input && JSON.stringify(input) }, report,
    }
    const html = renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Review)))
    assert.equal(html.includes('aria-label="复盘摘要"'), expected === 'summary' || expected === 'position')
    assert.equal(html.includes('review-channel-conflict'), expected === 'conflict')
    assert.equal(html.includes('alipay-one-click-result'), expected === 'position')
    assert.equal(html.includes('alipay-current-advice-result'), expected === 'current')
    if (expected === 'conflict') {
      assert(!html.includes('review-explanation-card'))
      assert(html.includes('仅供查阅'))
    }
    assert(!html.includes('draft-decision-'))
  })
}

// The history view is not an alternative release gate. Render the same component with conflicting evidence.
if (post185) {
  const session = 'alipay_transition_analysis', stage = 'S1_CONSERVATIVE_REBUILD'
  const weights = { cash: 10, gold: 20, bond: 42.5, equity: 27.5 }
  const terminal = { cash: 10, gold: 30, bond: 30, equity: 30 }
  const blocked = { executionEligible: false, orderCreateAllowed: false }
  const op = { id: 'op', status: 'completed', type: session, userId: 'default', inputJson: '{}' }
  const plan = {
    implementationTarget: { stageId: stage, weights }, targetWeights: weights, terminalTargetWeights: terminal,
    priceAwareExecutionPolicy: { portfolioDrawdownGate: {
      state: 'frozen', multiplier: 0, executionQualified: false, reasons: ['净值记录不全'],
    } },
  }
  const report = {
    ...blocked, reviewId: 'archive', status: 'completed', schemaVersion: 'fams.alipay-transition-analysis.v1',
    priorPlanRole: 'history_only', assets: [], manualOrderDrafts: { actionableOrders: [] },
    evidence: {
      ...blocked, status: 'existing_evidence_checked', source: 'existing_alipay_transition_v1',
      ledgerDigest: 'b'.repeat(64), stageId: stage, stageReview: { target: { ...weights }, terminal: { ...terminal } },
    }, allocation: { plan },
  }
  const item = {
    id: 'archive', userId: 'default', status: 'completed', sessionType: session, operationId: 'op',
    generatedAt: '2026-12-12T00:00:00.000Z', operation: op, report,
  }
  const flow = {
    schemaVersion: 'fams.daily-review-audit-workflow.v2', reviewId: item.id, reviewStatus: item.status,
    sessionType: session, reviewGeneratedAt: item.generatedAt, edges: [],
    executionBoundary: { orderCreateAllowed: false, canCreateOrder: false, formalTradingUnlocked: false,
      autoTradeUnlocked: false, planDraftOnly: true },
    nodes: [
      { id: 'trigger', status: 'complete', inputs: [], outputs: [], blockerCodes: [], evidenceRefs: [] },
      { id: 'strategy', status: 'locked', blockerCodes: ['RISK_FROZEN'], evidenceRefs: [],
        inputs: [{ label: '阶段', value: stage }],
        outputs: [{ label: '风险', value: '新增风险仓位冻结，倍率 0' }] },
      { id: 'boundary', status: 'locked', inputs: [], blockerCodes: ['REVIEW_NOT_RELEASED'], evidenceRefs: [],
        outputs: [{ label: '执行', value: '只读，不可创建或提交订单' }] },
    ],
    snapshotCounts: {}, captureSummary: {},
  }
  function render(change) {
    const copy = structuredClone({ item, flow })
    change?.(copy.item.report, copy.flow, copy.item)
    globalThis.fixture = copy.item
    globalThis.chain = copy.flow
    return renderToStaticMarkup(createElement(MemoryRouter, null, createElement(Review)))
  }
  test('transition: display the stored risk and two sets of targets, never a synthetic balance', () => {
    const html = render()
    for (const term of ['alipay-transition-history', '冻结，倍率 0', '净值记录不全', '当期 S1', '长期目标', '42.5%', '30%']) {
      assert(html.includes(term), term)
    }
    assert(!/组合总值|现金预算|复盘摘要|draft-decision-|review-explanation-card|review-channel-conflict|alipay-current-advice-result/.test(html))
  })
  for (const [label, change] of [
    ['no target', r => { delete r.evidence.stageReview.target }],
    ['different target', r => { r.evidence.stageReview.target = terminal }],
    ['different terminal', r => { r.allocation.plan.terminalTargetWeights = weights }],
    ['partial total', r => { r.evidence.stageReview.target.gold = r.allocation.plan.implementationTarget.weights.gold = 30 }],
    ['numeric string', r => { r.evidence.stageReview.target.gold = '20' }],
  ]) test('transition omits suspect ratios: ' + label, () => {
    const html = render(change)
    assert(html.includes('目标比例缺失或不一致') && html.includes('冻结，倍率 0'))
    assert(!html.includes('42.5%'))
  })
  for (const [label, change] of [
    ['unknown schema', r => { delete r.schemaVersion }],
    ['broker workflow', (r, w) => { w.sessionType = 'manual' }],
    ['broker operation', (r, w, d) => { d.operation.inputJson = '{"brokerWorkflow":true}' }],
    ['wrong operator', (r, w, d) => { d.operation.userId = 'other' }],
    ['wrong ID', r => { r.reviewId = 'other' }],
    ['missing ledger', r => { delete r.evidence.ledgerDigest }],
    ['wrong reported user', r => { r.userId = 'other' }],
    ['broker report', r => { r.channel = 'tonghuashun' }],
    ['operation failure', (r, w, d) => { d.operation.status = 'failed' }],
    ['timestamp', (r, w) => { w.reviewGeneratedAt = 'different' }],
    ['another strategy', r => { r.evidence.stageId = 'other' }],
    ['reclassified', r => { r.oneClickWorkflow = null }],
    ['manual order', r => { r.manualOrderDrafts.actionableOrders = [{}] }],
    ['incomplete audit node', (r, w) => { delete w.nodes[0].blockerCodes }],
    ['risk code absent', (r, w) => { w.nodes[1].blockerCodes = [] }],
    ['open boundary', (r, w) => { w.executionBoundary.canCreateOrder = true }],
    ['conflicting risk', (r, w) => { w.nodes[1].outputs[0].value = '通过' }],
    ['bad multiplier', r => { r.allocation.plan.priceAwareExecutionPolicy.portfolioDrawdownGate.multiplier = '0' }],
    ['execution enabled', r => { r.executionEligible = true }],
  ]) test('transition cannot fall through: ' + label, () => {
    const html = render(change)
    assert(html.includes('review-channel-conflict'))
    assert(!/复盘摘要|alipay-transition-history|draft-decision-|review-explanation-card|当期 S1/.test(html))
  })
  function reviewBroker(adjust) {
    return render((_, w, d) => {
      d.operation.type = 'daily_portfolio_review'
      d.sessionType = w.sessionType = 'manual'
      w.nodes = []
      d.report = {
        reviewId: d.id, sessionType: d.sessionType, userId: d.userId, channel: 'tonghuashun',
        schemaVersion: 'fams.daily-portfolio-review.v3', assets: [], errors: [],
        oneClickWorkflow: { ...broker, readyForHumanReview: true, draftAvailability: 'manual_confirmation_required' },
        manualOrderDrafts: { actionableOrders: [{ id: 'grid1', side: 'sell', status: 'active' }] },
        reanchorGate: { state: 'clear', ordersActionable: true }, volatilityAudit: { frozen: 0 },
        executionBoundary: { canCreateOrder: false, autoTradeUnlocked: false },
        decisionSummary: {
          oneClickChannel: { decisive: true, channel: 'tonghuashun_volatility' },
          executionMode: 'manual_plan_draft_only', status: 'evidence_insufficient',
          counts: { buyDrafts: 0, sellDrafts: 1 }, portfolioActionSummary: { account: 'tonghuashun' },
        },
      }
      adjust?.(d.report, w, d)
    })
  }
  test('missing portfolio amounts are not zero balances', () => {
    const missing = reviewBroker()
    assert(!missing.includes('¥0.00') && missing.includes('未记录'))
    const zero = reviewBroker(r => { r.portfolio = { totalValue: 0, cashBudget: 0 } })
    assert.equal(zero.split('¥0.00').length, 3)
  })
  test('volatility: one archived grid order is not trade permission', () => {
    const html = reviewBroker()
    assert(html.includes('存档含 1 项人工草案。证据不足，仅供回看，不可执行，未交易。'))
    assert(html.includes('已存档，证据不足，仅供回看') && html.includes('另列人工草案 1 项'))
    assert(!/alipay-transition-history|draft-decision-|alipay-current-advice-result/.test(html))
  })
  for (const [label, change] of [
    ['wrong user', r => { r.userId = 'other' }],
    ['other operation', (r, w, d) => { d.operation.id = 'other' }],
    ['missing audit', r => { delete r.volatilityAudit }],
    ['unmatched count', r => { r.decisionSummary.counts.sellDrafts = 0 }],
    ['stale draft', r => { delete r.manualOrderDrafts }],
    ['pending reanchor', r => { r.reanchorGate.state = 'blocked' }],
    ['operation failed', (r, w, d) => { d.status = 'failed' }],
    ['unknown side', r => { r.manualOrderDrafts.actionableOrders[0].side = 'other' }],
    ['duplicate ID', r => {
      r.decisionSummary.counts.sellDrafts = 2
      r.manualOrderDrafts.actionableOrders.push({ id: 'grid1', side: 'sell' })
    }],
  ]) test('volatility hides unverified count: ' + label, () => {
    const html = reviewBroker(change)
    assert(!html.includes('项人工草案'))
  })
}
