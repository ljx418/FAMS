#!/usr/bin/env node
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const repo = resolve(root, '..')
const source = (path) => readFileSync(resolve(root, path), 'utf8')
const checks = []
const check = (id, run) => { run(); checks.push(id); process.stdout.write(`PASS ${id}\n`) }

const workspace = source('src/components/backtest/DividendLowVolV3Workspace.tsx')
const app = source('src/App.tsx')
const nav = source('src/navigation/workspaceNavigation.tsx')
const backtest = source('src/pages/Backtest.tsx')
const service = source('../backend/src/services/research/dividendLowVolV3StudyService.ts')
const routes = source('../backend/src/routes/researchDividendLowVolV3.ts')

check('G8-01-routes-exact-and-unknown-fail-closed', () => {
  assert.match(app, /strategy-run\/dividend-low-vol-v3/u)
  assert.match(backtest, /requestedMode === 'dividend-low-vol-v3'/u)
  assert.match(backtest, /未知回测模式/u)
})
check('G8-02-release-summary-detail-and-lifecycle', () => { assert.match(workspace, /版本与生命周期/u); assert.match(workspace, /运行历史/u) })
check('G8-03-backtest-entry-same-release', () => assert.match(workspace, /backtest\?mode=dividend-low-vol-v3/u))
check('G8-04-non-color-arm-encoding', () => { assert.match(workspace, /lineType/u); assert.match(workspace, /实线\/虚线\/点线/u) })
check('G8-05-all-pre-registered-research-families', () => ['rolling-metrics.json','start-date-sensitivity.json','parameter-neighborhood.json','execution-stress.json','regime-stability.json','concentration-and-attribution.json'].forEach((name) => assert(workspace.includes(name))))
check('G8-06-sharpe-cash-return-drawdown-co-visible', () => ['Sharpe','平均现金','总收益','最大回撤'].forEach((label) => assert(workspace.includes(label))))
check('G8-07-failed-windows-visible', () => { assert.match(workspace, /failed-windows\.json/u); assert.match(workspace, /最差与失败窗口/u) })
check('G8-08-plan-rules-and-order-lock', () => { assert.match(workspace, /canCreateOrder=false/u); assert.match(workspace, /创建订单（未授权）/u) })
check('G8-09-server-manifest-only', () => { assert.match(service, /artifactManifest/u); assert.match(service, /downloadUrl/u); assert.match(routes, /studies\/:studyId\/artifacts/u); assert.doesNotMatch(workspace, /\/artifacts\/\$\{/u) })
check('G8-10-closed-page-states', () => ['loading','empty','ready','partial','blocked','failed','stale','unauthorized'].forEach((state) => assert(workspace.includes(`'${state}'`) || source('src/types/dividendLowVolV3.ts').includes(`'${state}'`))))
check('G8-11-responsive-overflow-bounded', () => { assert.match(workspace, /min-w-0/u); assert.match(workspace, /overflow-x-auto/u); assert.match(workspace, /scroll=\{\{ x:/u) })
check('G8-12-accessibility', () => { assert.match(workspace, /aria-label/u); assert.match(workspace, /role="img"/u) })
check('G8-13-legacy-modes-preserved', () => ['review','portfolio','history'].forEach((mode) => assert(backtest.includes(`'${mode}'`))))
check('G8-14-forbidden-capabilities-absent', () => { assert.doesNotMatch(workspace, /axios\.post/u); assert.doesNotMatch(workspace, /broker_order|auto_trade|ORDER_CREATE/u) })
check('API-user-scope-and-path-safety', () => { assert.match(service, /requiredUser\(userId\)/u); assert.match(service, /resolveArtifactDownload/u); assert.match(routes, /operationError\(error, reply\)/u) })
check('formatter-null-is-not-zero', () => { assert.match(workspace, /value == null \? '不可计算'/u); assert.match(workspace, /value == null \? '缺失'/u) })
check('navigation-is-explicit', () => { assert.match(nav, /backtest-dividend-low-vol-v3/u); assert.match(nav, /strategy-run-dividend-low-vol-v3/u) })
check('unknown-strategy-route-fails-closed', () => { assert.match(app, /strategy-run\/:strategyId/u); assert.match(app, /strategy-unknown-route/u) })
check('benchmark-roles-are-explicit', () => { assert.match(workspace, /B0\/B1 是正式比较基准/u); assert.match(workspace, /P0 仅作代理诊断/u) })
check('U2-history-is-rendered-from-sealed-evidence', () => { assert.match(workspace, /maintenance\/versions\/U2\/evidence/u); assert.match(workspace, /U2 冻结历史：收益与回撤/u) })
check('forward-evidence-lanes-are-explicit', () => ['历史回放','事前目标','事后实现'].forEach((label) => assert(workspace.includes(label))))
check('future-results-are-not-fabricated', () => { assert.match(workspace, /空白表示尚未发生，不会填入模拟收益/u); assert.doesNotMatch(workspace, /mockForwardReturn|demoForwardReturn/u) })
check('legend-is-derived-from-rendered-series', () => { assert.match(workspace, /study\.performance\.map/u); assert.doesNotMatch(workspace, /Object\.entries\(ARM_STYLE\)\.map/u) })
check('promotion-roadmap-is-visible-and-locked', () => ['UF1 无资金影子','UF1-UI 页面验收','微量实仓与全周期回放'].forEach((label) => assert(workspace.includes(label))))

const candidate = resolve(repo, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7B-C0-20261027T160000Z-CODEX')
const seal = readFileSync(resolve(candidate, 'SHA256SUMS'), 'utf8')
const sealSha = createHash('sha256').update(seal).digest('hex')
check('accepted-gate7b-seal-identity', () => assert.equal(sealSha, '863fb4742af7c7061823fb1b59350ae664839392a35d3296ef6d27f76c944ff3'))

process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.stage8-static-verification.v1', passed: checks.length, failed: 0, skipped: 0 })}\n`)

