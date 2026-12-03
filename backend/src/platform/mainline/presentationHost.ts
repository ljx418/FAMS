/**
 * The in-process read-only presentation host.
 *
 * Contract: FAMS mainline integration contract v1.1 sections 5 and 7.
 *
 * The host owns exactly two API prefixes:
 *   /api/v1/research-history
 *   /api/v1/platform-performance
 *
 * It creates a Fastify application but never listens on a port: the caller mounts the
 * returned middleware inside an existing server process and the host delegates the request
 * to Fastify. It never imports the main application entry, never imports Prisma, never
 * touches the business database and never starts a research producer.
 *
 * Identity rules:
 *  - The bootstrap is fixed at POST /api/v1/research-history/session. It requires an Origin
 *    that is one of the explicitly configured public origins and that matches the request
 *    Host exactly. It never reads the identity from a query parameter or a header.
 *  - The issued cookie is host only, HttpOnly, SameSite=Strict, scoped to /api/v1/ and
 *    expires absolutely after 8 hours. A restart or a revoke invalidates it.
 *  - A read without a valid session is 401. A read with a foreign Origin or an unknown Host
 *    is 403. Forwarded headers are never trusted.
 *  - The session carries exactly one scope, `research-history:read`. It never carries an
 *    account right.
 */

import Fastify, { type FastifyInstance } from 'fastify';
import { randomBytes } from 'node:crypto';
import type { IncomingMessage, ServerResponse } from 'node:http';

import type {
  ActualGrant,
  ApprovedActualFactsReader,
} from '../../services/strategy/actualPerformanceContracts.js';
import {
  PLATFORM_PERFORMANCE_ROUTE_PREFIX,
  registerPlatformPerformanceRoutes,
} from '../../routes/platformPerformance.js';
import {
  READ_ONLY_COOKIE_NAME,
  READ_ONLY_PRINCIPAL_KEY,
  READ_ONLY_SESSION_ROUTE,
  READ_ONLY_SESSION_TTL_MS,
  PlatformReadOnlyError,
  registerPlatformResearchHistoryRoutes,
  type ReadOnlySessionTicket,
} from '../../routes/platformResearchHistory.js';
import { RESEARCH_HISTORY_READ_SCOPE, ResearchHistoryError } from '../research-history/contracts.js';
import { RESEARCH_HISTORY_ROUTE_PREFIX } from '../research-history/router.js';
import { FileResearchHistoryRepository } from '../research-history/repository.js';
import { ResearchHistoryService } from '../research-history/service.js';

/** The two prefixes this host owns. Nothing else is intercepted. */
export const PRESENTATION_RESEARCH_HISTORY_PREFIX = RESEARCH_HISTORY_ROUTE_PREFIX;
export const PRESENTATION_PLATFORM_PERFORMANCE_PREFIX = PLATFORM_PERFORMANCE_ROUTE_PREFIX;

export type MainlinePresentationHostOptions = {
  /** The fixed directory that holds the admitted display inputs. */
  inputRoot: string;
  /** The repository root used for the accepted-manifest cross-check. */
  repositoryRoot: string;
  /** The explicit public origins. Nothing outside this list is accepted. */
  publicOrigins: readonly string[];
  /** Optional server-side actual facts reader. The normal product ships without one. */
  actualReader?: ApprovedActualFactsReader | null;
  /** Optional server-side actual grants. They are never issued by a request. */
  actualGrants?: readonly ActualGrant[];
  now?: () => Date;
  /** The absolute session lifetime. Defaults to 8 hours. */
  sessionTtlMs?: number;
};

export type MainlinePresentationHost = {
  middleware: (req: IncomingMessage, res: ServerResponse, next: () => void) => void;
  close: () => Promise<void>;
};

type SessionRecord = {
  principalId: string;
  subjectKey: string;
  scopes: readonly string[];
  expiresAtMs: number;
};

const SESSION_PRINCIPAL_ID = 'local-ui';
const SESSION_SUBJECT_KEY = 'local-ui';

function parseCookies(header: string | undefined): Map<string, string> {
  const cookies = new Map<string, string>();
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const index = part.indexOf('=');
    if (index <= 0) continue;
    const name = part.slice(0, index).trim();
    const value = part.slice(index + 1).trim();
    if (name.length > 0) cookies.set(name, value);
  }
  return cookies;
}

function normalizeOrigin(value: string): string {
  return value.trim().replace(/\/+$/, '');
}

export async function createMainlinePresentationHost(
  options: MainlinePresentationHostOptions,
): Promise<MainlinePresentationHost> {
  const now = options.now ?? (() => new Date());
  const sessionTtlMs = options.sessionTtlMs ?? READ_ONLY_SESSION_TTL_MS;

  const publicOrigins = (options.publicOrigins ?? []).map(normalizeOrigin).filter((value) => value.length > 0);
  const allowedHosts = new Set<string>();
  for (const origin of publicOrigins) {
    try {
      allowedHosts.add(new URL(origin).host);
    } catch {
      // An unparseable configured origin is ignored rather than silently widening the set.
    }
  }

  const sessions = new Map<string, SessionRecord>();
  let generation = 0;

  /* ------------------------------------------------- the admitted input root */

  /**
   * The repository is created lazily, on the first request that needs it.
   *
   * A root that is temporarily missing therefore does not need a restart of the host: the
   * next request tries again. A broken root only disables this one feature; the host
   * starts and the other normal pages are unaffected. The absolute path never leaves.
   */
  let service: ResearchHistoryService | null = null;
  let serviceResolved = false;

  const resolveService = (): { service: ResearchHistoryService | null; reason: string | null } => {
    if (serviceResolved && service) return { service, reason: null };
    try {
      const repository = new FileResearchHistoryRepository({
        inputRoot: options.inputRoot,
        repositoryRoot: options.repositoryRoot,
      });
      service = new ResearchHistoryService({ repository });
      serviceResolved = true;
      return { service, reason: null };
    } catch {
      // The failure is not cached: a restored root is picked up by the next request.
      service = null;
      serviceResolved = false;
      return { service: null, reason: '准入的只读展示输入当前不可用；本功能不可用，其余功能不受影响。' };
    };
  };

  /* ---------------------------------------------------------------- the app */

  const app: FastifyInstance = Fastify({ logger: false, bodyLimit: 256 * 1024 });
  // The read-only surface accepts no meaningful request body. The bootstrap is a POST with
  // an empty body, so the default parsers are enough; a stray body is dropped by the
  // routes themselves and never reaches a read model.

  const issueSession = (request: { raw: IncomingMessage }): ReadOnlySessionTicket => {
    const raw = request.raw as IncomingMessage;
    const host = String(raw.headers.host ?? '');
    if (!allowedHosts.has(host)) {
      throw new PlatformReadOnlyError('HOST_REJECTED', 403, 'the request Host is not one of the configured public origins');
    }
    const originHeader = raw.headers.origin;
    const origin = normalizeOrigin(Array.isArray(originHeader) ? (originHeader[0] ?? '') : (originHeader ?? ''));
    if (origin.length === 0) {
      throw new PlatformReadOnlyError('ORIGIN_REQUIRED', 403, 'the session bootstrap requires a same-origin Origin header');
    }
    if (!publicOrigins.includes(origin)) {
      throw new PlatformReadOnlyError('ORIGIN_REJECTED', 403, 'the Origin header is not one of the configured public origins');
    }
    if (new URL(origin).host !== host) {
      throw new PlatformReadOnlyError('ORIGIN_REJECTED', 403, 'the Origin header does not match the request Host');
    }
    const token = randomBytes(32).toString('base64url');
    const expiresAtMs = now().getTime() + sessionTtlMs;
    sessions.set(token, {
      principalId: SESSION_PRINCIPAL_ID,
      subjectKey: SESSION_SUBJECT_KEY,
      scopes: [RESEARCH_HISTORY_READ_SCOPE],
      expiresAtMs,
    });
    generation += 1;
    (raw as unknown as Record<string, unknown>).__famsSecureCookie = new URL(origin).protocol === 'https:';
    return {
      cookieValue: token,
      expiresAt: new Date(expiresAtMs).toISOString(),
      generation,
      scopes: [RESEARCH_HISTORY_READ_SCOPE],
    };
  };

  /**
   * The research history routes resolve their service per request, so a restored input root
   * becomes readable without a restart of the host.
   */
  await registerPlatformResearchHistoryRoutes(app, {
    service: null,
    unavailableReason: null,
    sessionTtlMs,
    issueSession,
    resolveService: () => resolveService(),
    isSecureRequest: (request) => {
      const raw = request.raw as unknown as Record<string, unknown>;
      return raw.__famsSecureCookie === true;
    },
  });

  await registerPlatformPerformanceRoutes(app, {
    reader: options.actualReader ?? null,
    grants: options.actualGrants ?? [],
    now,
  });

  app.setNotFoundHandler(async (request, reply) => {
    const pathname = request.url.split('?')[0];
    if (pathname.startsWith(PRESENTATION_RESEARCH_HISTORY_PREFIX)
      || pathname.startsWith(PRESENTATION_PLATFORM_PERFORMANCE_PREFIX)) {
      return reply
        .code(405)
        .header('Cache-Control', 'no-store')
        .send({ code: 'METHOD_NOT_ALLOWED', message: 'this read-only surface accepts read requests only', retryable: false });
    }
    return reply
      .code(404)
      .header('Cache-Control', 'no-store')
      .send({ code: 'NOT_FOUND', message: 'unknown route', retryable: false });
  });

  app.setErrorHandler(async (error, _request, reply) => {
    // An unexpected failure is reported without any path, stack or internal detail.
    const status = typeof (error as { statusCode?: number }).statusCode === 'number'
      ? (error as { statusCode: number }).statusCode
      : 500;
    return reply
      .code(status >= 400 && status < 600 ? status : 500)
      .header('Cache-Control', 'no-store')
      .send({ code: 'READ_ONLY_HOST_ERROR', message: 'the read-only surface could not answer this request', retryable: true });
  });

  await app.ready();

  /* ------------------------------------------------------------ middleware */

  const ownsPath = (pathname: string) => (
    pathname === PRESENTATION_RESEARCH_HISTORY_PREFIX
    || pathname.startsWith(`${PRESENTATION_RESEARCH_HISTORY_PREFIX}/`)
    || pathname === PRESENTATION_PLATFORM_PERFORMANCE_PREFIX
    || pathname.startsWith(`${PRESENTATION_PLATFORM_PERFORMANCE_PREFIX}/`)
  );

  const reject = (res: ServerResponse, error: PlatformReadOnlyError) => {
    const body = JSON.stringify({ code: error.code, message: error.message, retryable: false });
    res.statusCode = error.status;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(body);
  };

  const failWithHostError = (res: ServerResponse) => {
    if (res.headersSent) return;
    res.statusCode = 500;
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.end(JSON.stringify({ code: 'READ_ONLY_HOST_ERROR', message: 'the read-only surface could not answer this request', retryable: true }));
  };

  const delegate = (req: IncomingMessage, res: ServerResponse) => {
    const routing = (app as unknown as { routing?: (req: IncomingMessage, res: ServerResponse) => unknown }).routing;
    if (typeof routing === 'function') {
      try {
        const result = routing.call(app, req, res) as unknown;
        if (result && typeof (result as Promise<unknown>).catch === 'function') {
          (result as Promise<unknown>).catch(() => failWithHostError(res));
        }
        return;
      } catch {
        // The documented in-process delegation failed before the response started. The
        // server level delegation below is the fallback; it only runs while nothing has
        // been written, so a request is never answered twice.
        if (res.headersSent) {
          failWithHostError(res);
          return;
        }
      }
    }
    try {
      app.server.emit('request', req, res);
    } catch {
      failWithHostError(res);
    }
  };

  const middleware = (req: IncomingMessage, res: ServerResponse, next: () => void) => {
    const pathname = String(req.url ?? '/').split('?')[0];
    if (!ownsPath(pathname)) {
      next();
      return;
    }

    const host = String(req.headers.host ?? '');
    if (!allowedHosts.has(host)) {
      reject(res, new PlatformReadOnlyError('HOST_REJECTED', 403, 'the request Host is not one of the configured public origins'));
      return;
    }

    const originHeader = req.headers.origin;
    const origin = normalizeOrigin(Array.isArray(originHeader) ? (originHeader[0] ?? '') : (originHeader ?? ''));
    if (origin.length > 0 && (!publicOrigins.includes(origin) || new URL(origin).host !== host)) {
      reject(res, new PlatformReadOnlyError('ORIGIN_REJECTED', 403, 'the Origin header does not match the request Host'));
      return;
    }

    const isSessionRoute = pathname === READ_ONLY_SESSION_ROUTE;
    if (!isSessionRoute) {
      // A read without an Origin is allowed only with a valid session cookie; a read with
      // an Origin must be strictly same-origin, which is checked above.
      const token = parseCookies(req.headers.cookie).get(READ_ONLY_COOKIE_NAME);
      const record = token === undefined ? undefined : sessions.get(token);
      if (!record) {
        reject(res, new PlatformReadOnlyError('SESSION_REQUIRED', 401, 'a valid read-only session is required'));
        return;
      }
      if (record.expiresAtMs <= now().getTime()) {
        sessions.delete(token as string);
        reject(res, new PlatformReadOnlyError('SESSION_EXPIRED', 401, 'the read-only session has expired'));
        return;
      }
      (req as unknown as Record<symbol, unknown>)[READ_ONLY_PRINCIPAL_KEY] = {
        principalId: record.principalId,
        subjectKey: record.subjectKey,
        scopes: record.scopes,
      };
    }

    delegate(req, res);
  };

  const close = async () => {
    sessions.clear();
    await app.close();
  };

  return { middleware, close };
}

export { ResearchHistoryError };
