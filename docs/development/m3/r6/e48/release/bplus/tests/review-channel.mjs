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
assert.equal(createHash('sha256').update(original).digest('hex'),
  'c40c286f87bfbda953979b30ec1df1a021e7e4a343816e2fed23a119f6f3207a')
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
