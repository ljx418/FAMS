import type { FastifyInstance } from 'fastify';
import { readFileSync } from 'node:fs';

import { configuredDividendLowVolV3StudyService } from '../services/research/dividendLowVolV3StudyService.js';
import { configuredDividendLowVolV3RuntimeService } from '../services/research/dividendLowVolV3RuntimeService.js';
import { configuredDividendLowVolV3MaintenanceService } from '../services/research/dividendLowVolV3MaintenanceService.js';
import { configuredDividendLowVolV3BacktestDashboardService } from '../services/research/dividendLowVolV3BacktestDashboardService.js';
import { Stage7bError } from '../research/dividend-low-vol-stock-v3/studies/contracts.js';
import { Stage9aError } from '../research/dividend-low-vol-stock-v3/runtime/contracts.js';
import { MaintenanceError, type ObservationMetadata } from '../research/dividend-low-vol-stock-v3/maintenance/index.js';

const userIdOf = (value: unknown): string => typeof value === 'string' ? value : '';
const exactObjectBody = (value: unknown, keys: readonly string[], code = 'STAGE9B_REQUEST_EXACT_SET'): Record<string, unknown> => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Stage9aError(code, 'request body must be an object');
  const body = value as Record<string, unknown>;
  if (Object.keys(body).sort().join(',') !== [...keys].sort().join(',')) throw new Stage9aError(code, `request body must contain exactly: ${[...keys].sort().join(',')}`);
  return body;
};

const operationError = (error: unknown, reply: { code: (statusCode: number) => { send: (payload: unknown) => unknown } }): unknown => {
  if (error instanceof MaintenanceError) {
    return reply.code(422).send({ error: error.code, message: error.message });
  }
  if (error instanceof Stage9aError) {
    const statusCode = error.code === 'STAGE9A_RUN_NOT_FOUND' ? 404 : error.code === 'STAGE9A_LEASE_LOST' ? 409 : 422;
    return reply.code(statusCode).send({ error:error.code,message:error.message,details:error.details });
  }
  if (!(error instanceof Stage7bError)) throw error;
  const statusCode = error.code === 'STAGE7B_IDEMPOTENCY_CONFLICT' ? 409
    : error.code === 'STAGE7B_STUDY_NOT_FOUND' ? 404
      : 422;
  return reply.code(statusCode).send({ error: error.code, message: error.message, details: error.details });
};

export async function researchDividendLowVolV3Routes(app: FastifyInstance): Promise<void> {
  app.get('/backtest/dashboard', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      return reply.send(configuredDividendLowVolV3BacktestDashboardService().getDashboard(userIdOf(query['userId'])));
    } catch (error) { return operationError(error, reply); }
  });
  app.get('/backtest/cohort', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      return reply.send(configuredDividendLowVolV3BacktestDashboardService().getCohort(userIdOf(query['userId']), typeof query['entryDate'] === 'string' ? query['entryDate'] : ''));
    } catch (error) { return operationError(error, reply); }
  });
  app.get('/backtest/instruments/:symbol', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      const params = request.params as { symbol: string };
      return reply.send(configuredDividendLowVolV3BacktestDashboardService().getInstrumentSeries(userIdOf(query['userId']), params.symbol));
    } catch (error) { return operationError(error, reply); }
  });
  app.get('/maintenance/catalog', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      return reply.send(configuredDividendLowVolV3MaintenanceService().getCatalog(userIdOf(query['userId'])));
    } catch (error) { return operationError(error, reply); }
  });
  app.get('/maintenance/versions/:versionId/evidence', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      const params = request.params as { versionId: string };
      return reply.send(configuredDividendLowVolV3MaintenanceService().getVersionEvidence(userIdOf(query['userId']), params.versionId));
    } catch (error) { return operationError(error, reply); }
  });
  app.post('/maintenance/evaluate', async (request, reply) => {
    try {
      const body = exactObjectBody(request.body, ['userId', 'observations'], 'MAINTENANCE_REQUEST_EXACT_SET');
      return reply.send(configuredDividendLowVolV3MaintenanceService().evaluate(userIdOf(body['userId']), body['observations'] as ObservationMetadata[]));
    } catch (error) { return operationError(error, reply); }
  });
  app.post('/runtime/shadow-runs', async (request, reply) => {
    try { return reply.code(202).send(await configuredDividendLowVolV3RuntimeService().createAuthorizedShadowRun(exactObjectBody(request.body, ['userId','releaseAuditHash','instanceId','asOf']))); }
    catch (error) { return operationError(error, reply); }
  });
  app.post('/runtime/shadow-runs/:operationId/execute', async (request, reply) => {
    try {
      const body=exactObjectBody(request.body, ['userId']);
      const params=request.params as {operationId:string};
      return reply.send(await configuredDividendLowVolV3RuntimeService().executeAuthorizedShadowRun(userIdOf(body['userId']),params.operationId));
    }
    catch (error) { return operationError(error, reply); }
  });
  app.get('/runtime/instances/:instanceId/active-plan', async (request, reply) => {
    try { const query=request.query as Record<string,unknown>; const params=request.params as {instanceId:string}; return reply.send(await configuredDividendLowVolV3RuntimeService().getActivePlan(userIdOf(query['userId']),params.instanceId)); }
    catch (error) { return operationError(error, reply); }
  });
  app.post('/studies', async (request, reply) => {
    try {
      const body = request.body as Record<string, unknown>;
      const result = await configuredDividendLowVolV3StudyService().createStudyOperation({
        userId: userIdOf(body['userId']),
        releaseAuditHash: String(body['releaseAuditHash'] ?? ''),
        researchContractHash: String(body['researchContractHash'] ?? ''),
        inputSnapshotHash: String(body['inputSnapshotHash'] ?? ''),
        asOf: String(body['asOf'] ?? ''),
        clientIdempotencyKey: typeof body['idempotencyKey'] === 'string' ? body['idempotencyKey'] : undefined,
      });
      return reply.code(result['reused'] === true ? 200 : 202).send(result);
    } catch (error) { return operationError(error, reply); }
  });

  app.post('/studies/:studyId/retry', async (request, reply) => {
    try {
      const body = request.body as Record<string, unknown>;
      const params = request.params as { studyId: string };
      const result = await configuredDividendLowVolV3StudyService().retryPartialStudy(userIdOf(body['userId']), params.studyId);
      return reply.code(result['reused'] === true ? 200 : 202).send(result);
    } catch (error) { return operationError(error, reply); }
  });

  app.get('/releases/current', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      return await configuredDividendLowVolV3StudyService().getReleaseState(userIdOf(query['userId']));
    } catch (error) { return operationError(error, reply); }
  });

  app.post('/releases/:auditHash/transitions', async (request, reply) => {
    try {
      const body = request.body as Record<string, unknown>;
      const params = request.params as { auditHash: string };
      const result = await configuredDividendLowVolV3StudyService().transitionReleaseState({
        userId: userIdOf(body['userId']),
        releaseAuditHash: params.auditHash,
        target: String(body['target'] ?? '') as 'draft' | 'frozen_research' | 'research_accepted' | 'shadow_active' | 'paused' | 'retired',
        actor: String(body['actor'] ?? ''),
        reason: String(body['reason'] ?? ''),
        expectedPreviousEventHash: typeof body['expectedPreviousEventHash'] === 'string' ? body['expectedPreviousEventHash'] : null,
      });
      return reply.code(201).send(result);
    } catch (error) { return operationError(error, reply); }
  });

  app.get('/studies', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      return configuredDividendLowVolV3StudyService().listStudies(userIdOf(query['userId']), {
        cursor: typeof query['cursor'] === 'string' ? query['cursor'] : undefined,
        limit: typeof query['limit'] === 'string' ? Number(query['limit']) : undefined,
      });
    } catch (error) { return operationError(error, reply); }
  });

  app.get('/studies/:studyId', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      const params = request.params as { studyId: string };
      return configuredDividendLowVolV3StudyService().getStudy(userIdOf(query['userId']), params.studyId);
    } catch (error) { return operationError(error, reply); }
  });

  app.get('/studies/:studyId/artifacts', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      const params = request.params as { studyId: string };
      return configuredDividendLowVolV3StudyService().getArtifactManifest(userIdOf(query['userId']), params.studyId);
    } catch (error) { return operationError(error, reply); }
  });

  app.get('/studies/:studyId/artifacts/:artifact', async (request, reply) => {
    try {
      const query = request.query as Record<string, unknown>;
      const params = request.params as { studyId: string; artifact: string };
      const path = configuredDividendLowVolV3StudyService().resolveArtifact(userIdOf(query['userId']), params.studyId, params.artifact);
      reply.header('content-type', params.artifact.endsWith('.csv') ? 'text/csv; charset=utf-8' : 'application/json; charset=utf-8');
      return reply.send(readFileSync(path));
    } catch (error) { return operationError(error, reply); }
  });
}
