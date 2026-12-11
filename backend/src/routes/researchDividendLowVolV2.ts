import type { FastifyInstance, FastifyReply } from 'fastify'
import {
  DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
  DIVIDEND_LOW_VOL_V2_PROFILE,
  DividendLowVolV2ResearchError,
  dividendLowVolV2ResearchService,
} from '../services/research/dividendLowVolV2ResearchService.js'
import {
  dividendLowVolV2InteractiveBacktestService,
  type DividendLowVolInteractiveBacktestRequest,
} from '../services/research/dividendLowVolV2InteractiveBacktestService.js'

const boundarySchema = {
  type: 'object',
  additionalProperties: false,
  required: ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed', 'databaseWrites', 'brokerApiCalls'],
  properties: {
    formalTradingUnlocked: { const: false },
    autoTradeUnlocked: { const: false },
    canCreateOrder: { const: false },
    orderCreateAllowed: { const: false },
    databaseWrites: { const: false },
    brokerApiCalls: { const: false },
  },
} as const

const jobSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['schemaVersion', 'jobId', 'profile', 'status', 'createdAt', 'startedAt', 'completedAt', 'failure', 'artifactCount', 'executionBoundary'],
  properties: {
    schemaVersion: { const: 'fams.dividend-low-vol-v2.run.v1' },
    jobId: { type: 'string' },
    profile: { const: DIVIDEND_LOW_VOL_V2_PROFILE },
    status: { type: 'string', enum: ['queued', 'running', 'completed', 'failed'] },
    createdAt: { type: 'string' },
    startedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    completedAt: { anyOf: [{ type: 'string' }, { type: 'null' }] },
    failure: { anyOf: [{ type: 'object', additionalProperties: true }, { type: 'null' }] },
    artifactCount: { type: 'integer', minimum: 0 },
    executionBoundary: boundarySchema,
  },
} as const

const errorSchema = {
  type: 'object',
  additionalProperties: false,
  required: ['code', 'message', 'executionBoundary'],
  properties: {
    code: { type: 'string' },
    message: { type: 'string' },
    details: { type: 'object', additionalProperties: true },
    executionBoundary: boundarySchema,
  },
} as const

function statusForCode(code: string): number {
  if (code === 'JOB_NOT_FOUND' || code === 'ARTIFACT_NOT_FOUND') return 404
  if (code === 'BUSY' || code === 'CONFLICT') return 409
  if (code.startsWith('INVALID_') || code === 'PATH_OUTSIDE_ALLOWLIST' || code === 'SOURCE_NOT_ALLOWLISTED') return 400
  return 500
}

function sendResearchError(reply: FastifyReply, error: unknown) {
  if (error instanceof DividendLowVolV2ResearchError) {
    return reply.code(statusForCode(error.code)).send({
      code: error.code,
      message: error.message,
      ...(error.details ? { details: error.details } : {}),
      executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
    })
  }
  return reply.code(500).send({
    code: 'RESEARCH_SERVICE_ERROR',
    message: 'The read-only research service could not complete the request.',
    executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
  })
}

export async function researchDividendLowVolV2Routes(app: FastifyInstance) {
  app.setErrorHandler((error, _request, reply) => {
    if (error.validation) {
      return reply.code(400).send({
        code: 'INVALID_REQUEST',
        message: 'Request does not match the read-only research API schema.',
        details: { fields: error.validation.map((item) => item.instancePath || item.params?.missingProperty || 'request') },
        executionBoundary: DIVIDEND_LOW_VOL_V2_EXECUTION_BOUNDARY,
      })
    }
    return sendResearchError(reply, error)
  })

  app.get('/spec', {
    schema: {
      tags: ['research'],
      summary: 'Read the frozen dividend-low-vol v2 research specification and accepted evidence',
      response: { 200: { type: 'object', required: ['schemaVersion', 'profile', 'executionBoundary'], additionalProperties: true }, 500: errorSchema },
    },
  }, async (_request, reply) => {
    try {
      return dividendLowVolV2ResearchService.getSpec()
    } catch (error) {
      return sendResearchError(reply, error)
    }
  })

  app.post('/interactive-backtest', {
    schema: {
      tags: ['research'],
      summary: 'Run a read-only date-sliced H0-H3 backtest against the frozen 512890 qfq input',
      body: {
        type: 'object',
        additionalProperties: false,
        required: ['startDate', 'endDate', 'observationDate'],
        properties: {
          startDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          endDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          observationDate: { type: 'string', pattern: '^\\d{4}-\\d{2}-\\d{2}$' },
          initialCapital: { type: 'number', minimum: 1000, maximum: 100000000, default: 100000 },
        },
      },
      response: {
        200: {
          type: 'object',
          additionalProperties: true,
          required: [
            'schemaVersion',
            'generatedAt',
            'request',
            'availablePeriod',
            'actualPeriod',
            'observation',
            'methodology',
            'strategies',
            'sensitivityConfig',
            'dataTruthAudit',
            'blockers',
            'executionBoundary',
          ],
          properties: {
            schemaVersion: { const: 'fams.dividend-low-vol-v2.interactive-backtest.v1' },
            generatedAt: { type: 'string' },
            request: { type: 'object', additionalProperties: true },
            availablePeriod: { type: 'object', additionalProperties: true },
            actualPeriod: { type: 'object', additionalProperties: true },
            observation: { type: 'object', additionalProperties: true },
            methodology: { type: 'object', additionalProperties: true },
            strategies: { type: 'array', items: { type: 'object', additionalProperties: true } },
            sensitivityConfig: { type: 'object', additionalProperties: true },
            dataTruthAudit: { type: 'object', additionalProperties: true },
            blockers: { type: 'array', items: { type: 'object', additionalProperties: true } },
            executionBoundary: boundarySchema,
          },
        },
        400: errorSchema,
        500: errorSchema,
      },
    },
  }, async (request, reply) => {
    try {
      return dividendLowVolV2InteractiveBacktestService.run(request.body as DividendLowVolInteractiveBacktestRequest)
    } catch (error) {
      return sendResearchError(reply, error)
    }
  })

  app.get('/runs', {
    schema: {
      tags: ['research'],
      summary: 'List isolated offline research runs',
      response: {
        200: {
          type: 'object',
          additionalProperties: false,
          required: ['schemaVersion', 'runs', 'executionBoundary'],
          properties: {
            schemaVersion: { const: 'fams.dividend-low-vol-v2.run-list.v1' },
            runs: { type: 'array', items: jobSchema },
            executionBoundary: boundarySchema,
          },
        },
      },
    },
  }, async () => dividendLowVolV2ResearchService.listRuns())

  app.post('/runs', {
    schema: {
      tags: ['research'],
      summary: 'Start the frozen Stage 4 backtest in a server-generated audit directory',
      body: {
        type: 'object',
        additionalProperties: false,
        properties: { profile: { type: 'string', default: DIVIDEND_LOW_VOL_V2_PROFILE } },
      },
      response: { 202: jobSchema, 400: errorSchema, 409: errorSchema, 500: errorSchema },
    },
  }, async (request, reply) => {
    try {
      const body = (request.body || {}) as { profile?: string }
      const job = dividendLowVolV2ResearchService.startBacktest(body.profile)
      return reply.code(202).send(job)
    } catch (error) {
      return sendResearchError(reply, error)
    }
  })

  app.get('/runs/:jobId', {
    schema: {
      tags: ['research'],
      summary: 'Read one isolated research run status',
      params: { type: 'object', additionalProperties: false, required: ['jobId'], properties: { jobId: { type: 'string' } } },
      response: { 200: jobSchema, 400: errorSchema, 404: errorSchema, 500: errorSchema },
    },
  }, async (request, reply) => {
    try {
      const { jobId } = request.params as { jobId: string }
      return dividendLowVolV2ResearchService.getRun(jobId)
    } catch (error) {
      return sendResearchError(reply, error)
    }
  })

  app.get('/runs/:jobId/artifacts', {
    schema: {
      tags: ['research'],
      summary: 'List enumerated artifacts for a completed run',
      params: { type: 'object', additionalProperties: false, required: ['jobId'], properties: { jobId: { type: 'string' } } },
      response: { 200: { type: 'object', required: ['schemaVersion', 'jobId', 'artifacts', 'executionBoundary'], additionalProperties: true }, 400: errorSchema, 404: errorSchema, 409: errorSchema, 500: errorSchema },
    },
  }, async (request, reply) => {
    try {
      const { jobId } = request.params as { jobId: string }
      return dividendLowVolV2ResearchService.listArtifacts(jobId)
    } catch (error) {
      return sendResearchError(reply, error)
    }
  })

  app.get('/runs/:jobId/artifacts/:artifactId', {
    schema: {
      tags: ['research'],
      summary: 'Read one allowlisted artifact by stable artifact id',
      params: {
        type: 'object',
        additionalProperties: false,
        required: ['jobId', 'artifactId'],
        properties: { jobId: { type: 'string' }, artifactId: { type: 'string' } },
      },
      response: { 200: { type: 'object', required: ['schemaVersion', 'jobId', 'artifact', 'content', 'executionBoundary'], additionalProperties: true }, 400: errorSchema, 404: errorSchema, 409: errorSchema, 500: errorSchema },
    },
  }, async (request, reply) => {
    try {
      const { jobId, artifactId } = request.params as { jobId: string; artifactId: string }
      return dividendLowVolV2ResearchService.getArtifact(jobId, artifactId)
    } catch (error) {
      return sendResearchError(reply, error)
    }
  })

  app.post('/runs/:jobId/verify', {
    schema: {
      tags: ['research'],
      summary: 'Verify all run artifacts against the run-local SHA-256 manifest',
      params: { type: 'object', additionalProperties: false, required: ['jobId'], properties: { jobId: { type: 'string' } } },
      body: { type: 'object', additionalProperties: false, maxProperties: 0 },
      response: { 200: { type: 'object', required: ['schemaVersion', 'jobId', 'verified', 'checkedArtifactCount', 'failures', 'executionBoundary'], additionalProperties: true }, 400: errorSchema, 404: errorSchema, 409: errorSchema, 500: errorSchema },
    },
  }, async (request, reply) => {
    try {
      const { jobId } = request.params as { jobId: string }
      return dividendLowVolV2ResearchService.verifyArtifacts(jobId)
    } catch (error) {
      return sendResearchError(reply, error)
    }
  })
}
