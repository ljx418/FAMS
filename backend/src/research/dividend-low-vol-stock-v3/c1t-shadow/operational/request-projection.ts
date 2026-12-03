/**
 * DLV3 C1-T provider boundary — the canonical request projection.
 *
 * A reservation must be BOUND to the request it pays for, and the terminal evidence must
 * be bound to the SAME request. Both sides therefore speak ONE canonical projection, per
 * transport:
 *
 *   HTTP      { transport, provider, method, url, query }
 *   BaoStock  { transport, provider, method, url, query }
 *
 * The BaoStock projection carries the PARAMETERS and the RETRY INDEX inside `query`, so
 * that the closed terminal schema of contract 115 §7 does not need a new key.
 *
 * The projection is canonical JSON: the same request always produces the same bytes and
 * the same digest, whatever the order in which the caller assembled it.
 */

import { canonicalJson, sha256 } from './identity.js';

/** The closed transports of the boundary. */
export const PROJECTION_TRANSPORTS = Object.freeze(['http', 'baostock'] as const);
export type ProjectionTransport = (typeof PROJECTION_TRANSPORTS)[number];

/** The canonical projection of one request. */
export interface RequestProjection {
  readonly transport: ProjectionTransport;
  readonly provider: string;
  readonly method: string;
  readonly url: string;
  readonly query: Readonly<Record<string, unknown>>;
}

/** The canonical JSON of a projection. */
export function projectionJson(projection: RequestProjection): string {
  return canonicalJson({
    transport: projection.transport,
    provider: projection.provider,
    method: projection.method,
    url: projection.url,
    query: projection.query,
  });
}

/** The digest of a projection. */
export function projectionHash(projection: RequestProjection): string {
  return sha256(projectionJson(projection));
}

/** The HTTP projection of one request. */
export function projectHttpRequest(
  provider: string,
  method: string,
  url: string,
  query: Readonly<Record<string, unknown>>,
): RequestProjection {
  return { transport: 'http', provider, method, url, query: { ...query } };
}

/**
 * The BaoStock projection of one request.
 *
 * The retry index is PART of the request: a retry is a distinct attempt and it must be
 * bound to its own reservation.
 */
export function projectBaostockRequest(
  provider: string,
  method: string,
  url: string,
  parameters: Readonly<Record<string, unknown>>,
  retry: number,
): RequestProjection {
  return { transport: 'baostock', provider, method, url, query: { parameters: { ...parameters }, retry } };
}

/**
 * The projection of a terminal evidence row.
 *
 * The terminal is the SAME projection: the transport, the provider, the method, the URL and
 * the query are read from the evidence itself, never from the caller.
 */
export function projectionOfTerminal(terminal: {
  readonly transport: string;
  readonly provider: string;
  readonly method: string;
  readonly url: string;
  readonly query: Record<string, unknown>;
}): RequestProjection {
  return {
    transport: terminal.transport as ProjectionTransport,
    provider: terminal.provider,
    method: terminal.method,
    url: terminal.url,
    query: terminal.query,
  };
}
