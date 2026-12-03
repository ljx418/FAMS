import 'dotenv/config'
import Fastify from 'fastify'
import cors from '@fastify/cors'
import swagger from '@fastify/swagger'
import swaggerUi from '@fastify/swagger-ui'
import multipart from '@fastify/multipart'
import { databaseConfig, initializePrisma, prisma } from './db/prisma.js'
import { acquireSqliteWriterLock, type SqliteWriterLock } from './db/sqliteWriterLock.js'
import { positionRoutes } from './routes/position.js'
import { assetRoutes } from './routes/asset.js'
import { transactionRoutes } from './routes/transaction.js'
import { analysisRoutes } from './routes/analysis.js'
import { portfolioRoutes } from './routes/portfolio.js'
import { backtestRoutes } from './routes/backtest.js'
import { portfolioBacktestRoutes } from './routes/portfolioBacktest.js'
import { alertRoutes } from './routes/alert.js'
import { priceRoutes } from './routes/price.js'
import { stockRoutes } from './routes/stock.js'
import { fundRoutes } from './routes/fund.js'
import { tagRoutes } from './routes/tag.js'
import { authRoutes } from './routes/auth.js'
import { mcpRouter } from './mcp/index.js'
import { publicPortfolioMcpHttpRouter } from './mcp/portfolioHttp.js'
import { portfolioMcpOAuthMetadataRouter } from './mcp/portfolioOAuthMetadata.js'
import { agentRouter } from './agents/router.js'
import { workflowRouter } from './workflow/router.js'
import { llmRoutes } from './routes/llm.js'
import { chatRoutes } from './routes/chat.js'
import { templateRoutes } from './routes/template.js'
import { operationRoutes } from './routes/operation.js'
import { strategyRoutes } from './routes/strategy.js'
import { formalReleaseRoutes } from './routes/formalRelease.js'
import { relativeRotationRoutes } from './routes/relativeRotation.js'
import { externalBrainRoutes } from './routes/externalBrain.js'
import { externalBrainPolicyService } from './services/external-brain/externalBrainPolicyService.js'
import { errorHandler } from './middleware/errorHandler.js'
import { operationService } from './services/operation/operationService.js'
import { factsetRefreshScheduler } from './services/operation/factsetRefreshScheduler.js'
import { runtimeHealthService } from './services/runtime/runtimeHealthService.js'
import { sqliteBackupService } from './services/runtime/sqliteBackupService.js'
import { dailyReviewRoutes } from './routes/dailyReview.js'
import { captureRoutes } from './routes/capture.js'
import { investmentWorkflowRoutes } from './routes/investmentWorkflow.js'
import { assetStrategyRoutes } from './routes/assetStrategyRoutes.js'
import { investmentPolicyRoutes } from './routes/investmentPolicy.js'
import { tradeLedgerRoutes } from './routes/tradeLedger.js'
import { portfolioExecutionRoutes } from './routes/portfolioExecution.js'
import { researchDividendLowVolV2Routes } from './routes/researchDividendLowVolV2.js'
import { researchDividendLowVolV3Routes } from './routes/researchDividendLowVolV3.js'
import { sinaUsMarketDataRoutes } from './routes/sinaUsMarketData.js'
import { dailyReviewScheduler } from './services/review/dailyReviewScheduler.js'
import { dailyReviewService } from './services/review/dailyReviewService.js'
import { alipayResearchWorkflowScheduler } from './services/review/alipayResearchWorkflowScheduler.js'
import { brokerReviewReminderScheduler } from './services/review/brokerReviewReminderScheduler.js'
import { industryCrowdingBackfillScheduler } from './services/relative-rotation/industryCrowdingBackfillScheduler.js'
import { portfolioWorkflowFacade } from './services/mcp/portfolioWorkflowFacade.js'
import { dividendLowVolV3ShadowScheduler } from './services/research/dividendLowVolV3ShadowScheduler.js'
import { composePlatformWorkflow } from './services/investment-workflow/platformWorkflowComposition.js'
import {platformRequestSerializer} from './platform/account-context/operationDiagnostics.js'

const app = Fastify({ logger: {
  redact: ['req.headers.authorization', 'req.headers.cookie'],
  serializers:{req:platformRequestSerializer},
}, maxParamLength: 1024 })
const configuredPort = Number(process.env.PORT || 4000)
const appPort = Number.isInteger(configuredPort) && configuredPort > 0 ? configuredPort : 4000
let sqliteWriterLock: SqliteWriterLock | null = null

// 初始化Fastify插件
async function initPlugins() {
  await app.register(cors, {
    origin: (origin, callback) => callback(null, externalBrainPolicyService.isCorsOriginAllowed(origin)),
  })
  await app.register(multipart, {
    limits: {
      fileSize: 10 * 1024 * 1024, // 10MB
    },
  })
  await app.register(swagger, {
    openapi: {
      info: {
        title: 'FAMS API',
        description: 'Financial Asset Management System API',
        version: '1.0.0',
      },
      servers: [{ url: `http://localhost:${appPort}` }],
      components: {
        securitySchemes: {
          bearerAuth: { type: 'http', scheme: 'bearer' },
        },
      },
    },
  })
  await app.register(swaggerUi, { routePrefix: '/api-docs' })
}

// 注册路由
async function registerRoutes() {
  app.get('/health', async () => {
    const startedAt = new Date(Date.now() - Math.floor(process.uptime() * 1000)).toISOString()
    let database: 'ok' | 'failed' = 'ok'
    let operationHealth: Record<string, unknown> = {}
    let schedulerStatus: Record<string, unknown> | null = null
    let runtimeHealth: Record<string, unknown> | null = null
    try {
      await prisma.$queryRaw`SELECT 1`
      runtimeHealth = await runtimeHealthService.check({
        prisma,
        lightweight: true,
      })
      const [runningOperations, queuedOperations, activeFivdRRefresh] = await Promise.all([
        prisma.operation.count({ where: { status: 'running' } }),
        prisma.operation.count({ where: { status: 'queued' } }),
        prisma.operation.findFirst({
          where: {
            type: 'fivd_r_portfolio_refresh',
            status: { in: ['queued', 'running'] },
            cancelRequested: false,
          },
          select: {
            id: true,
            status: true,
            progressPct: true,
            progressMessage: true,
            requestedAt: true,
            startedAt: true,
          },
          orderBy: { requestedAt: 'desc' },
        }),
      ])
      operationHealth = {
        runningOperations,
        queuedOperations,
        activeFivdRRefresh,
      }
      schedulerStatus = await factsetRefreshScheduler.getStatus().catch(() => null)
    } catch {
      database = 'failed'
    }
    return {
      schemaVersion: 'fams.health.v1',
      status: database === 'ok' && (runtimeHealth as any)?.status !== 'critical' ? 'ok' : 'degraded',
      generatedAt: new Date().toISOString(),
      service: 'fams-backend',
      uptimeSeconds: Math.floor(process.uptime()),
      startedAt,
      database,
      runtimeHealth,
      operations: operationHealth,
      schedulers: {
        factsetRefresh: schedulerStatus,
        dailyPortfolioReview: await dailyReviewScheduler.getStatus().catch(() => null),
        alipayResearchWorkflow: await alipayResearchWorkflowScheduler.getStatus().catch(() => null),
        brokerReviewReminder: await brokerReviewReminderScheduler.getStatus().catch(() => null),
        industryCrowdingBackfill: await industryCrowdingBackfillScheduler.getStatus().catch(() => null),
        dividendLowVolV3Shadow: dividendLowVolV3ShadowScheduler.getStatus(),
        sqliteBackup: sqliteBackupService.getStatus(),
      },
    }
  })

  await app.register(assetRoutes, { prefix: '/api/v1/assets' })
  await app.register(templateRoutes, { prefix: '/api/v1/assets' })
  await app.register(positionRoutes, { prefix: '/api/v1/positions' })
  await app.register(transactionRoutes, { prefix: '/api/v1/transactions' })
  await app.register(portfolioRoutes, { prefix: '/api/v1/portfolios' })
  await app.register(analysisRoutes, { prefix: '/api/v1/analysis' })
  await app.register(backtestRoutes, { prefix: '/api/v1/backtest' })
  await app.register(portfolioBacktestRoutes, { prefix: '/api/v1/portfolio-backtest' })
  await app.register(formalReleaseRoutes, { prefix: '/api/v1/formal-release' })
  await app.register(alertRoutes, { prefix: '/api/v1/alerts' })
  await app.register(operationRoutes, { prefix: '/api/v1/operations' })
  await app.register(priceRoutes, { prefix: '/api/v1/prices' })
  await app.register(stockRoutes, { prefix: '/api/v1/stocks' })
  await app.register(strategyRoutes, { prefix: '/api/v1/strategy' })
  await app.register(relativeRotationRoutes, { prefix: '/api/v1/relative-rotation' })
  await app.register(externalBrainRoutes, { prefix: '/api/v1/external-brain' })
  await app.register(fundRoutes, { prefix: '/api/v1/fund' })
  await app.register(tagRoutes, { prefix: '/api/v1/tags' })
  await app.register(dailyReviewRoutes, { prefix: '/api/v1/daily-reviews' })
  await app.register(captureRoutes, { prefix: '/api/v1/captures' })
  await app.register(investmentWorkflowRoutes, { prefix: '/api/v1/investment-workflow' })
  // FSI-1: strategy catalog, three-layer assignment and the C4 forward shadow ledger.
  // Same prefix, additive only: the existing investment-workflow routes are untouched.
  await app.register(assetStrategyRoutes, { prefix: '/api/v1/investment-workflow' })
  await app.register(investmentPolicyRoutes, { prefix: '/api/v1/investment-policy' })
  await app.register(tradeLedgerRoutes, { prefix: '/api/v1/trade-ledger' })
  await app.register(portfolioExecutionRoutes, { prefix: '/api/v1/portfolio-execution' })
  await app.register(researchDividendLowVolV2Routes, { prefix: '/api/v1/research/dividend-low-vol-v2' })
  await app.register(researchDividendLowVolV3Routes, { prefix: '/api/v1/research/dividend-low-vol-v3' })
  await app.register(sinaUsMarketDataRoutes, { prefix: '/api/v1/market-data/sina-us' })

  // AI Agent相关路由
  await app.register(mcpRouter, { prefix: '/api/v1/mcp' })
  await app.register(portfolioMcpOAuthMetadataRouter)
  const platform = await composePlatformWorkflow(app, sqliteWriterLock ? prisma : undefined)
  await app.register(authRoutes,{prefix:'/api/v1/auth',onVerifiedLogin:platform?.onVerifiedLogin})
  if (process.env.FAMS_MCP_HTTP_ENABLED === 'true') {
    await app.register(publicPortfolioMcpHttpRouter, { prefix: '/mcp', platform })
  }
  await app.register(agentRouter, { prefix: '/api/v1/agents' })
  await app.register(workflowRouter, { prefix: '/api/v1/workflows' })

  // LLM 路由
  await app.register(llmRoutes, { prefix: '/api/v1/llm' })
  await app.register(chatRoutes, { prefix: '/api/v1/chat' })
}

// 错误处理
app.setErrorHandler(errorHandler)

// 启动服务
async function start() {
  try {
    if (databaseConfig.kind === 'sqlite' && databaseConfig.sqlitePath) {
      sqliteWriterLock = await acquireSqliteWriterLock(databaseConfig.sqlitePath)
    }
    await initializePrisma()
    await initPlugins()
    await registerRoutes()
    const recoveredOperations = await operationService.recoverInterruptedOperations({
      maxAgeMs: 12 * 60 * 60 * 1_000,
      expireOlder: true,
      take: 2,
    })
    if (recoveredOperations.recoveredCount > 0 || recoveredOperations.expiredCount > 0) {
      app.log.info({
        recoveredCount: recoveredOperations.recoveredCount,
        expiredCount: recoveredOperations.expiredCount,
        operationIds: recoveredOperations.operationIds,
      }, 'Reconciled interrupted operations with bounded startup recovery')
    }
    const recoveredReviews = await dailyReviewService.recoverInterruptedReviews()
    if (recoveredReviews.recoveredCount > 0) {
      app.log.info(recoveredReviews, 'Recovered interrupted daily portfolio reviews')
    }
    const recoveredPortfolioMcpReviews = await portfolioWorkflowFacade.recoverInterruptedReviews()
    if (recoveredPortfolioMcpReviews.recoveredCount > 0) {
      app.log.info(recoveredPortfolioMcpReviews, 'Recovered interrupted public portfolio MCP reviews')
    }

    const bindHost = process.env.FAMS_BIND_HOST?.trim() || '127.0.0.1'
    if (!new Set(['127.0.0.1', '::1', 'localhost']).has(bindHost)) {
      throw new Error(`Refusing unauthenticated FAMS API bind to non-loopback host '${bindHost}'`)
    }
    await app.listen({ port: appPort, host: bindHost })
    factsetRefreshScheduler.start(app.log)
    dailyReviewScheduler.start(app.log)
    alipayResearchWorkflowScheduler.start(app.log)
    brokerReviewReminderScheduler.start(app.log)
    industryCrowdingBackfillScheduler.start(app.log)
    dividendLowVolV3ShadowScheduler.start(app.log)
    sqliteBackupService.start(app.log)
    console.log(`🚀 FAMS API Server running at http://${bindHost}:${appPort}`)
    console.log(`📖 API Docs available at http://localhost:${appPort}/api-docs`)
    console.log(`🤖 MCP Router available at http://localhost:${appPort}/api/v1/mcp`)
    if (process.env.FAMS_MCP_HTTP_ENABLED === 'true') {
      console.log(`🔐 Portfolio MCP available at http://localhost:${appPort}/mcp`)
    }
  } catch (err) {
    await sqliteWriterLock?.release().catch(() => undefined)
    app.log.error(err)
    process.exit(1)
  }
}

// 优雅关闭
let shuttingDown = false
async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  factsetRefreshScheduler.stop()
  dailyReviewScheduler.stop()
  alipayResearchWorkflowScheduler.stop()
  brokerReviewReminderScheduler.stop()
  industryCrowdingBackfillScheduler.stop()
  dividendLowVolV3ShadowScheduler.stop()
  await sqliteBackupService.stop()
  await app.close().catch(() => undefined)
  await prisma.$disconnect().catch(() => undefined)
  await sqliteWriterLock?.release().catch(() => undefined)
}

process.on('SIGTERM', () => { void shutdown() })
process.on('SIGINT', () => { void shutdown() })

start()

export { app, prisma }
