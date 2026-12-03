import { FastifyInstance } from 'fastify'
import { operationService } from '../services/operation/operationService.js'
import { positionService } from '../services/position/positionService.js'
import { volatilitySleeveService } from '../services/volatility-sleeve/volatilitySleeveService.js'

const POSITION_READ_CACHE_TTL_MS = 2 * 60_000
const positionReadCache = new Map<string, { expiresAt: number; value: Promise<unknown> }>()

const cachedPositionRead = async <T>(key: string, loader: () => Promise<T>): Promise<T> => {
  const existing = positionReadCache.get(key)
  if (existing && existing.expiresAt > Date.now()) return existing.value as Promise<T>
  const value = loader().catch((error) => {
    positionReadCache.delete(key)
    throw error
  })
  positionReadCache.set(key, { expiresAt: Date.now() + POSITION_READ_CACHE_TTL_MS, value })
  return value
}

const invalidatePositionReads = (userId?: string) => {
  for (const key of positionReadCache.keys()) {
    if (!userId || key.endsWith(`:${userId}`)) positionReadCache.delete(key)
  }
}

const numericPositionFields = {
  quantity: { type: 'number', minimum: 0 },
  avgCost: { type: 'number', minimum: 0 },
  currentPrice: { type: 'number', minimum: 0 },
  costBasis: { type: 'number', minimum: 0 },
  marketValue: { type: 'number', minimum: 0 },
  unrealizedPnl: { type: 'number' },
  stopLoss: { type: ['number', 'null'] },
  takeProfit: { type: ['number', 'null'] },
}

const tagArraySchema = {
  type: 'array',
  items: { type: 'string', minLength: 1 },
}

const createPositionSchema = {
  body: {
    type: 'object',
    required: ['userId', 'assetId', 'quantity', 'avgCost'],
    additionalProperties: false,
    properties: {
      userId: { type: 'string', minLength: 1 },
      assetId: { type: 'string', minLength: 1 },
      quantity: numericPositionFields.quantity,
      avgCost: numericPositionFields.avgCost,
      tags: tagArraySchema,
      labels: tagArraySchema,
      stopLoss: numericPositionFields.stopLoss,
      takeProfit: numericPositionFields.takeProfit,
    },
  },
}

const updatePositionSchema = {
  params: {
    type: 'object',
    required: ['id'],
    properties: {
      id: { type: 'string', minLength: 1 },
    },
  },
  body: {
    type: 'object',
    minProperties: 1,
    additionalProperties: false,
    properties: {
      ...numericPositionFields,
      tags: tagArraySchema,
      labels: tagArraySchema,
    },
  },
}

const manualBuyPositionSchema = {
  body: {
    type: 'object',
    required: ['userId', 'input'],
    additionalProperties: false,
    properties: {
      userId: { type: 'string', minLength: 1 },
      input: { type: 'string', minLength: 1 },
      name: { type: 'string' },
      assetType: { type: 'string', enum: ['stock', 'fund', 'bond', 'gold', 'cash', 'crypto', 'etf', 'reit'] },
      amount: { type: 'number', minimum: 0 },
      quantity: { type: 'number', minimum: 0 },
      price: { type: 'number', minimum: 0 },
      fee: { type: 'number', minimum: 0 },
      tags: tagArraySchema,
      notes: { type: 'string' },
      executedAt: { type: 'string' },
    },
  },
}

export async function positionRoutes(app: FastifyInstance) {
  // 获取仓位列表
  app.get('/', async (request) => {
    const { userId, status, assetType, tags, page, limit } = request.query as any
    return positionService.getPositions(userId, { status, assetType, tags, page, limit })
  })

  app.post('/manual-buy', { schema: manualBuyPositionSchema }, async (request) => {
    const { userId, ...data } = request.body as any
    const result = await positionService.createManualBuyPosition(userId, data)
    invalidatePositionReads(userId)
    return result
  })

  app.get('/allocation-plan/:userId', async (request) => {
    const { userId } = request.params as { userId: string }
    return cachedPositionRead(`allocation:${userId}`, () => positionService.getApprovedAllocationPlan(userId))
  })

  app.post('/allocation-policy/:userId/confirm-permanent', async (request, reply) => {
    const { userId } = request.params as { userId: string }
    const body = request.body as Record<string, unknown>
    try {
      const result = await positionService.confirmPermanentAllocationStrategy(userId, {
        confirmed: body.confirmed === true,
        confirmedBy: typeof body.confirmedBy === 'string' ? body.confirmedBy : '',
      })
      invalidatePositionReads(userId)
      return result
    } catch (error) {
      const statusCode = Number((error as Error & { statusCode?: number }).statusCode || 500)
      return reply.code(statusCode).send({
        code: statusCode === 409 ? 'ALIPAY_STRATEGY_TRANSITION_NOT_AVAILABLE' : 'ALIPAY_STRATEGY_TRANSITION_FAILED',
        message: error instanceof Error ? error.message : '组合策略确认失败',
        formalTradingUnlocked: false,
        autoTradeUnlocked: false,
        canCreateOrder: false,
        orderCreateAllowed: false,
      })
    }
  })

  app.get('/:id/sleeves', async (request) => {
    const { id } = request.params as { id: string }
    const query = request.query as Record<string, string | undefined>
    return volatilitySleeveService.getLedger(query.userId || 'default', id, 50)
  })

  app.post('/:id/sleeves/activate', async (request) => {
    const { id } = request.params as { id: string }
    const body = request.body as Record<string, unknown>
    return volatilitySleeveService.activateAllocation({
      userId: typeof body.userId === 'string' ? body.userId : 'default',
      positionId: id,
      backtestId: String(body.backtestId || ''),
      confirmedRatio: typeof body.confirmedRatio === 'number' ? body.confirmedRatio : undefined,
      strategyProfile: body.strategyProfile === 'strict' ? 'strict' : body.strategyProfile === 'conservative' ? 'conservative' : undefined,
    })
  })

  app.post('/:id/sleeves/transfer', async (request) => {
    const { id } = request.params as { id: string }
    const body = request.body as Record<string, unknown>
    const direction = String(body.direction || '')
    if (!['core_to_volatility', 'volatility_to_core', 'cash_in', 'cash_out'].includes(direction)) {
      throw new Error('Invalid sleeve transfer direction')
    }
    return volatilitySleeveService.transfer({
      userId: typeof body.userId === 'string' ? body.userId : 'default',
      positionId: id,
      direction: direction as 'core_to_volatility' | 'volatility_to_core' | 'cash_in' | 'cash_out',
      amount: Number(body.amount),
      expectedVersion: typeof body.expectedVersion === 'number' ? body.expectedVersion : undefined,
      notes: typeof body.notes === 'string' ? body.notes : undefined,
    })
  })

  app.get('/:id/sleeves/ledger', async (request) => {
    const { id } = request.params as { id: string }
    const query = request.query as Record<string, string | undefined>
    return volatilitySleeveService.getLedger(
      query.userId || 'default',
      id,
      Math.max(1, Math.min(1000, Number(query.limit || 200))),
    )
  })

  // 获取单个仓位
  app.get('/:id', async (request) => {
    const { id } = request.params as any
    return positionService.getPosition(id)
  })

  // 创建仓位
  app.post('/', { schema: createPositionSchema }, async (request) => {
    const { userId, assetId, quantity, avgCost, tags, labels, stopLoss, takeProfit } = request.body as any
    const result = await positionService.createPosition(userId, { assetId, quantity, avgCost, tags, labels, stopLoss, takeProfit })
    invalidatePositionReads(userId)
    return result
  })

  // 更新仓位
  app.put('/:id', { schema: updatePositionSchema }, async (request) => {
    const { id } = request.params as any
    const data = request.body as any
    const result = await positionService.updatePosition(id, data)
    invalidatePositionReads()
    return result
  })

  app.patch('/:id', { schema: updatePositionSchema }, async (request) => {
    const { id } = request.params as any
    const data = request.body as any
    const result = await positionService.updatePosition(id, data)
    invalidatePositionReads()
    return result
  })

  // 删除单个仓位
  app.delete('/:id', async (request) => {
    const { id } = request.params as any
    const result = await positionService.deletePosition(id)
    invalidatePositionReads()
    return result
  })

  // 清空所有仓位
  app.delete('/', async (request) => {
    const { userId } = request.query as any
    if (!userId) {
      throw new Error('userId is required')
    }
    const result = await positionService.clearAllPositions(userId)
    invalidatePositionReads(userId)
    return result
  })

  // 批量保存仓位
  app.post('/save', async (request) => {
    const { userId, positions } = request.body as any
    if (!userId || !positions) {
      throw new Error('userId and positions are required')
    }
    const result = await positionService.batchSavePositions(userId, positions)
    invalidatePositionReads(userId)
    return result
  })

  // 同步仓位：统一进入异步 Operation，避免绕过任务中心
  app.post('/sync', async (request) => {
    const { userId } = request.body as any
    if (!userId) {
      throw new Error('userId is required')
    }
    return operationService.startRefreshPricesOperation({ userId })
  })

  // 平仓
  app.post('/:id/close', async (request) => {
    const { id } = request.params as any
    const result = await positionService.closePosition(id)
    invalidatePositionReads()
    return result
  })

  // 刷新价格
  app.post('/refresh-prices', async (request) => {
    const { userId } = request.body as any
    if (!userId) {
      throw new Error('userId is required')
    }
    return operationService.startRefreshPricesOperation({ userId })
  })

  app.get('/targets/:userId', async (request) => {
    const { userId } = request.params as any
    return cachedPositionRead(`targets:${userId}`, () => positionService.getPositionTargets(userId))
  })

  app.put('/targets/:userId/:tag', async (request) => {
    const { userId, tag } = request.params as any
    const { targetValue } = request.body as any
    const result = await positionService.updatePositionTarget(userId, decodeURIComponent(tag), Number(targetValue))
    invalidatePositionReads(userId)
    return result
  })

  // 计算止损止盈
  app.get('/:id/analysis', async (request) => {
    const { id } = request.params as any
    return positionService.calculateStopLossTakeProfit(id)
  })

  // 按标签分组获取仓位（粮仓可视化）
  app.get('/by-tag/:userId', async (request) => {
    const { userId } = request.params as any
    return cachedPositionRead(`by-tag:${userId}`, () => positionService.getPositionsByTag(userId))
  })
}
