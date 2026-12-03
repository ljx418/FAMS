/**
 * Platform read-only research-history routes.
 *
 * Contract: FAMS mainline integration contract v1.1 section 5 (只读API身份和数据来源).
 *
 * The accepted G1 research-history service is reused unchanged; the routes below keep the
 * same paths, the same query parameters and the same answers. This module adds the
 * platform session bootstrap in front of them, the per request resolution of the service
 * (so a restored input root becomes readable without a restart) and the "the admitted input
 * root is unusable" answer (503) that keeps a broken root from taking the whole normal
 * application down.
 *
 * Identity is never taken from the request: the in-process presentation host authenticates
 * the caller before the request is routed here and attaches the verified principal to the
 * raw request. A caller can therefore never grant itself a principal, a scope or an account.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  RESEARCH_HISTORY_EXECUTION_BOUNDARY,
  RESEARCH_HISTORY_READ_SCOPE,
  RESEARCH_HISTORY_SCHEMA_VERSION,
  ResearchHistoryError,
  type ResearchHistoryContext,
  type ResearchHistoryPrincipal,
} from '../platform/research-history/contracts.js';
import { RESEARCH_HISTORY_ROUTE_PREFIX } from '../platform/research-history/router.js';
import type { ResearchHistoryService } from '../platform/research-history/service.js';

/** The fixed bootstrap route. */
export const READ_ONLY_SESSION_ROUTE = `${RESEARCH_HISTORY_ROUTE_PREFIX}/session`;

/** The host-only session cookie. */
export const READ_ONLY_COOKIE_NAME = 'fams_readonly';

/** The absolute session lifetime. A restart or a revoke invalidates the session. */
export const READ_ONLY_SESSION_TTL_MS = 8 * 60 * 60 * 1000;

/** The key the verified principal is attached to on the raw node request. */
export const READ_ONLY_PRINCIPAL_KEY = Symbol('fams.mainline.readOnlyPrincipal');

/** The error the host raises before a request is ever routed. */
export class PlatformReadOnlyError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message?: string,
  ) {
    super(message ?? code);
    this.name = 'PlatformReadOnlyError';
  }
}

/** Reads the principal the host attached after it authenticated the caller. */
export function readOnlyPrincipal(request: FastifyRequest): ResearchHistoryPrincipal | null {
  const raw = request.raw as unknown as Record<symbol, unknown>;
  const principal = raw?.[READ_ONLY_PRINCIPAL_KEY];
  if (!principal || typeof principal !== 'object') return null;
  return principal as ResearchHistoryPrincipal;
}

export type ReadOnlySessionTicket = {
  /** The opaque, random session value. It is only ever delivered inside the cookie. */
  cookieValue: string;
  expiresAt: string;
  /** A non-secret counter the client binds its caches to. */
  generation: number;
  scopes: readonly string[];
};

export type ReadOnlySessionIssuer = (request: FastifyRequest) => ReadOnlySessionTicket | Promise<ReadOnlySessionTicket>;

export type PlatformResearchHistoryOptions = {
  /**
   * The accepted G1 service. `null` when the admitted input root is unusable; the routes
   * then answer 503 for this feature only and never take the other pages down.
   */
  service?: ResearchHistoryService | null;
  /**
   * Resolves the service per request. The host uses it so that a root that was missing
   * and is restored later becomes readable without a restart of the host.
   */
  resolveService?: () => { service: ResearchHistoryService | null; reason?: string | null };
  /** Why the service is unavailable. It never contains an absolute filesystem path. */
  unavailableReason?: string | null;
  /** Issues a session. It validates the Origin and the Host before it issues anything. */
  issueSession?: ReadOnlySessionIssuer;
  /** True when the request reached the host over TLS; the cookie then carries `Secure`. */
  isSecureRequest?: (request: FastifyRequest) => boolean;
  /**
   * The absolute session lifetime in milliseconds. It must match the lifetime the host
   * enforces, so the cookie and the server side record expire at the same instant.
   */
  sessionTtlMs?: number;
};

function noStore(reply: FastifyReply): FastifyReply {
  return reply.header('Cache-Control', 'no-store');
}

function fail(reply: FastifyReply, error: PlatformReadOnlyError): FastifyReply {
  return noStore(reply).code(error.status).send({ code: error.code, message: error.message, retryable: false });
}

export async function registerPlatformResearchHistoryRoutes(
  app: FastifyInstance,
  options: PlatformResearchHistoryOptions,
): Promise<void> {
  if (options.issueSession) {
    app.post(READ_ONLY_SESSION_ROUTE, async (request, reply) => {
      try {
        const ticket = await options.issueSession!(request);
        const secure = options.isSecureRequest?.(request) ? '; Secure' : '';
        const ttlMs = options.sessionTtlMs ?? READ_ONLY_SESSION_TTL_MS;
        const maxAge = Math.floor(ttlMs / 1000);
        // The cookie value is host only, HttpOnly, SameSite=Strict and scoped to the API
        // prefix. The session value itself is never written into the response body.
        return noStore(reply)
          .header('Set-Cookie', `${READ_ONLY_COOKIE_NAME}=${ticket.cookieValue}; Path=/api/v1/; HttpOnly; SameSite=Strict; Max-Age=${maxAge}${secure}`)
          .code(200)
          .send({
            generation: ticket.generation,
            expiresAt: ticket.expiresAt,
            scopes: ticket.scopes,
            boundary: RESEARCH_HISTORY_EXECUTION_BOUNDARY,
          });
      } catch (error) {
        if (error instanceof PlatformReadOnlyError) return fail(reply, error);
        throw error;
      }
    });
  }

  /**
   * The service of the request.
   *
   * It is resolved per request, so a restored input root becomes readable without a
   * restart. A root that is still unusable answers 503 for this feature only and never
   * takes the other pages down.
   */
  const resolve = (): { service: ResearchHistoryService | null; reason: string | null } => {
    if (options.resolveService) {
      const resolved = options.resolveService();
      return {
        service: resolved.service,
        reason: resolved.reason ?? options.unavailableReason ?? null,
      };
    }
    return {
      service: options.service ?? null,
      reason: options.unavailableReason ?? null,
    };
  };

  const unavailable = async (reply: FastifyReply, reason: string | null) => noStore(reply)
    .code(503)
    .send({
      code: 'INPUT_NOT_AVAILABLE',
      message: reason ?? '准入的只读展示输入当前不可用；本功能不可用，其余功能不受影响。',
      retryable: true,
    });

  const contextOf = (request: FastifyRequest): ResearchHistoryContext => {
    const principal = readOnlyPrincipal(request);
    if (!principal) {
      // The host authenticates before routing. Reaching this point without a principal
      // means the request bypassed the host, which is refused instead of being trusted.
      throw new ResearchHistoryError('PRINCIPAL_REQUIRED', 401, 'a valid read-only session is required');
    }
    return { principal };
  };

  app.get(RESEARCH_HISTORY_ROUTE_PREFIX, async (request, reply) => {
    const resolved = resolve();
    if (!resolved.service) return unavailable(reply, resolved.reason);
    try {
      const catalog = await resolved.service.catalog(contextOf(request));
      return noStore(reply).send({
        ...catalog,
        schemaVersion: RESEARCH_HISTORY_SCHEMA_VERSION,
        boundary: RESEARCH_HISTORY_EXECUTION_BOUNDARY,
      });
    } catch (error) {
      if (error instanceof ResearchHistoryError) {
        return noStore(reply).code(error.status).send({ code: error.code, message: error.message, retryable: false });
      }
      throw error;
    }
  });

  app.get(`${RESEARCH_HISTORY_ROUTE_PREFIX}/:strategyKey`, async (request, reply) => {
    const resolved = resolve();
    if (!resolved.service) return unavailable(reply, resolved.reason);
    try {
      const params = request.params as { strategyKey: string };
      const detail = await resolved.service.detail(contextOf(request), {
        strategyKey: params.strategyKey,
        versionId: singleQuery(request, 'version'),
        scenarioId: singleQuery(request, 'scenario'),
        start: singleQuery(request, 'start'),
        end: singleQuery(request, 'end'),
      });
      return noStore(reply).send(detail);
    } catch (error) {
      if (error instanceof ResearchHistoryError) {
        return noStore(reply).code(error.status).send({ code: error.code, message: error.message, retryable: false });
      }
      throw error;
    }
  });

  app.get(`${RESEARCH_HISTORY_ROUTE_PREFIX}/:strategyKey/evidence/:evidenceId`, async (request, reply) => {
    const resolved = resolve();
    if (!resolved.service) return unavailable(reply, resolved.reason);
    try {
      const params = request.params as { strategyKey: string; evidenceId: string };
      const download = singleQuery(request, 'download') === '1';
      const payload = await resolved.service.evidence(contextOf(request), {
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
      return noStore(reply).send(payload);
    } catch (error) {
      if (error instanceof ResearchHistoryError) {
        return noStore(reply).code(error.status).send({ code: error.code, message: error.message, retryable: false });
      }
      throw error;
    }
  });
}

/**
 * Reads one single-valued query parameter. A repeated parameter is refused with 400
 * instead of being silently ignored.
 */
function singleQuery(request: FastifyRequest, key: string): string | null {
  const query = request.query as Record<string, unknown> | undefined;
  const value = query?.[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') return value;
  throw new ResearchHistoryError('INVALID_QUERY_PARAMETER', 400, `query parameter ${key} was supplied more than once; only a single value is accepted`);
}

export { RESEARCH_HISTORY_READ_SCOPE };
