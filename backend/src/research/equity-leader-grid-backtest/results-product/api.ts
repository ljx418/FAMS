/**
 * LEADER-RESULTS-READMODEL-API-20261114 — the read-only wire API.
 *
 * The API is GET only. It never collects, never writes, never triggers a backtest, never
 * calls a business API, never touches a database and never reads the legacy originals: it
 * serves ONE verified immutable packet snapshot.
 *
 * The wire rules of 1017 section 9 are exact:
 *
 *   - every response carries the schema version, its kind and the packet identity;
 *   - a query may only use the keys of its endpoint; a repeated key, an empty value, an
 *     unknown filter, an illegal date or an unknown id is a refusal;
 *   - `caseId` may be omitted only for a single case profile; a multi case profile requires
 *     it and never silently picks the first case;
 *   - `armId` is required for a session, an instrument, a rows and a grid request;
 *   - the page size is `offset` (default 0) and `limit` (default 50, at most 200);
 *   - `total` is the complete denominator of the FILTERED collection and `nextOffset` is
 *     only present when a next page exists;
 *   - an error is a structured code and a message; it never leaks a private path or a stack.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';

import {
  RESULTS_PRODUCT_API_PREFIX,
  RESULTS_PRODUCT_DEFAULT_LIMIT,
  RESULTS_PRODUCT_MAX_LIMIT,
  RESULTS_PRODUCT_MAX_RESPONSE_BYTES,
  RESULTS_PRODUCT_SCHEMA_VERSION,
  type ResultsArmOverview,
  type ResultsAuditRow,
  type ResultsCaseData,
  type ResultsEvidence,
  type ResultsProfile,
  type ResultsRowKind,
  type ResultsRowCounts,
  type ResultsScope,
} from './contracts.js';
import { assertPacketUnchanged, type PacketSnapshot, type ResultsSchemaDefinition } from './packet.js';

/** The refusal of a request. */
export class ResultsApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'ResultsApiError';
  }
}

/** The row kinds of the rows endpoint. */
const ROW_KINDS: readonly ResultsRowKind[] = Object.freeze([
  'orders',
  'attempts',
  'fills',
  'chains',
  'reservations',
  'actions',
  'events',
]);

const DATE_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}$/u;
const SYMBOL_PATTERN = /^(?:(?:sh|sz)\.)?[0-9]{6}$/u;
const ID_PATTERN = /^[a-z0-9][a-z0-9_.-]{0,95}$/u;

/** The exact query of one request. */
type QueryRecord = Record<string, string | string[] | undefined>;

/** One parsed query. */
interface ParsedQuery {
  values: Record<string, string>;
  offset: number;
  limit: number;
}

/**
 * Parse the query of one request. Only the listed keys are allowed, every key appears at
 * most once, a value is never empty and a number is a canonical non negative decimal.
 */
function parseQuery(
  query: unknown,
  allowed: readonly string[],
  required: readonly string[],
): ParsedQuery {
  if (query === undefined || query === null) {
    const values: Record<string, string> = {};
    for (const key of required) {
      throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is required`);
    }
    return { values, offset: 0, limit: RESULTS_PRODUCT_DEFAULT_LIMIT };
  }
  if (typeof query !== 'object' || Array.isArray(query)) {
    throw new ResultsApiError(400, 'INVALID_QUERY', 'the query is not an object');
  }
  const record = query as QueryRecord;
  const values: Record<string, string> = {};
  for (const [key, raw] of Object.entries(record)) {
    if (!allowed.includes(key)) {
      throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is not allowed here`);
    }
    if (raw === undefined) continue;
    if (Array.isArray(raw)) {
      throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} appears more than once`);
    }
    if (raw.length === 0) {
      throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is empty`);
    }
    values[key] = raw;
  }
  for (const key of required) {
    if (values[key] === undefined) {
      throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is required`);
    }
  }
  const offset = parseNumber(values['offset'], 0, 'offset');
  const limit = parseNumber(values['limit'], RESULTS_PRODUCT_DEFAULT_LIMIT, 'limit');
  if (limit < 1 || limit > RESULTS_PRODUCT_MAX_LIMIT) {
    throw new ResultsApiError(400, 'INVALID_QUERY', `the query key limit must be between 1 and ${RESULTS_PRODUCT_MAX_LIMIT}`);
  }
  return { values, offset, limit };
}

/** Parse one canonical non negative decimal. */
function parseNumber(raw: string | undefined, fallback: number, key: string): number {
  if (raw === undefined) return fallback;
  if (!/^(?:0|[1-9][0-9]*)$/u.test(raw)) {
    throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is not a canonical non negative decimal`);
  }
  const value = Number(raw);
  if (!Number.isSafeInteger(value)) {
    throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is out of range`);
  }
  return value;
}

/** Validate one optional date filter. */
function optionalDate(value: string | undefined, key: string): string | null {
  if (value === undefined) return null;
  if (!DATE_PATTERN.test(value) || !Number.isFinite(Date.parse(value + 'T00:00:00Z')) || new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) !== value) {
    throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is not a calendar date`);
  }
  return value;
}

/** Validate one optional symbol filter. */
function optionalSymbol(value: string | undefined, key: string): string | null {
  if (value === undefined) return null;
  if (!SYMBOL_PATTERN.test(value)) {
    throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is not a sealed symbol`);
  }
  return value;
}

/** Validate one optional identifier filter. */
function optionalId(value: string | undefined, key: string): string | null {
  if (value === undefined) return null;
  if (!ID_PATTERN.test(value)) {
    throw new ResultsApiError(400, 'INVALID_QUERY', `the query key ${key} is not a valid identifier`);
  }
  return value;
}

/** The API of the sealed read model. */
export interface ResultsApiOptions {
  snapshot: PacketSnapshot;
  /** The verified build digest, or null when only the API is available. */
  buildSha256?: string | null;
}

/** Resolve the case of one request. */
function resolveCase(snapshot: PacketSnapshot, profileId: string, caseId: string | undefined): ResultsCaseData {
  const profile = snapshot.catalog.profiles.find((entry) => entry.profileId === profileId);
  if (profile === undefined) {
    throw new ResultsApiError(404, 'UNKNOWN_PROFILE', 'the requested profile is not part of this packet');
  }
  const cases = snapshot.cases.get(profileId);
  if (cases === undefined || cases.size === 0) {
    throw new ResultsApiError(404, 'UNKNOWN_CASE', 'the requested profile has no case in this packet');
  }
  if (caseId === undefined) {
    if (cases.size > 1) {
      throw new ResultsApiError(400, 'INVALID_QUERY', 'this profile has more than one case and requires the caseId');
    }
    const only = [...cases.values()][0]!;
    return only;
  }
  const selected = cases.get(caseId);
  if (selected === undefined) {
    throw new ResultsApiError(404, 'UNKNOWN_CASE', 'the requested case is not part of this packet');
  }
  return selected;
}

/** Resolve the arm of one request. */
function resolveArm(caseData: ResultsCaseData, armId: string): { armId: string; data: ResultsCaseData['arms'][number] } {
  const arm = caseData.arms.find((entry) => entry.armId === armId);
  if (arm === undefined) {
    throw new ResultsApiError(404, 'UNKNOWN_ARM', 'the requested arm is not part of this case');
  }
  return { armId: arm.armId, data: arm };
}

/** The overview of one arm. */
const armOverview = (arm: ResultsCaseData['arms'][number]): ResultsArmOverview => ({
  armId: arm.armId,
  summary: arm.summary,
  curve: arm.curve,
  episodes: arm.episodes,
  riskLabels: arm.riskLabels,
  dates: [...new Set(arm.sessions.map((session) => session.date))],
  symbols: [
    ...new Set([
      ...arm.instruments.map((instrument) => instrument.symbol),
      ...arm.sessions.flatMap((session) => session.holdings.map((holding) => holding.symbol)),
      ...arm.grid.map((point) => point.symbol),
    ]),
  ],
  gaps: arm.gaps,
});

/** Validate filters against independent domains of the selected arm, before combining them. */
function assertFilterDomains(arm: ResultsCaseData['arms'][number], date: string | null, symbol: string | null, chainId: string | null): void {
  const dates = new Set([...arm.sessions.map(x => x.date), ...arm.curve.map(x => x.date).filter((x): x is string => x !== null), ...arm.rows.flatMap(x => x.date === null ? [] : [x.date])]);
  const symbols = new Set([...arm.instruments.map(x => x.symbol), ...arm.sessions.flatMap(x => [...x.holdings.map(h => h.symbol), ...x.targets.map(t => t.symbol), ...(x.signal?.selectedSymbols ?? []), ...(x.signal?.stockRanks.map(r => r.id) ?? [])]), ...arm.rows.flatMap(x => x.symbol === null ? [] : [x.symbol]), ...arm.grid.map(x => x.symbol)]);
  const chains = new Set([...arm.rows.flatMap(x => x.chainId === null ? [] : [x.chainId]), ...arm.grid.flatMap(x => [x.chainId, x.parentChainId].filter((id): id is string => id !== null))]);
  if (date !== null && !dates.has(date)) throw new ResultsApiError(404, 'UNKNOWN_DATE', 'the requested date is not part of this arm');
  if (symbol !== null && !symbols.has(symbol)) throw new ResultsApiError(404, 'UNKNOWN_SYMBOL', 'the requested symbol is not part of this arm');
  if (chainId !== null && !chains.has(chainId)) throw new ResultsApiError(404, 'UNKNOWN_CHAIN', 'the requested chain is not part of this arm');
}

/** The row counts of one scope. */
const rowCountsOf = (rows: ResultsAuditRow[]): ResultsRowCounts => {
  const counts: ResultsRowCounts = { orders: 0, attempts: 0, fills: 0, chains: 0, reservations: 0, actions: 0, events: 0 };
  for (const row of rows) counts[row.kind] += 1;
  return counts;
};

/**
 * Register the read-only API on a Fastify instance.
 *
 * The plugin is registered under the frozen relative prefix and never registers a write
 * route, a websocket, a hook or an error handler that hides a failure.
 */
export async function registerResultsApi(app: FastifyInstance, options: ResultsApiOptions): Promise<void> {
  const { snapshot } = options;
  const buildSha256 = options.buildSha256 ?? null;
  const P = RESULTS_PRODUCT_API_PREFIX;

  const send = async (reply: FastifyReply, status: number, payload: unknown): Promise<void> => {
    const definitions: Record<string, ResultsSchemaDefinition> = { health: 'HealthResponse', catalog: 'CatalogResponse', profile: 'ProfileResponse', session: 'SessionResponse', instrument: 'InstrumentResponse', rows: 'RowsResponse', grid: 'GridResponse', evidence: 'EvidenceResponse', error: 'ErrorResponse' };
    const kind = (payload as { kind?: string }).kind ?? '';
    const definition = definitions[kind];
    if (definition === undefined) throw new Error('unknown wire response kind');
    snapshot.frozenSchema.validate(definition, payload, 'wire ' + kind);
    const body = JSON.stringify(payload);
    if (Buffer.byteLength(body, 'utf8') > RESULTS_PRODUCT_MAX_RESPONSE_BYTES) {
      reply.code(413);
      reply.header('content-type', 'application/json; charset=utf-8');
      reply.send(
        JSON.stringify({
          schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
          kind: 'error',
          identity: snapshot.identity,
          error: { code: 'PAYLOAD_TOO_LARGE', message: 'the response exceeds the 1 MiB limit; use the paging endpoints' },
        }),
      );
      return;
    }
    reply.code(status);
    reply.header('content-type', 'application/json; charset=utf-8');
    reply.header('cache-control', 'no-store');
    reply.send(body);
  };

  const fail = async (reply: FastifyReply, error: unknown): Promise<void> => {
    if (error instanceof ResultsApiError) {
      await send(reply, error.statusCode, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'error',
        identity: snapshot.identity,
        error: { code: error.code, message: error.message },
      });
      return;
    }
    if (error instanceof Error && error.name === 'ResultsPacketError' && error.message.includes('SEALED_BUNDLE_CHANGED')) {
      await send(reply, 409, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'error',
        identity: snapshot.identity,
        error: { code: 'SEALED_BUNDLE_CHANGED', message: 'the sealed packet changed after it was loaded' },
      });
      return;
    }
    await send(reply, 500, {
      schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
      kind: 'error',
      identity: snapshot.identity,
      error: { code: 'INTERNAL', message: 'the read-only API refused the request' },
    });
  };

  const guard = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    const path = request.raw.url?.split('?')[0] ?? '';
    const isApi = path === P || path.startsWith(P + '/');
    if (request.method !== 'GET' && (isApi || request.method !== 'HEAD')) {
      await send(reply, 405, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'error',
        identity: snapshot.identity,
        error: { code: 'METHOD_NOT_ALLOWED', message: 'this API is read only and accepts GET only' },
      });
      return;
    }
    try {
      assertPacketUnchanged(snapshot);
    } catch {
      await send(reply, 409, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'error',
        identity: snapshot.identity,
        error: { code: 'SEALED_BUNDLE_CHANGED', message: 'the sealed packet changed after it was loaded' },
      });
    }
  };


  app.addHook('onRequest', guard);

  app.get(`${P}/health`, async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      parseQuery(_request.query, [], []);
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'health',
        identity: snapshot.identity,
        onlyReadonly: true,
        permissions: {
          productionDatabase: false,
          productionService: false,
          scheduler: false,
          mcp: false,
          orders: false,
          capital: false,
          deployment: false,
        },
        buildSha256,
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  app.get(`${P}/catalog`, async (_request: FastifyRequest, reply: FastifyReply) => {
    try {
      parseQuery(_request.query, [], []);
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'catalog',
        identity: snapshot.identity,
        catalog: snapshot.catalog,
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  app.get(`${P}/profiles/:profileId`, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = request.params as { profileId: string };
      const parsed = parseQuery(request.query, ['caseId'], []);
      const caseData = resolveCase(snapshot, params.profileId, parsed.values['caseId']);
      const profile = snapshot.catalog.profiles.find((entry) => entry.profileId === params.profileId) as ResultsProfile;
      const descriptor = profile.cases.find((entry) => entry.caseId === caseData.caseId);
      if (descriptor === undefined) {
        throw new ResultsApiError(404, 'UNKNOWN_CASE', 'the requested case is not part of this profile');
      }
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'profile',
        identity: snapshot.identity,
        profile,
        case: descriptor,
        arms: caseData.arms.map(armOverview),
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  app.get(`${P}/profiles/:profileId/sessions/:date`, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = request.params as { profileId: string; date: string };
      const parsed = parseQuery(request.query, ['caseId', 'armId'], ['armId']);
      const caseData = resolveCase(snapshot, params.profileId, parsed.values['caseId']);
      const arm = resolveArm(caseData, parsed.values['armId']!);
      const session = arm.data.sessions.find((entry) => entry.date === params.date);
      if (session === undefined) {
        throw new ResultsApiError(404, 'UNKNOWN_DATE', 'the requested session is not part of this arm');
      }
      const scope: ResultsScope = { profileId: params.profileId, caseId: caseData.caseId, armId: arm.armId };
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'session',
        identity: snapshot.identity,
        scope,
        session,
        relatedRowCounts: rowCountsOf(arm.data.rows.filter((row) => row.date === params.date)),
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  app.get(`${P}/profiles/:profileId/instruments/:symbol`, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = request.params as { profileId: string; symbol: string };
      const parsed = parseQuery(request.query, ['caseId', 'armId'], ['armId']);
      const caseData = resolveCase(snapshot, params.profileId, parsed.values['caseId']);
      const arm = resolveArm(caseData, parsed.values['armId']!);
      const instrument = arm.data.instruments.find((entry) => entry.symbol === params.symbol);
      if (instrument === undefined) {
        throw new ResultsApiError(404, 'UNKNOWN_SYMBOL', 'the requested instrument is not part of this arm');
      }
      const scope: ResultsScope = { profileId: params.profileId, caseId: caseData.caseId, armId: arm.armId };
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'instrument',
        identity: snapshot.identity,
        scope,
        instrument,
        chainCount: arm.data.rows.filter((row) => row.kind === 'chains' && row.symbol === params.symbol).length,
        gridPointCount: arm.data.grid.filter((point) => point.symbol === params.symbol).length,
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  app.get(`${P}/profiles/:profileId/grid`, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = request.params as { profileId: string };
      const parsed = parseQuery(
        request.query,
        ['caseId', 'armId', 'date', 'symbol', 'chainId', 'offset', 'limit'],
        ['armId'],
      );
      const caseData = resolveCase(snapshot, params.profileId, parsed.values['caseId']);
      const arm = resolveArm(caseData, parsed.values['armId']!);
      const date = optionalDate(parsed.values['date'], 'date');
      const symbol = optionalSymbol(parsed.values['symbol'], 'symbol');
      const chainId = optionalId(parsed.values['chainId'], 'chainId');
      assertFilterDomains(arm.data, date, symbol, chainId);
      const filtered = arm.data.grid.filter(
        (point) =>
          (date === null || point.date === date) &&
          (symbol === null || point.symbol === symbol) &&
          (chainId === null || point.chainId === chainId),
      );
      const page = filtered.slice(parsed.offset, parsed.offset + parsed.limit);
      const scope: ResultsScope = { profileId: params.profileId, caseId: caseData.caseId, armId: arm.armId };
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'grid',
        identity: snapshot.identity,
        scope,
        filters: { date, symbol, chainId },
        offset: parsed.offset,
        limit: parsed.limit,
        total: filtered.length,
        nextOffset: parsed.offset + page.length < filtered.length ? parsed.offset + page.length : null,
        points: page,
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  app.get(`${P}/profiles/:profileId/rows`, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = request.params as { profileId: string };
      const parsed = parseQuery(
        request.query,
        ['caseId', 'armId', 'kind', 'date', 'symbol', 'chainId', 'offset', 'limit'],
        ['armId', 'kind'],
      );
      const kind = parsed.values['kind']!;
      if (!ROW_KINDS.includes(kind as ResultsRowKind)) {
        throw new ResultsApiError(400, 'INVALID_QUERY', 'the query key kind is not a known row kind');
      }
      const caseData = resolveCase(snapshot, params.profileId, parsed.values['caseId']);
      const arm = resolveArm(caseData, parsed.values['armId']!);
      const date = optionalDate(parsed.values['date'], 'date');
      const symbol = optionalSymbol(parsed.values['symbol'], 'symbol');
      const chainId = optionalId(parsed.values['chainId'], 'chainId');
      assertFilterDomains(arm.data, date, symbol, chainId);
      const filtered = arm.data.rows.filter(
        (row) =>
          row.kind === kind &&
          (date === null || row.date === date) &&
          (symbol === null || row.symbol === symbol) &&
          (chainId === null || row.chainId === chainId),
      );
      const page = filtered.slice(parsed.offset, parsed.offset + parsed.limit);
      const scope: ResultsScope = { profileId: params.profileId, caseId: caseData.caseId, armId: arm.armId };
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'rows',
        identity: snapshot.identity,
        scope,
        filters: { kind: kind as ResultsRowKind, date, symbol, chainId },
        offset: parsed.offset,
        limit: parsed.limit,
        total: filtered.length,
        nextOffset: parsed.offset + page.length < filtered.length ? parsed.offset + page.length : null,
        rows: page,
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  app.get(`${P}/profiles/:profileId/evidence`, async (request: FastifyRequest, reply: FastifyReply) => {
    try {
      const params = request.params as { profileId: string };
      const parsed = parseQuery(request.query, ['caseId', 'evidenceId', 'offset', 'limit'], []);
      const caseData = resolveCase(snapshot, params.profileId, parsed.values['caseId']);
      const evidenceId = optionalId(parsed.values['evidenceId'], 'evidenceId');
      const filtered: ResultsEvidence[] =
        evidenceId === null
          ? caseData.evidence
          : caseData.evidence.filter((entry) => entry.id === evidenceId);
      if (evidenceId !== null && filtered.length === 0) {
        throw new ResultsApiError(404, 'UNKNOWN_EVIDENCE', 'the requested evidence is not part of this case');
      }
      const page = filtered.slice(parsed.offset, parsed.offset + parsed.limit);
      await send(reply, 200, {
        schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
        kind: 'evidence',
        identity: snapshot.identity,
        profileId: params.profileId,
        caseId: caseData.caseId,
        evidenceId,
        offset: parsed.offset,
        limit: parsed.limit,
        total: filtered.length,
        nextOffset: parsed.offset + page.length < filtered.length ? parsed.offset + page.length : null,
        evidence: page,
      });
    } catch (error) {
      await fail(reply, error);
    }
  });

  const notFound = async (request: FastifyRequest, reply: FastifyReply): Promise<void> => {
    await send(reply, 404, {
      schemaVersion: RESULTS_PRODUCT_SCHEMA_VERSION,
      kind: 'error',
      identity: snapshot.identity,
      error: { code: 'NOT_FOUND', message: 'the requested route is not part of the read-only API' },
    });
    void request;
  };

  app.setNotFoundHandler(notFound);
}

/** The route prefix of the read-only API. */
export const RESULTS_API_PREFIX = RESULTS_PRODUCT_API_PREFIX;
