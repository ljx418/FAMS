import { createHash } from 'node:crypto'
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { basename, dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '../../..')
const read = file => readFileSync(join(root, file), 'utf8')
const list = dir => readdirSync(join(root, dir), { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
const sourceFiles = dir => list(dir).flatMap(entry => {
  const file = dir + '/' + entry.name
  if (entry.isDirectory()) return sourceFiles(file)
  return entry.isFile() && /\.(tsx?|m?js|py|prisma|css)$/.test(file) && !/\.(test|spec)\./.test(file) ? [file] : []
})
const link = (file, label = file) => '[' + label + '](' + relative(here, join(root, file)) + ')'
const code = value => '`' + value + '`'
const table = (headers, rows) => [
  '| ' + headers.join(' | ') + ' |',
  '| ' + headers.map(() => '---').join(' | ') + ' |',
  ...rows.map(row => '| ' + row.join(' | ') + ' |')
].join('\n')
const groupMap = groups => {
  const keyed = new Map()
  for (const [id, names] of Object.entries(groups)) {
    for (const name of names.split(/\s+/)) {
      if (keyed.has(name)) throw Error('Duplicate classification: ' + name)
      keyed.set(name, id)
    }
  }
  return keyed
}
const modelPlanes = groupMap({
  P01: 'User McpAccessToken',
  P02: 'Asset Position Transaction PositionSnapshot Tag AssetTag Portfolio PortfolioAllocation DailySnapshot',
  P03: 'MarketSnapshot PriceHistory MarketBarRaw MarketBarCanonical MarketDataCoverage MarketFeatureDaily SecurityStatusDaily MarketTradeabilityDaily ProviderHealth StockFactSetCache FundExposureSnapshot PortfolioExposureSnapshot',
  P04: 'RelativeRotationPoint RelativeRotationWatchlistItem RelativeRotationWatchlistSeries RelativeRotationWatchlistPoint RelativeRotationWatchlistRefreshRun RelativeRotationResearchStudy RelativeRotationResearchStudyTarget IndustryCrowdingBoard IndustryCrowdingDaily IndustryCrowdingMarketDaily',
  P05: 'PortfolioBacktestDefaultRun Backtest BacktestResult TradeSignal VolatilityStrategyBacktest',
  P06: 'DividendLowVolDaily Dlv3IndexMembershipInterval Dlv3SecurityDailyState Dlv3PointInTimeFundamentalFact Dlv3CorporateActionFact Dlv3ResearchRunManifest Dlv3HistoricalIndustryInterval',
  P07: 'Strategy StrategyVersion ManagedStrategyConfigVersion InvestmentResearchSnapshot InvestmentStrategyRun AssetStrategyAssignment ForwardShadowRun ForwardShadowObservation ForwardShadowPortfolio ForwardShadowVirtualExecution ForwardShadowNavSnapshot FormalProviderAuthorization FormalDataSnapshot ReleaseCandidateSet FormalReleaseSignoff',
  P08: 'PositionStrategyAssignment InvestmentPolicyVersion InvestmentPolicyAssetOverride InvestmentPolicyEvaluationSnapshot PositionSleeveAllocation PositionSleeveLedgerEntry PlatformCandidateMutex PlatformAccountContext PlatformAccountEntity PlatformAccountCommand PlatformAccountAudit',
  P09: 'Advice AdviceAction AdviceExecution AdviceInputSnapshot Suggestion VolatilityTradeDraft DailyReviewRun GridPlan GridOrderDraft GridOrderDraftEvent ScreenshotCapture ScreenshotCaptureRow ExternalOrderObservation TradeIngestionBatch TradeIngestionRow TradeReconciliationRun PlanExecutionLink ExternalFundLedgerEntry',
  P10: 'Alert AlertSnooze AlertRule AlertEvent Operation OperationTask SchedulerLease AnalysisWorkflowProfile',
  P13: 'PositionAdviceCache FivdRInterventionReview'
})
const apiPlanes = groupMap({
  P01: 'authRoutes mcpRouter portfolioMcpOAuthMetadataRouter publicPortfolioMcpHttpRouter',
  P02: 'assetRoutes templateRoutes positionRoutes transactionRoutes portfolioRoutes tagRoutes',
  P03: 'priceRoutes stockRoutes fundRoutes sinaUsMarketDataRoutes',
  P04: 'relativeRotationRoutes',
  P05: 'backtestRoutes portfolioBacktestRoutes',
  P06: 'researchDividendLowVolV2Routes researchDividendLowVolV3Routes',
  P07: 'formalReleaseRoutes strategyRoutes assetStrategyRoutes',
  P08: 'investmentWorkflowRoutes investmentPolicyRoutes',
  P09: 'dailyReviewRoutes captureRoutes tradeLedgerRoutes portfolioExecutionRoutes',
  P10: 'alertRoutes operationRoutes',
  P11: 'externalBrainRoutes agentRouter workflowRouter llmRoutes chatRoutes',
  'P03 / P13': 'analysisRoutes'
})
const servicePlanes = groupMap({
  P01: 'mcp',
  P02: 'asset portfolio position transaction',
  P03: 'market-data price screener technical valuation',
  P04: 'relative-rotation',
  P05: 'backtest portfolio-backtest',
  P06: 'dividend-low-vol research',
  P07: 'formal-release strategy',
  P08: 'allocation investment-policy investment-workflow',
  P09: 'capture review trade-ledger volatility-sleeve',
  P10: 'alert integrity operation runtime',
  P11: 'chat external-brain llm',
  P13: 'analysis'
})
const pagePlanes = groupMap({
  P01: 'App Layout UnknownRoute',
  P02: 'Dashboard Assets Positions Transactions',
  P03: 'FundDetail StockAnalysis',
  P04: 'RelativeRotation',
  P05: 'Backtest Navigate ActualPerformance',
  P06: 'ResearchLanding ResearchScopeNotice EquityGridResearchResults ResearchHistoryWorkspace UsIndexResearchPage DividendLowVol',
  P07: 'StrategyPromotion',
  P08: 'InvestmentPolicy StrategyWorkspace StrategyLanding UnknownStrategyRoute',
  P09: 'DailyReviews',
  P10: 'Alerts Operations',
  P11: 'UserGuide',
  'P03 / P13': 'Analysis'
})
const requirePlane = (mapping, name) => {
  const plane = mapping.get(name)
  if (!plane) throw Error('Missing architecture plane: ' + name)
  return plane
}

const appFile = 'frontend/src/App.tsx'
const bootFile = 'backend/src/index.ts'
const modelFile = 'backend/prisma/schema.prisma'
const app = read(appFile)
const boot = read(bootFile)
const schema = read(modelFile)
const compositionFile = 'backend/src/services/investment-workflow/platformWorkflowComposition.ts'
const viteFile = 'frontend/vite.config.ts'
const imports = new Map([...boot.matchAll(/^import\s*\{([^}\n]+)\}\s*from\s*['"]\.\/([^'"]+)['"]/gm)]
  .flatMap(([, names, module]) => names.split(',').map(name => [name.trim().split(/\s+as\s+/).at(-1), 'backend/src/' + module.replace(/\.js$/, '.ts')])))
const declaredRoutes = [...app.matchAll(/<Route\b[^\n]+/g)].map(([line]) => {
  const path = line.match(/path="([^"]+)"/)?.[1] ?? (/<Route\s+index\b/.test(line) ? '(index)' : null)
  const components = [...line.matchAll(/<([A-Z]\w*)\b/g)].map(([, component]) => component).filter(name => !['Route', 'StrategyConflictGuard'].includes(name))
  if (!path || components.length !== 1) throw Error('Review frontend route syntax: ' + line)
  return [code(path), code(components[0]), requirePlane(pagePlanes, components[0])]
})
const registered = [...boot.matchAll(/await app\.register\((\w+)([^\n]*)/g)].filter(([, name]) => !['cors', 'multipart', 'swagger', 'swaggerUi'].includes(name))
const declaredHandlers = []
const addHandlers = (file, plane) => {
  const serviceSource = read(file)
  for (const match of serviceSource.matchAll(/\b(?:app|fastify|router)\.(get|post|put|patch|delete|head|options)\s*(?:<[^>\n]+>)?\s*\(\s*(['"`])([^'"`\n]+)\2/g)) {
    const [, method, , path] = match
    if (!path.startsWith('/') || path.includes('${')) continue
    const line = serviceSource.slice(0, match.index).split('\n').length
    declaredHandlers.push([code(method.toUpperCase()), code(path.replaceAll('|','\\|')), link(file, basename(file) + ':' + line), /\/fivd-r(?:\/|$)/.test(path) ? 'P13' : plane])
  }
}
const apis = registered.map(([, name, tail]) => {
  const status = name === 'publicPortfolioMcpHttpRouter' ? '受配置开关控制' : '启动组合根登记'
  const file = imports.get(name)
  if (!file) throw Error('Review backend import syntax: ' + name)
  const plane = requirePlane(apiPlanes, name)
  addHandlers(file, plane)
  return [code(tail.match(/prefix:\s*['"]([^'"]+)/)?.[1] ?? '(内部前缀／无前缀)'), link(file, name), plane, status]
})
const registrationFile = 'backend/src/platform/account-context/normalRegistration.ts'
if (!read(compositionFile).includes('registerNormalAccountApplication') ||
    !read(registrationFile).includes('await registerPlatformWorkflow(')) throw Error('Review platform composition mapping')
apis.push(['(平台组合根)', link('backend/src/routes/platformWorkflow.ts'), 'P08', '通过应用组合根，受启动条件约束'])
addHandlers('backend/src/routes/platformWorkflow.ts', 'P08')
addHandlers(bootFile, 'P10')
const scheduled = [...boot.matchAll(/^\s+(\w+)\.start\(app\.log\)/gm)].map(([, name]) => [code(name), imports.has(name) ? link(imports.get(name)) : link(bootFile)])
const models = [...schema.matchAll(/^model\s+(\w+)\s*\{/gm)].map(([, name]) => [code(name), requirePlane(modelPlanes, name)])
const servicesDir = 'backend/src/services'
const services = list(servicesDir).filter(entry => entry.isDirectory()).map(entry => {
  const path = servicesDir + '/' + entry.name
  return [link(path), requirePlane(servicePlanes, entry.name), String(sourceFiles(path).length)]
})
const surfaces = [
  'backend/src/agents', 'backend/src/config', 'backend/src/db', 'backend/src/mcp', 'backend/src/middleware',
  'backend/src/platform', 'backend/src/research', 'backend/src/routes', 'backend/src/types', 'backend/src/utils',
  'backend/src/workers', 'backend/src/workflow', 'frontend/src/components', 'frontend/src/config',
  'frontend/src/navigation', 'frontend/src/pages', 'frontend/src/qqq-app-integration', 'frontend/src/qqq-research',
  'frontend/src/qqq-six-chart', 'frontend/src/services', 'packages/fams-v2-px-extension'
].map(path => [link(path), String(sourceFiles(path).length)])
const allCore = [...sourceFiles('backend/src'), ...sourceFiles('frontend/src')]
const componentPlanes = groupMap({
  P01: 'common layout',
  P02: 'dashboard position',
  P03: 'charts fund gold stock',
  P04: 'relative-rotation',
  P05: 'backtest',
  P06: 'research-results dividend-low-vol',
  P07: 'strategy',
  P08: 'investment-workflow',
  P09: 'capture review',
  P10: 'operations system',
  P11: 'chat external-brain',
  'P03 / P13': 'analysis'
})
const clientPlanes = groupMap({
  P01: 'mainlinePageCache readOnlySession',
  P03: 'stockService',
  P04: 'relativeRotationService',
  P05: 'actualPerformanceService',
  P06: 'researchDividendLowVolV2Service researchHistoryService researchResultsService selectionDiagnosticService',
  P07: 'assetStrategyService',
  P08: 'investmentPolicyService platformWorkflowService',
  P10: 'mainlineOperationObserver',
  P11: 'pxExternalBrainBridge',
  'P03 / P13': 'analysisService'
})
const routePlanes = new Map(apis.map(([, entity, plane]) => [entity.match(/\]\(\.\.\/\.\.\/\.\.\/(.*?)\)/)?.[1], plane]))
const corePlane = file => {
  const [, src, area, module] = file.split('/')
  const name = basename(file).replace(/\..*$/, '')
  if (src !== 'src') throw Error('Unexpected source path: ' + file)
  if (file.startsWith('backend/')) {
    if (area === 'routes') return requirePlane(routePlanes, file)
    if (area === 'services') return requirePlane(servicePlanes, module)
    if (area === 'platform') return requirePlane(new Map([['account-context', 'P08'], ['strategy-release', 'P07']]), module)
    if (area === 'research') return 'P06'
    if (area === 'agents' || area === 'workflow') return 'P11'
    if (area === 'workers') return 'P09 / P10'
    if (area === 'db') return 'P02 / P12'
    if (['mcp','middleware','index.ts'].includes(area)) return 'P01'
    if (['config','utils','types'].includes(area)) return '共享基础'
  } else {
    if (area === 'pages') {
      if (name === 'PortfolioComparison') return 'P05'
      if (name === 'ResearchDividendLowVolV2') return 'P06'
      return requirePlane(pagePlanes, name)
    }
    if (area === 'components') return module === basename(file) ? '共享界面' : requirePlane(componentPlanes, module)
    if (area === 'services') return requirePlane(clientPlanes, name)
    if (/^qqq-/.test(area) || area === 'researchResultsMain.tsx') return 'P06'
    if (['App.tsx','main.tsx','navigation','config','content','styles','types','utils','index.css','vite-env.d.ts'].includes(area)) return 'P01 / 共享界面'
  }
  throw Error('Missing file plane: ' + file)
}
const fixedSurfaces = [
  ['scripts/start-fams.ps1', 'P12'], ['scripts/start-fams.sh','P12'],
  ['scripts/fams-environment-boundary.mjs','P12'], ['scripts/fams-lifecycle-coordination.mjs','P12'],
  ['scripts/fams-service-controller.mjs','P12'], ['scripts/fams-platform-backend.mjs','P12'],
  ['server.py','P03 / P12'], ['frontend/qqq-sealed-preview.mjs','P06'],
  ['frontend/research-results.html','P06'], ['scripts/leader-results-http-bridge.mjs','P06'],
  ['backend/scripts/research/qqq-research/six_chart/server.mjs','P06'],
  ['packages/fams-v2-px-extension/entrypoints/background.ts','P11'],
  ['mcp/fams-domain-pack.json','P01'], ['mcp/financial-mcp.json','P01'],
  ['mcp/portfolio-management-mcp.json','P01'], ['mcp/harnessos-connector.json','P01']
].map(([file, plane]) => { read(file); return [link(file), plane] })
const sourceMarkup = [
  '# 当前源码映射清册（生成）',
  '',
  '从仓库工作区的源码生成。分类对应[架构平面](CURRENT_IMPLEMENTATION.md)。不读取业务库、不证明安装、启用或任务已经成功。遇到未归类的直接入口、服务目录或 Prisma 模型，生成器失败，先在架构上归属再更新清册。',
  '',
  '## 前端路由',
  table(['路由', '页面或导航组件', '平面'], declaredRoutes),
  '',
  '## 后端入口',
  '直接注册前缀不等于暴露权限；还有健康/文档宿主路由及组合根内部子路由。',
  table(['前缀', '注册实体', '平面', '接线状态'], apis),
  '',
  '### 静态 HTTP 处理点',
  '只列源码中显式的字符串路径，路径为文件局部声明；结合上表前缀读取。动态注册、宿主插件和选配代码若未逐行解析，仍在组/源码索引中定位。这里不是已启用路由表。',
  table(['方法', '局部路径', '注册文件和行', '平面'], declaredHandlers),
  '',
  '## 启动器',
  table(['对象', '源码'], scheduled),
  '',
  '## 服务模块',
  table(['目录', '架构平面', '源码文件数（不含测试）'], services),
  '',
  '## 持久化模型',
  table(['Prisma 模型', '主要平面'], models),
  '',
  '## 补充实现面',
  table(['源码目录', '源码文件数（不含测试）'], surfaces),
  '',
  table(['独立宿主、桥接或分发定义', '架构平面'], fixedSurfaces),
  '',
  '## 核心入口源码身份',
  table(['文件', 'SHA-256（工作区实际内容）'], [appFile, bootFile, modelFile, compositionFile, registrationFile, viteFile].map(file => [link(file), code(createHash('sha256').update(read(file)).digest('hex'))])),
  '',
  '## 前后端源码路径索引',
  '以下覆盖两个 src 树中的 TS/JS/Python/Prisma/CSS 源码，排除测试、数据、资源、依赖与编译产物。文件存在不证明被入口调用；语义走上方注册表和架构正文。',
  '',
  ...allCore.map(file => '- ' + link(file, basename(file)) + ' · ' + corePlane(file) + ' · ' + code(file)),
  ''
].join('\n')
const output = join(here, 'CURRENT_SOURCE_MAP.md')
if (process.argv.includes('--check')) {
  if (readFileSync(output, 'utf8') !== sourceMarkup) throw Error('Source map stale; regenerate and review the architecture delta')
} else {
  writeFileSync(output, sourceMarkup, 'utf8')
}
console.log(JSON.stringify({ frontendRoutes: declaredRoutes.length, backendGroups: apis.length, staticHandlers: declaredHandlers.length, scheduled: scheduled.length, serviceModules: services.length, prismaModels: models.length, sourceFiles: allCore.length }))
