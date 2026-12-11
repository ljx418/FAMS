import type { FastifyInstance } from 'fastify'
import {
  portfolioExecutionFactService,
  type PortfolioExecutionAction,
  type PortfolioExecutionEventType,
  type PortfolioExecutionStatus,
} from '../services/allocation/portfolioExecutionFactService.js'

function userIdFrom(value: unknown) {
  const requested = typeof value === 'string' && value.trim() ? value.trim() : 'default'
  if (requested !== 'default') {
    const error = new Error('Local single-user execution facts only accept the server principal') as Error & { statusCode?: number; code?: string }
    error.statusCode = 403
    error.code = 'EXECUTION_FACT_LOCAL_PRINCIPAL_REQUIRED'
    throw error
  }
  return 'default'
}

const LOCAL_EXECUTION_PRINCIPAL = 'local_owner'

function errorResponse(error: unknown) {
  const typed = error as Error & { statusCode?: number; code?: string }
  return {
    statusCode: Number(typed.statusCode || 500),
    payload: {
      schemaVersion: 'portfolio.execution-fact.error.v1',
      code: typed.code || 'EXECUTION_FACT_FAILED',
      message: typed.message || 'Portfolio execution fact request failed',
      retryable: Number(typed.statusCode || 500) >= 500,
      permissionState: { canCreateOrder: false, orderCreateAllowed: false, formalTradingUnlocked: false, autoTradeUnlocked: false },
    },
  }
}

export async function portfolioExecutionRoutes(app: FastifyInstance) {
  app.post('/batches', async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>
    if (body.confirmed !== true) {
      return reply.code(400).send({
        code: 'EXECUTION_FACT_EXPLICIT_CONFIRMATION_REQUIRED',
        message: 'Explicit confirmation is required to create a manual execution fact batch',
        orderCreateAllowed: false,
      })
    }
    try {
      return await portfolioExecutionFactService.createBatch({
        userId: userIdFrom(body.userId),
        planHash: String(body.planHash || ''),
        legId: String(body.legId || ''),
        action: String(body.action || '') as PortfolioExecutionAction,
        symbol: String(body.symbol || ''),
        name: typeof body.name === 'string' ? body.name : '',
        intendedQuantity: body.intendedQuantity == null ? null : Number(body.intendedQuantity),
        intendedAmount: body.intendedAmount == null ? null : Number(body.intendedAmount),
        createdBy: LOCAL_EXECUTION_PRINCIPAL,
        idempotencyKey: String(body.idempotencyKey || ''),
      })
    } catch (error) {
      const response = errorResponse(error)
      return reply.code(response.statusCode).send(response.payload)
    }
  })

  app.post<{ Params: { batchId: string } }>('/batches/:batchId/events', async (request, reply) => {
    const body = (request.body || {}) as Record<string, unknown>
    if (body.confirmed !== true) {
      return reply.code(400).send({
        code: 'EXECUTION_FACT_EXPLICIT_CONFIRMATION_REQUIRED',
        message: 'Explicit confirmation is required to record a broker or platform fact',
        orderCreateAllowed: false,
      })
    }
    try {
      return await portfolioExecutionFactService.appendEvent({
        userId: userIdFrom(body.userId),
        batchId: request.params.batchId,
        expectedVersion: Number(body.expectedVersion),
        eventType: String(body.eventType || '') as PortfolioExecutionEventType,
        occurredAt: typeof body.occurredAt === 'string' ? body.occurredAt : undefined,
        confirmedBy: LOCAL_EXECUTION_PRINCIPAL,
        idempotencyKey: String(body.idempotencyKey || ''),
        payload: body.payload && typeof body.payload === 'object' && !Array.isArray(body.payload)
          ? body.payload as Record<string, unknown>
          : {},
      })
    } catch (error) {
      const response = errorResponse(error)
      return reply.code(response.statusCode).send(response.payload)
    }
  })

  app.get<{ Params: { batchId: string } }>('/batches/:batchId', async (request, reply) => {
    const query = (request.query || {}) as Record<string, unknown>
    try {
      return await portfolioExecutionFactService.getBatch(userIdFrom(query.userId), request.params.batchId)
    } catch (error) {
      const response = errorResponse(error)
      return reply.code(response.statusCode).send(response.payload)
    }
  })

  app.get('/batches', async (request, reply) => {
    const query = (request.query || {}) as Record<string, unknown>
    try {
      return await portfolioExecutionFactService.listBatches(userIdFrom(query.userId), {
        planHash: typeof query.planHash === 'string' ? query.planHash : undefined,
        status: typeof query.status === 'string' ? query.status as PortfolioExecutionStatus : undefined,
        limit: Number(query.limit || 50),
      })
    } catch (error) {
      const response = errorResponse(error)
      return reply.code(response.statusCode).send(response.payload)
    }
  })
}
