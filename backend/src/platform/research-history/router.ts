/**
 * Read-only HTTP adapter for the G1 research workspace.
 *
 * Fixed routes (contract v1.1 section 3):
 *   GET /api/v1/research-history
 *   GET /api/v1/research-history/:strategyKey
 *   GET /api/v1/research-history/:strategyKey/evidence/:evidenceId
 *
 * The router never derives identity from a query string or a header. The authenticated context
 * is supplied by the host application through `resolveContext`; the isolated preview server
 * injects one fixed reviewer instead of accepting an arbitrary caller identity.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  RESEARCH_HISTORY_EXECUTION_BOUNDARY,
  RESEARCH_HISTORY_SCHEMA_VERSION,
  ResearchHistoryError,
  type ResearchHistoryContext,
} from './contracts.js';
import type { ResearchHistoryService } from './service.js';

export type ResearchHistoryRouterOptions = {
  service: ResearchHistoryService;
  /** Produces the authenticated context. Must not read identity from the request. */
  resolveContext: (request: FastifyRequest) => ResearchHistoryContext | Promise<ResearchHistoryContext>;
};

export const RESEARCH_HISTORY_ROUTE_PREFIX = '/api/v1/research-history';

export type ResearchHistoryRouteKind = 'catalog' | 'detail' | 'evidence' | null;

/** Classifies a request path so the host can answer 405 instead of a generic 404. */
export function researchHistoryRouteKind(pathname: string): ResearchHistoryRouteKind {
  if (pathname === RESEARCH_HISTORY_ROUTE_PREFIX) return 'catalog';
  if (!pathname.startsWith(`${RESEARCH_HISTORY_ROUTE_PREFIX}/`)) return null;
  const rest = pathname.slice(RESEARCH_HISTORY_ROUTE_PREFIX.length + 1).split('/');
  if (rest.length === 1 && rest[0]) return 'detail';
  if (rest.length === 3 && rest[0] && rest[1] === 'evidence' && rest[2]) return 'evidence';
  return null;
}

/**
 * Reads one single-valued query parameter.
 *
 * A repeated parameter is refused with 400 instead of being silently ignored or resolved to
 * an arbitrary value: the read model must never depend on which duplicate happened to win.
 */
function queryValue(request: FastifyRequest, key: string): string | null {
  const query = request.query as Record<string, unknown> | undefined;
  const value = query?.[key];
  if (value === undefined || value === null) return null;
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) {
    throw new ResearchHistoryError('INVALID_QUERY_PARAMETER', 400, `query parameter ${key} was supplied more than once; only a single value is accepted`);
  }
  throw new ResearchHistoryError('INVALID_QUERY_PARAMETER', 400, `query parameter ${key} must be a single value`);
}

function fail(reply: FastifyReply, error: ResearchHistoryError): FastifyReply {
  return reply
    .code(error.status)
    .header('Cache-Control', 'no-store')
    .send({ code: error.code, message: error.message, retryable: false });
}

export async function registerResearchHistoryRoutes(app: FastifyInstance, options: ResearchHistoryRouterOptions): Promise<void> {
  const { service, resolveContext } = options;

  app.get(RESEARCH_HISTORY_ROUTE_PREFIX, async (request, reply) => {
    try {
      const context = await resolveContext(request);
      const catalog = await service.catalog(context);
      return reply.header('Cache-Control', 'no-store').send({
        ...catalog,
        schemaVersion: RESEARCH_HISTORY_SCHEMA_VERSION,
        boundary: RESEARCH_HISTORY_EXECUTION_BOUNDARY,
      });
    } catch (error) {
      if (error instanceof ResearchHistoryError) return fail(reply, error);
      throw error;
    }
  });

  app.get(`${RESEARCH_HISTORY_ROUTE_PREFIX}/:strategyKey`, async (request, reply) => {
    try {
      const context = await resolveContext(request);
      const params = request.params as { strategyKey: string };
      const detail = await service.detail(context, {
        strategyKey: params.strategyKey,
        versionId: queryValue(request, 'version'),
        scenarioId: queryValue(request, 'scenario'),
        start: queryValue(request, 'start'),
        end: queryValue(request, 'end'),
      });
      return reply.header('Cache-Control', 'no-store').send(detail);
    } catch (error) {
      if (error instanceof ResearchHistoryError) return fail(reply, error);
      throw error;
    }
  });

  app.get(`${RESEARCH_HISTORY_ROUTE_PREFIX}/:strategyKey/evidence/:evidenceId`, async (request, reply) => {
    try {
      const context = await resolveContext(request);
      const params = request.params as { strategyKey: string; evidenceId: string };
      const download = queryValue(request, 'download') === '1';
      const payload = await service.evidence(context, {
        strategyKey: params.strategyKey,
        evidenceId: params.evidenceId,
        download,
      });
      if (download) {
        return reply
          .header('Content-Type', 'text/plain; charset=utf-8')
          .header('X-Content-Type-Options', 'nosniff')
          .header('Content-Disposition', `attachment; filename="${payload.evidenceId}.txt"`)
          .header('Cache-Control', 'no-store')
          .send(payload.text ?? '');
      }
      return reply.header('Cache-Control', 'no-store').send(payload);
    } catch (error) {
      if (error instanceof ResearchHistoryError) return fail(reply, error);
      throw error;
    }
  });
}
