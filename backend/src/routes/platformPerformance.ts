/**
 * Platform actual-performance routes.
 *
 * Contract: FAMS mainline integration contract v1.1 sections 5 and 6.
 *
 * Two fixed endpoints:
 *   GET /api/v1/platform-performance/capabilities
 *   GET /api/v1/platform-performance/actual
 *
 * The capability endpoint carries no account id, no balance and no fact: it only states
 * whether the actual read surface is configured and what is missing. The actual endpoint
 * requires the `actual-performance:read` scope AND an exact server-side account/currency/
 * basket grant before any cache or reader is touched. A caller can never grant itself a
 * scope or an account: the scope comes from the verified principal and the grant from the
 * server configuration.
 *
 * The read-only research session deliberately carries no account right, so it can read the
 * capability state but is refused (403) by the actual endpoint.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  ACTUAL_PERFORMANCE_CONTRACT_VERSION,
  grantCoversDetail,
  ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY,
  ACTUAL_PERFORMANCE_METHOD_VERSION,
  ACTUAL_PERFORMANCE_READ_SCOPE,
  ACTUAL_PERFORMANCE_SCHEMA_VERSION,
  ACTUAL_PERFORMANCE_STAGE_ID,
  ActualPerformanceError,
  type ActualAccountPerformance,
  type ActualFactsBundle,
  type ActualGrant,
  type ActualPerformanceCapabilities,
  type ApprovedActualFactsReader,
} from '../services/strategy/actualPerformanceContracts.js';
import { buildActualPerformance } from '../services/strategy/actualPerformanceReadModel.js';
import { PlatformReadOnlyError, readOnlyPrincipal } from './platformResearchHistory.js';

export const PLATFORM_PERFORMANCE_ROUTE_PREFIX = '/api/v1/platform-performance';

export type PlatformPerformanceOptions = {
  /** The approved reader. The normal product ships without one. */
  reader?: ApprovedActualFactsReader | null;
  /** The server-side grants. They are never issued by a request. */
  grants?: readonly ActualGrant[];
  /** Overrides the principal lookup; used by the component tests. */
  resolvePrincipal?: (request: FastifyRequest) => { principalId: string; subjectKey: string; scopes: readonly string[] } | null;
  now?: () => Date;
  /** The actual result cache lifetime in milliseconds. Zero disables the cache. */
  cacheTtlMs?: number;
};

type CacheEntry = { expiresAt: number; payload: ActualAccountPerformance };

function noStore(reply: FastifyReply): FastifyReply {
  return reply.header('Cache-Control', 'no-store');
}

function fail(reply: FastifyReply, error: PlatformReadOnlyError): FastifyReply {
  return noStore(reply).code(error.status).send({ code: error.code, message: error.message, retryable: false });
}

/** Reads one single-valued query parameter; a repeated parameter is refused. */
function queryValue(request: FastifyRequest, key: string): string | null {
  const query = request.query as Record<string, unknown> | undefined;
  const value = query?.[key];
  if (value === undefined || value === null || value === '') return null;
  if (typeof value === 'string') return value;
  throw new PlatformReadOnlyError('INVALID_QUERY_PARAMETER', 400, `query parameter ${key} must be supplied at most once`);
}

export async function registerPlatformPerformanceRoutes(
  app: FastifyInstance,
  options: PlatformPerformanceOptions,
): Promise<void> {
  const now = options.now ?? (() => new Date());
  const reader = options.reader ?? null;
  const grants = options.grants ?? [];
  const cacheTtlMs = options.cacheTtlMs ?? 120_000;
  const cache = new Map<string, CacheEntry>();

  const principalOf = (request: FastifyRequest) => {
    if (options.resolvePrincipal) return options.resolvePrincipal(request);
    return readOnlyPrincipal(request);
  };

  app.get(`${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/capabilities`, async (request, reply) => {
    try {
      const principal = principalOf(request);
      if (!principal) {
        throw new PlatformReadOnlyError('SESSION_REQUIRED', 401, 'a valid read-only session is required');
      }
      const missing: string[] = [];
      if (!reader) missing.push('approved_actual_facts_reader');
      if (grants.length === 0) missing.push('actual_account_grant');
      const supported = missing.length === 0;
      const capabilities: ActualPerformanceCapabilities = {
        schemaVersion: ACTUAL_PERFORMANCE_SCHEMA_VERSION,
        contractVersion: ACTUAL_PERFORMANCE_CONTRACT_VERSION,
        methodVersion: ACTUAL_PERFORMANCE_METHOD_VERSION,
        stageId: ACTUAL_PERFORMANCE_STAGE_ID,
        generatedAt: now().toISOString(),
        supported,
        status: supported ? 'supported' : missing.includes('approved_actual_facts_reader') ? 'source_unavailable' : 'no_grant',
        reason: supported
          ? null
          : '本批未获准完整的真实账户事实来源；实仓绩效的完整正向验收保持 blocked，不以影子、模拟或默认用户数据代替。',
        missing,
        requiredScope: ACTUAL_PERFORMANCE_READ_SCOPE,
        boundary: ACTUAL_PERFORMANCE_EXECUTION_BOUNDARY,
      };
      return noStore(reply).code(200).send(capabilities);
    } catch (error) {
      if (error instanceof PlatformReadOnlyError) return fail(reply, error);
      throw error;
    }
  });

  app.get(`${PLATFORM_PERFORMANCE_ROUTE_PREFIX}/actual`, async (request, reply) => {
    try {
      const principal = principalOf(request);
      if (!principal) {
        throw new PlatformReadOnlyError('SESSION_REQUIRED', 401, 'a valid read-only session is required');
      }
      // The scope is checked before any grant, cache or reader is touched.
      if (!principal.scopes.includes(ACTUAL_PERFORMANCE_READ_SCOPE)) {
        throw new PlatformReadOnlyError('SCOPE_REQUIRED', 403, `the principal lacks the ${ACTUAL_PERFORMANCE_READ_SCOPE} scope`);
      }
      const accountId = queryValue(request, 'accountId');
      const currency = queryValue(request, 'currency');
      const start = queryValue(request, 'start');
      const end = queryValue(request, 'end');
      const basketId = queryValue(request, 'basketId');
      const strategyParameter = queryValue(request, 'strategyKey');
      // The literal null is an explicit unassigned-pair selector, never a wildcard.
      const strategyKey = strategyParameter === 'null' ? null : strategyParameter;
      if (!accountId || !currency || !start || !end) {
        throw new PlatformReadOnlyError('INVALID_QUERY_PARAMETER', 400, 'accountId, currency, start and end are required');
      }
      if (Boolean(basketId) !== Boolean(strategyParameter)) {
        throw new PlatformReadOnlyError('INVALID_QUERY_PARAMETER', 400, 'basketId and strategyKey have to be supplied together');
      }

      // The grant belongs to one principal, one account and one currency. A grant of
      // another principal never matches, and the account summary right is required before
      // anything else is looked at.
      const grant = grants.find((row) => (
        row.principalId === principal.principalId
        && row.accountId === accountId
        && row.currency === currency
      ));
      if (!grant) {
        throw new PlatformReadOnlyError('GRANT_REQUIRED', 403, 'the requested account, currency and principal are not covered by a server-side grant');
      }
      if (!grant.accountSummary) {
        throw new PlatformReadOnlyError('ACCOUNT_SUMMARY_REQUIRED', 403, 'the grant does not cover the account summary; this endpoint needs the account total right');
      }
      if (basketId && !grantCoversDetail(grant, basketId, strategyKey)) {
        throw new PlatformReadOnlyError('GRANT_REQUIRED', 403, 'the requested basket and strategy pair is not covered by the server-side grant');
      }

      // The grant is checked before the cache and before the reader: an unapproved account
      // never reaches a cache entry and never triggers a source read. The cache key carries
      // the principal and the version of the grant, so a revoked or changed grant does not
      // hit an older answer.
      if (!reader) {
        throw new PlatformReadOnlyError('SOURCE_UNAVAILABLE', 503, 'no approved actual facts reader is configured; the actual read surface is unavailable');
      }

      const cacheKey = JSON.stringify([
        principal.principalId,
        grant.version,
        grant.accountSummary,
        grant.detailScopes,
        accountId,
        currency,
        start,
        end,
        basketId ?? '',
        strategyKey ?? '',
        ACTUAL_PERFORMANCE_METHOD_VERSION,
      ]);
      const cached = cache.get(cacheKey);
      if (cached && cached.expiresAt > now().getTime()) {
        return noStore(reply).code(200).send(cached.payload);
      }

      let facts: ActualFactsBundle;
      try {
        facts = await reader.readApprovedAccountFacts({
          principalId: principal.principalId,
          accountId,
          currency,
          start,
          end,
          ...(basketId ? { basketId } : {}),
          ...(basketId ? { strategyKey } : {}),
        });
      } catch (error) {
        if (error instanceof ActualPerformanceError) {
          throw new PlatformReadOnlyError(error.code, error.status, 'the approved facts could not be validated');
        }
        throw new PlatformReadOnlyError('SOURCE_UNAVAILABLE', 503, 'the approved actual facts reader did not return the account facts');
      }

      const payload = buildActualPerformance({
        facts,
        scope: { accountId, currency, start, end, basketId, strategyKey },
        detailScopes: grant.detailScopes,
        now,
      });

      if (cacheTtlMs > 0) {
        cache.set(cacheKey, { expiresAt: now().getTime() + cacheTtlMs, payload });
        while (cache.size > 32) {
          const oldest = cache.keys().next();
          if (oldest.done) break;
          cache.delete(oldest.value);
        }
      }
      return noStore(reply).code(200).send(payload);
    } catch (error) {
      if (error instanceof PlatformReadOnlyError) return fail(reply, error);
      if (error instanceof ActualPerformanceError) {
        // Validation may inspect ungranted rows. Never serialize their identifiers
        // through a conflict message even though the account summary is authorized.
        return fail(reply, new PlatformReadOnlyError(error.code, error.status, 'the approved facts could not be validated'));
      }
      throw error;
    }
  });
}
