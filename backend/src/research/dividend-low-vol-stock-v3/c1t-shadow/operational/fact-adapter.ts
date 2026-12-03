/**
 * DLV3 C1-T operational shadow — the bounded fact adapter.
 *
 * Every fact the shadow consumes comes through this adapter, and the adapter is CLOSED:
 *
 *   - the HTTP endpoints are pinned per provider: scheme, host, path, method, the query
 *     parameter domain, the credential alias, the maximum response size, the timeout and the
 *     retry count. The domain comes from the VERIFIED START, so a caller cannot loosen it;
 *   - a REDIRECT is refused. If an endpoint ever allows one, every hop and the final URL
 *     must pass the same allowlist again;
 *   - every initial request AND every retry consumes ONE unit of the shared attempt budget;
 *   - every attempt is recorded: the request, the status, the redirect chain, a digest of the
 *     response headers, the SHA-256 of the raw bytes and the terminal state. No credential
 *     material is ever written;
 *   - an exhausted budget returns `blocked_external`; the adapter NEVER switches to a
 *     provider that is not on the list.
 *
 * THE BAOSTOCK TRANSPORT is the only non-HTTP transport, and the boundary is enforced
 * BEFORE THE CHILD AND BEFORE THE SOCKET:
 *
 *   1. the method is on the pinned list;
 *   2. EVERY parameter is inside its pinned domain;
 *   3. the attempt budget is RESERVED before the child is spawned, so a call that cannot be
 *      paid for is never made;
 *   4. a PRE-FLIGHT child verifies the installed package: its pip version, its module
 *      version, its client host and port and the digest of its source tree. The pre-flight
 *      opens NO socket. A drift refuses the transport before any connection;
 *   5. the child may never return more than the receipt's response limit;
 *   6. the identity the helper returns is RE-VERIFIED by the caller after the call.
 *
 * A failure is recorded attempt by attempt, and there is NEVER a fallback to another
 * provider.
 */

import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync, realpathSync, statSync } from 'node:fs';
import { resolve } from 'node:path';

import {
  C1TShadowError, type C1TShadowHttpEndpoint, type C1TShadowNetworkReceipt, type VerifiedStart,
} from './contracts.js';
import { canonicalJson, sha256 } from './identity.js';
import type { AttemptAuthority } from './network-attempt-authority.js';
import type { ProviderIdentityReport } from './provider-identity.js';
import { verifyProviderAuthorizationChain } from './provider-authorization.js';
import { verifyProviderIdentity } from './provider-identity.js';
import { projectBaostockRequest, projectHttpRequest } from './request-projection.js';
import { DLV3_BACKEND_ROOT, assertVerifiedStart } from './startup.js';

/** One recorded attempt. */
export interface NetworkAttempt {
  readonly sequence: number;
  readonly transport: 'http' | 'baostock';
  readonly provider: string;
  readonly method: string;
  readonly url: string;
  readonly query: Record<string, unknown>;
  readonly status: number | null;
  readonly redirectChain: readonly string[];
  readonly responseHeadersSha256: string | null;
  readonly rawBytesSha256: string | null;
  readonly byteLength: number;
  /** the TCP connections the attempt opened. It consumes the SAME budget. */
  readonly connections: number;
  readonly terminal: 'ok' | 'refused' | 'budget_exhausted' | 'failed';
  readonly reason: string | null;
}

/** The shared attempt budget. */
export class AttemptBudget {
  private used = 0;

  constructor(private readonly limit: number) {
    if (!Number.isInteger(limit) || limit <= 0) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED', 'the attempt budget must be a positive integer', { limit });
    }
  }

  get consumed(): number { return this.used; }
  get remaining(): number { return this.limit - this.used; }

  /** Consume one attempt. It is refused when the budget is exhausted. */
  consume(): number {
    if (this.used >= this.limit) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED', `the attempt budget of ${this.limit} is exhausted`, { limit: this.limit, used: this.used });
    }
    this.used += 1;
    return this.used;
  }

  /**
   * RESERVE the attempts a call may open, BEFORE the call.
   *
   * The reservation is what makes the budget binding: a call that cannot be paid for is
   * never made.
   */
  reserve(count: number): number {
    if (!Number.isInteger(count) || count <= 0) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'a reservation must be a positive integer', { count });
    }
    if (this.used + count > this.limit) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', `the budget of ${this.limit} cannot cover ${count} reserved attempts`, {
        limit: this.limit, used: this.used, reserved: count,
      });
    }
    this.used += count;
    return this.used;
  }
}

/** The closed response of an HTTP fact request. */
export interface HttpFactResponse {
  readonly status: number;
  readonly body: Buffer;
  readonly rawBytesSha256: string;
  readonly headersSha256: string;
}

export interface BoundedFactAdapterOptions {
  /** the verified start. The network boundary comes from it and cannot be loosened. */
  readonly start: VerifiedStart;
  /** Durable, shared authority. A process-local counter is never accepted here. */
  readonly attemptAuthority: AttemptAuthority;
  /** The fetch implementation, injected by the tests. */
  readonly fetchImpl?: typeof fetch;
  /**
   * The provider identity verification.
   *
   * It runs BEFORE any DNS, socket, child query or HTTP request. It is injected by the
   * tests and defaults to the checkpoint-anchored verification of the installed
   * distribution.
   */
  readonly providerIdentityVerifier?: () => ProviderIdentityReport;
}

const BAOSTOCK_HELPER = resolve(DLV3_BACKEND_ROOT, 'scripts/research/dividend-low-vol-stock-v3/dlv3-c1t-shadow-baostock.py');
const BAOSTOCK_PYTHON = '/usr/bin/python3.12';
const BAOSTOCK_HELPER_SHA256 = 'fa4f86b8191d0c2122542673fc32276d60ab6337b895e50c6800e5669a908c05';
export const BAOSTOCK_PYTHON_IDENTITY = Object.freeze({
  path: '/usr/bin/python3.12',
  realpath: '/usr/bin/python3.12',
  device: '2096',
  inode: '824122',
  bytes: 8_020_928,
  sha256: 'e50d468e8b0adfb05733f5b87b3cff34829c4a8c1aea50c865aa8bdfe4bb150f',
  version: 'Python 3.12.3',
});

export interface PythonExecutableIdentity {
  readonly path: string; readonly realpath: string; readonly device: string; readonly inode: string;
  readonly bytes: number; readonly sha256: string; readonly version: string;
}

/** Pin the interpreter itself, not merely its pathname. */
export function assertPinnedPythonIdentity(observed?: PythonExecutableIdentity): PythonExecutableIdentity {
  const identity = observed ?? (() => {
    const stat = statSync(BAOSTOCK_PYTHON, { bigint: true });
    const version = execFileSync(BAOSTOCK_PYTHON, ['--version'], { encoding: 'utf8', timeout: 5_000 }).trim();
    return {
      path: BAOSTOCK_PYTHON,
      realpath: realpathSync(BAOSTOCK_PYTHON),
      device: stat.dev.toString(), inode: stat.ino.toString(), bytes: Number(stat.size),
      sha256: createHash('sha256').update(readFileSync(BAOSTOCK_PYTHON)).digest('hex'), version,
    };
  })();
  if (canonicalJson(identity) !== canonicalJson(BAOSTOCK_PYTHON_IDENTITY)) {
    throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the fixed Python interpreter drifted', {
      expected: BAOSTOCK_PYTHON_IDENTITY, observed: identity,
    });
  }
  return identity;
}

const headerDigest = (headers: Headers): string => {
  const entries: [string, string][] = [];
  headers.forEach((value, key) => entries.push([key, value]));
  entries.sort(([left], [right]) => left.localeCompare(right));
  return sha256(canonicalJson(entries));
};

/** Read a response incrementally and stop as soon as the pinned byte ceiling is crossed. */
async function readBoundedBody(response: Response, maximumBytes: number): Promise<{ body: Buffer; byteLength: number; exceeded: boolean }> {
  const declared = Number(response.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maximumBytes) {
    await response.body?.cancel('response_too_large');
    return { body: Buffer.alloc(0), byteLength: declared, exceeded: true };
  }
  if (!response.body) return { body: Buffer.alloc(0), byteLength: 0, exceeded: false };
  const reader = response.body.getReader();
  const chunks: Buffer[] = [];
  let byteLength = 0;
  while (true) {
    const item = await reader.read();
    if (item.done) break;
    byteLength += item.value.byteLength;
    if (byteLength > maximumBytes) {
      await reader.cancel('response_too_large');
      return { body: Buffer.alloc(0), byteLength, exceeded: true };
    }
    chunks.push(Buffer.from(item.value));
  }
  return { body: Buffer.concat(chunks, byteLength), byteLength, exceeded: false };
}

/** Does the query satisfy the pinned parameter domain? */
/** The decision of the pure HTTP boundary evaluator. */
export interface HttpBoundaryDecision {
  readonly allowed: boolean;
  /** the class of the refusal: scheme, host, path, method, query, redirect */
  readonly code: string;
  readonly reason: string | null;
}

/**
 * The PURE HTTP boundary evaluator.
 *
 * It decides whether one HTTP request is inside the frozen boundary: the scheme, the host,
 * the path, the method, the query parameter domain (no extra key, no missing key, no
 * unknown value) and the redirect. It performs NO network and NO state: the same request
 * always produces the same decision, so the Cartesian boundary can be generated from it.
 */
export function evaluateHttpBoundary(
  endpoint: C1TShadowHttpEndpoint,
  query: Record<string, string | readonly string[]>,
  options: { readonly redirectLocation?: string | null } = {},
): HttpBoundaryDecision {
  if (endpoint.scheme !== 'https') {
    return { allowed: false, code: 'scheme', reason: `the scheme ${endpoint.scheme} is not https` };
  }
  if (typeof endpoint.host !== 'string' || endpoint.host === '') {
    return { allowed: false, code: 'host', reason: 'the endpoint has no host' };
  }
  if (typeof endpoint.path !== 'string' || !endpoint.path.startsWith('/')) {
    return { allowed: false, code: 'path', reason: 'the endpoint has no absolute path' };
  }
  if (endpoint.method !== 'GET' && endpoint.method !== 'HEAD') {
    return { allowed: false, code: 'method', reason: `the method ${endpoint.method} is not allowed` };
  }
  // The FROZEN predicate decides, and the evaluator classifies the refusal.
  if (!queryAllowed(endpoint, query)) {
    for (const key of Object.keys(query)) {
      if (!(key in endpoint.query)) {
        return { allowed: false, code: 'query_extra_key', reason: `the query key ${key} is not pinned` };
      }
    }
    for (const [key, allowed] of Object.entries(endpoint.query)) {
      const values = query[key];
      if (values === undefined) {
        return { allowed: false, code: 'query_missing_key', reason: `the query key ${key} is missing` };
      }
      const list = Array.isArray(values) ? values : [values];
      const domain = Array.isArray(allowed) ? allowed : [allowed];
      if (list.length === 0) {
        return { allowed: false, code: 'query_empty_value', reason: `the query key ${key} carries no value` };
      }
      for (const value of list) {
        if (!domain.includes(value)) {
          return { allowed: false, code: 'query_unknown_value', reason: `the value ${value} of ${key} is not pinned` };
        }
      }
    }
    return { allowed: false, code: 'query_outside_domain', reason: 'the query leaves the pinned parameter domain' };
  }
  if (options.redirectLocation !== undefined && options.redirectLocation !== null) {
    return { allowed: false, code: 'redirect', reason: `the redirect to ${options.redirectLocation} is denied` };
  }
  return { allowed: true, code: 'inside', reason: null };
}

function queryAllowed(endpoint: C1TShadowHttpEndpoint, query: Record<string, string | readonly string[]>): boolean {
  for (const [key, allowed] of Object.entries(endpoint.query)) {
    const values = query[key];
    if (values === undefined) return false;
    const list = Array.isArray(values) ? values : [values];
    const domain = Array.isArray(allowed) ? allowed : [allowed];
    if (list.length === 0) return false;
    for (const value of list) {
      if (!domain.includes(value)) return false;
    }
  }
  // No parameter outside the pinned domain.
  for (const key of Object.keys(query)) {
    if (!(key in endpoint.query)) return false;
  }
  return true;
}

/** Is the date inside the pinned window? */
function dateInside(date: string, from: string, to: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/u.test(date) && date >= from && date <= to;
}

/**
 * The parameter domain of every pinned BaoStock method.
 *
 * EVERY parameter of EVERY method is checked against the receipt BEFORE the child is
 * spawned. A parameter outside its domain refuses the call; there is no fallback.
 */
export function baostockParametersAllowed(
  allowlist: C1TShadowNetworkReceipt['baostockSdkAllowlist'],
  method: string,
  parameters: Record<string, unknown>,
): { allowed: boolean; reason: string | null } {
  const symbol = (value: unknown): boolean => typeof value === 'string' && /^(?:sh|sz)\.\d{6}$/u.test(value);
  switch (method) {
    case 'login':
    case 'logout':
      return Object.keys(parameters).length === 0
        ? { allowed: true, reason: null }
        : { allowed: false, reason: `the method ${method} takes no parameter` };
    case 'query_hs300_stocks':
      return parameters['date'] === allowlist.membershipDate && Object.keys(parameters).length === 1
        ? { allowed: true, reason: null }
        : { allowed: false, reason: 'the membership date is outside the pinned domain' };
    case 'query_trade_dates':
      return dateInside(String(parameters['start_date']), allowlist.calendarFrom, allowlist.calendarTo)
        && dateInside(String(parameters['end_date']), allowlist.calendarFrom, allowlist.calendarTo)
        && Object.keys(parameters).length === 2
        ? { allowed: true, reason: null }
        : { allowed: false, reason: 'the calendar window is outside the pinned domain' };
    case 'query_stock_basic':
      return symbol(parameters['code']) && Object.keys(parameters).length === 1
        ? { allowed: true, reason: null }
        : { allowed: false, reason: 'the symbol is outside the pinned domain' };
    case 'query_stock_industry':
      return symbol(parameters['code']) && parameters['date'] === allowlist.membershipDate && Object.keys(parameters).length === 2
        ? { allowed: true, reason: null }
        : { allowed: false, reason: 'the symbol or industry date is outside the pinned domain' };
    case 'query_history_k_data_plus':
      return symbol(parameters['code'])
        && parameters['fields'] === allowlist.priceFields
        && parameters['frequency'] === allowlist.frequency
        && parameters['adjustflag'] === allowlist.adjustflag
        && dateInside(String(parameters['start_date']), allowlist.priceFrom, allowlist.priceTo)
        && dateInside(String(parameters['end_date']), allowlist.priceFrom, allowlist.priceTo)
        && Object.keys(parameters).length === 6
        ? { allowed: true, reason: null }
        : { allowed: false, reason: 'the price query is outside the pinned domain' };
    default:
      return { allowed: false, reason: `the method ${method} is not on the allowlist` };
  }
}

/**
 * The bounded fact adapter.
 *
 * It is the ONLY way this shadow reaches a provider.
 */
export class BoundedFactAdapter {
  readonly attempts: NetworkAttempt[] = [];
  readonly budget: AttemptAuthority;
  readonly network: C1TShadowNetworkReceipt;

  private readonly fetchImpl: typeof fetch;
  private readonly providerIdentityVerifier: () => ProviderIdentityReport;
  private readonly baostockHelper: string;
  private readonly pythonExecutable: string;
  readonly pythonIdentity: PythonExecutableIdentity;
  private frozenMembership: ReadonlySet<string> | null = null;

  constructor(options: BoundedFactAdapterOptions) {
    assertVerifiedStart(options.start);
    this.network = options.start.receipt.network;
    this.budget = options.attemptAuthority;
    if (this.budget.total !== this.network.totalAttemptBudget) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_NOT_RESERVED', 'the durable attempt authority has the wrong total', {
        expected: this.network.totalAttemptBudget, observed: this.budget.total,
      });
    }
    this.fetchImpl = options.fetchImpl ?? fetch;
    this.providerIdentityVerifier = options.providerIdentityVerifier ?? (() => {
      const authorization = verifyProviderAuthorizationChain();
      const interpreter = assertPinnedPythonIdentity();
      const helperSha256 = createHash('sha256').update(readFileSync(BAOSTOCK_HELPER)).digest('hex');
      return verifyProviderIdentity(
        authorization.observation,
        authorization.providerIdentityExpectation,
        { path: interpreter.path, realpath: interpreter.realpath, sha256: interpreter.sha256, bytes: interpreter.bytes },
        helperSha256,
      );
    });
    this.baostockHelper = BAOSTOCK_HELPER;
    this.pythonExecutable = BAOSTOCK_PYTHON;
    this.pythonIdentity = assertPinnedPythonIdentity();
    const helperSha256 = createHash('sha256').update(readFileSync(this.baostockHelper)).digest('hex');
    if (helperSha256 !== BAOSTOCK_HELPER_SHA256) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the fixed BaoStock helper drifted', {
        expected: BAOSTOCK_HELPER_SHA256, observed: helperSha256,
      });
    }
  }

  private reserveAttempt(identity: unknown): number {
    return this.budget.reserve(identity).sequence;
  }

  private recordAttempt(attempt: NetworkAttempt): void {
    this.budget.recordTerminal(attempt.sequence, attempt);
    this.attempts.push(attempt);
  }

  /** The endpoint of a provider, if it is on the list. */
  private endpointFor(provider: string): C1TShadowHttpEndpoint {
    const endpoint = this.network.httpAllowlist.find((entry) => entry.provider === provider);
    if (!endpoint) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_NOT_ALLOWED', `the provider ${provider} is not on the allowlist`, { provider });
    }
    return endpoint;
  }

  /**
   * One HTTP fact request, with the pinned retries.
   *
   * The redirect is refused: the adapter never follows one.
   */
  async fetchFact(
    provider: string,
    query: Record<string, string | readonly string[]>,
  ): Promise<HttpFactResponse> {
    // THE PROVIDER IDENTITY IS VERIFIED BEFORE ANY RESERVATION, ANY FETCH AND ANY SOCKET.
    // A failing identity verifier produces ZERO reservation and ZERO transport call.
    const identity = this.providerIdentityVerifier();
    if (!identity.ok) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the installed provider distribution does not match the authorized identity', {
        failures: identity.failures, recordMismatches: identity.recordMismatches.slice(0, 8),
      });
    }
    const endpoint = this.endpointFor(provider);
    const boundary = evaluateHttpBoundary(endpoint, query);
    if (!boundary.allowed) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_PATH_REFUSED', `the request of ${provider} leaves the pinned boundary (${boundary.code}): ${boundary.reason}`, {
        provider, boundary: boundary.code, reason: boundary.reason,
      });
    }
    const url = new URL(endpoint.path, `https://${endpoint.host}`);
    for (const [key, value] of Object.entries(query)) {
      for (const item of Array.isArray(value) ? value : [value]) url.searchParams.append(key, item);
    }
    const target = url.toString();
    if (!target.startsWith(`https://${endpoint.host}${endpoint.path}`)) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_HOST_REFUSED', `the request target ${target} is not the pinned host and path`, { provider, target });
    }

    const maxRetries = this.network.retryCountPerRequest;
    let lastError: unknown = null;
    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      const sequence = this.reserveAttempt(projectHttpRequest(provider, endpoint.method, target, query));
      try {
        const response = await this.fetchImpl(target, {
          method: endpoint.method,
          redirect: 'manual',
          signal: AbortSignal.timeout(this.network.timeoutSeconds * 1000),
        });
        const location = response.headers.get('location');
        if (response.status >= 300 && response.status < 400) {
          this.recordAttempt({
            sequence, transport: 'http', provider, method: endpoint.method, url: target, query,
            status: response.status, redirectChain: location ? [location] : [],
            responseHeadersSha256: headerDigest(response.headers), rawBytesSha256: null, byteLength: 0,
            connections: 1,
            terminal: 'refused', reason: 'redirect_refused',
          });
          throw new C1TShadowError('C1T_SHADOW_NETWORK_REDIRECT_REFUSED', `the provider ${provider} answered a redirect, which is denied`, { provider, location });
        }
        if (!response.ok) {
          this.recordAttempt({
            sequence, transport: 'http', provider, method: endpoint.method, url: target, query,
            status: response.status, redirectChain: [],
            responseHeadersSha256: headerDigest(response.headers), rawBytesSha256: null, byteLength: 0,
            connections: 1,
            terminal: 'failed', reason: `http_${response.status}`,
          });
          lastError = new Error(`the provider ${provider} answered ${response.status}`);
          continue;
        }
        const bounded = await readBoundedBody(response, this.network.maximumResponseBytesPerAttempt);
        if (bounded.exceeded) {
          this.recordAttempt({
            sequence, transport: 'http', provider, method: endpoint.method, url: target, query,
            status: response.status, redirectChain: [],
            responseHeadersSha256: headerDigest(response.headers), rawBytesSha256: null, byteLength: bounded.byteLength,
            connections: 1,
            terminal: 'refused', reason: 'response_too_large',
          });
          throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED', `the response of ${provider} exceeds the pinned maximum size`, { provider, byteLength: bounded.byteLength });
        }
        const body = bounded.body;
        const rawBytesSha256 = createHash('sha256').update(body).digest('hex');
        this.recordAttempt({
          sequence, transport: 'http', provider, method: endpoint.method, url: target, query,
          status: response.status, redirectChain: [],
          responseHeadersSha256: headerDigest(response.headers), rawBytesSha256, byteLength: body.byteLength,
          connections: 1,
          terminal: 'ok', reason: null,
        });
        return { status: response.status, body, rawBytesSha256, headersSha256: headerDigest(response.headers) };
      } catch (error) {
        if (error instanceof C1TShadowError) throw error;
        this.recordAttempt({
          sequence, transport: 'http', provider, method: endpoint.method, url: target, query,
          status: null, redirectChain: [], responseHeadersSha256: null, rawBytesSha256: null, byteLength: 0,
          connections: 1,
          terminal: 'failed', reason: String(error).slice(0, 160),
        });
        lastError = error;
      }
    }
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED', `the provider ${provider} failed after ${maxRetries + 1} attempts`, {
      provider, reason: String(lastError).slice(0, 200),
    });
  }

  /**
   * The PRE-FLIGHT of the BaoStock transport.
   *
   * It spawns the helper WITHOUT a query, so NO socket is opened, and it compares the
   * identity of the installed package with the pinned one: the pip version, the module
   * version, the client host and port and the digest of the source tree.
   */
  preflightBaostock(): { version: string; moduleVersion: string; host: string; port: number; sourceTreeSha256: string } {
    const allowlist = this.network.baostockSdkAllowlist;
    const request = canonicalJson({ method: 'preflight', parameters: {}, allowlist: {
      pipVersion: allowlist.pipVersion, moduleVersion: allowlist.moduleVersion, host: allowlist.host, port: allowlist.port,
    } });
    let stdout: string;
    try {
      stdout = execFileSync(this.pythonExecutable, [this.baostockHelper, '--request', request, '--preflight'], {
        encoding: 'utf8', maxBuffer: this.network.maximumResponseBytesPerAttempt, timeout: this.network.timeoutSeconds * 1000,
      });
    } catch (error) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the baostock pre-flight failed', {
        reason: String(error).slice(0, 200),
      });
    }
    const parsed = JSON.parse(stdout.trim().split('\n').filter(Boolean).at(-1) ?? '{}') as {
      error?: string; version?: string; moduleVersion?: string; host?: string; port?: number; sourceTreeSha256?: string;
    };
    if (parsed.error) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', `the baostock pre-flight refused: ${parsed.error}`, { reason: parsed.error });
    }
    if (parsed.version !== allowlist.pipVersion) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', `the baostock pip version is ${parsed.version}, not ${allowlist.pipVersion}`, {
        expected: allowlist.pipVersion, observed: parsed.version ?? null,
      });
    }
    if (parsed.moduleVersion !== allowlist.moduleVersion) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', `the baostock module version is ${parsed.moduleVersion}, not ${allowlist.moduleVersion}`, {
        expected: allowlist.moduleVersion, observed: parsed.moduleVersion ?? null,
      });
    }
    if (parsed.host !== allowlist.host || Number(parsed.port) !== Number(allowlist.port)) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', `the baostock endpoint is ${parsed.host}:${parsed.port}, not ${allowlist.host}:${allowlist.port}`, {
        expected: { host: allowlist.host, port: allowlist.port }, observed: { host: parsed.host ?? null, port: parsed.port ?? null },
      });
    }
    if (parsed.sourceTreeSha256 !== allowlist.pythonSourceTreeDigest) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', `the baostock source tree digest is ${parsed.sourceTreeSha256}, not ${allowlist.pythonSourceTreeDigest}`, {
        expected: allowlist.pythonSourceTreeDigest, observed: parsed.sourceTreeSha256 ?? null,
      });
    }
    return {
      version: String(parsed.version), moduleVersion: String(parsed.moduleVersion),
      host: String(parsed.host), port: Number(parsed.port), sourceTreeSha256: String(parsed.sourceTreeSha256),
    };
  }

  /**
   * One BaoStock query.
   *
   * The order is fixed: the method, EVERY parameter, the BUDGET RESERVATION, the pre-flight
   * identity, the child, and the re-verification of the identity the child returns.
   */
  queryBaostock(
    method: string,
    parameters: Record<string, unknown>,
  ): { rows: unknown[]; attempt: NetworkAttempt } {
    const allowlist = this.network.baostockSdkAllowlist;
    if (!allowlist.methods.includes(method)) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_METHOD_REFUSED', `the baostock method ${method} is not on the allowlist`, { method, allowlist: allowlist.methods });
    }
    const domain = baostockParametersAllowed(allowlist, method, parameters);
    if (!domain.allowed) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_PARAMETER_REFUSED', `the parameters of ${method} are outside the pinned domain: ${domain.reason}`, {
        method, parameters, reason: domain.reason,
      });
    }
    // THE PROVIDER IDENTITY IS VERIFIED BEFORE THE CHILD AND BEFORE THE SOCKET. The
    // installed distribution must match the authorized manifest and RECORD exactly.
    const identity = this.providerIdentityVerifier();
    if (!identity.ok) {
      throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the installed provider distribution does not match the authorized identity', {
        failures: identity.failures, recordMismatches: identity.recordMismatches.slice(0, 8),
      });
    }
    const requestedSymbol = typeof parameters['code'] === 'string' ? parameters['code'] : null;
    if (requestedSymbol !== null && (this.frozenMembership === null || !this.frozenMembership.has(requestedSymbol))) {
      throw new C1TShadowError(
        'C1T_SHADOW_NETWORK_PARAMETER_REFUSED',
        `the symbol ${requestedSymbol} is not in the exact membership returned for ${allowlist.membershipDate}`,
        { method, symbol: requestedSymbol, membershipLoaded: this.frozenMembership !== null },
      );
    }
    const request = canonicalJson({ method, parameters, allowlist: {
      pipVersion: allowlist.pipVersion, moduleVersion: allowlist.moduleVersion, host: allowlist.host, port: allowlist.port,
    } });
    let lastError: unknown = null;
    for (let retry = 0; retry <= this.network.retryCountPerRequest; retry += 1) {
      // The helper is constrained to exactly one TCP connection. Reserve that unit
      // before the child exists; every retry receives its own sequence and ledger row.
      const sequence = this.reserveAttempt(projectBaostockRequest('baostock', method, `tcp://${allowlist.host}:${allowlist.port}`, parameters, retry));
      try {
        this.preflightBaostock();
      } catch (error) {
        this.recordAttempt({
          sequence, transport: 'baostock', provider: 'baostock', method, url: `tcp://${allowlist.host}:${allowlist.port}`,
          query: { parameters, retry }, status: null, redirectChain: [], responseHeadersSha256: null, rawBytesSha256: null,
          byteLength: 0, connections: 0, terminal: 'refused', reason: String((error as Error).message).slice(0, 200),
        });
        throw error;
      }

      let stdout = '';
      let childFailure: unknown = null;
      try {
        stdout = execFileSync(this.pythonExecutable, [this.baostockHelper, '--request', request], {
          encoding: 'utf8', maxBuffer: this.network.maximumResponseBytesPerAttempt, timeout: this.network.timeoutSeconds * 1000,
        });
      } catch (error) {
        childFailure = error;
        const captured = (error as { stdout?: string | Buffer }).stdout;
        stdout = Buffer.isBuffer(captured) ? captured.toString('utf8') : captured ?? '';
      }
      let parsed: {
        rows?: unknown[]; error?: string; rawBytesSha256?: string; version?: string; moduleVersion?: string;
        host?: string; port?: number; connections?: number; sourceTreeSha256?: string;
      } = {};
      try {
        parsed = JSON.parse(stdout.trim().split('\n').filter(Boolean).at(-1) ?? '{}') as typeof parsed;
      } catch {
        // A truncated or non-JSON child response is a failed bounded attempt.
      }

      if (parsed.version !== allowlist.pipVersion
        || parsed.moduleVersion !== allowlist.moduleVersion
        || parsed.host !== allowlist.host
        || Number(parsed.port) !== Number(allowlist.port)
        || parsed.sourceTreeSha256 !== allowlist.pythonSourceTreeDigest) {
        this.recordAttempt({
          sequence, transport: 'baostock', provider: 'baostock', method, url: `tcp://${allowlist.host}:${allowlist.port}`,
          query: { parameters, retry }, status: null, redirectChain: [], responseHeadersSha256: null,
          rawBytesSha256: parsed.rawBytesSha256 ?? null, byteLength: Buffer.byteLength(stdout), connections: 0,
          terminal: 'refused', reason: 'helper_identity_drift',
        });
        throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the helper returned an identity that is not the pinned one', {
          expected: { pipVersion: allowlist.pipVersion, moduleVersion: allowlist.moduleVersion, host: allowlist.host, port: allowlist.port },
          observed: { pipVersion: parsed.version ?? null, moduleVersion: parsed.moduleVersion ?? null, host: parsed.host ?? null, port: parsed.port ?? null },
        });
      }
      const connections = Number(parsed.connections ?? (parsed.error ? 1 : 0));
      const expectedConnections = method === 'logout' ? 0 : 1;
      if (connections !== expectedConnections) {
        this.recordAttempt({
          sequence, transport: 'baostock', provider: 'baostock', method, url: `tcp://${allowlist.host}:${allowlist.port}`,
          query: { parameters, retry }, status: null, redirectChain: [], responseHeadersSha256: null,
          rawBytesSha256: parsed.rawBytesSha256 ?? null, byteLength: Buffer.byteLength(stdout), connections,
          terminal: 'refused', reason: 'helper_connection_count_drift',
        });
        throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the helper opened an unexpected number of TCP connections', {
          method, expectedConnections, connections,
        });
      }
      if (parsed.error || childFailure) {
        const reason = parsed.error ?? String(childFailure);
        this.recordAttempt({
          sequence, transport: 'baostock', provider: 'baostock', method, url: `tcp://${allowlist.host}:${allowlist.port}`,
          query: { parameters, retry }, status: null, redirectChain: [], responseHeadersSha256: null,
          rawBytesSha256: parsed.rawBytesSha256 ?? null, byteLength: Buffer.byteLength(stdout), connections,
          terminal: 'failed', reason: reason.slice(0, 160),
        });
        lastError = reason;
        continue;
      }
      const attempt: NetworkAttempt = {
        sequence, transport: 'baostock', provider: 'baostock', method, url: `tcp://${allowlist.host}:${allowlist.port}`,
        query: { parameters, retry }, status: 200, redirectChain: [], responseHeadersSha256: null,
        rawBytesSha256: parsed.rawBytesSha256 ?? null, byteLength: Buffer.byteLength(stdout), connections,
        terminal: 'ok', reason: null,
      };
      if (method === 'query_hs300_stocks') {
        const members = new Set<string>();
        for (const row of parsed.rows ?? []) {
          const code = String((row as Record<string, unknown>)['code'] ?? '');
          if (!/^(?:sh|sz)\.\d{6}$/u.test(code)) {
            this.recordAttempt({ ...attempt, status: null, terminal: 'refused', reason: 'invalid_membership_symbol' });
            throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the pinned membership response contains an invalid symbol', {
              membershipDate: allowlist.membershipDate, code,
            });
          }
          members.add(code);
        }
        if (members.size === 0) {
          this.recordAttempt({ ...attempt, status: null, terminal: 'refused', reason: 'empty_membership' });
          throw new C1TShadowError('C1T_SHADOW_NETWORK_IDENTITY_DRIFT', 'the pinned membership response is empty', {
            membershipDate: allowlist.membershipDate,
          });
        }
        this.frozenMembership = members;
      }
      this.recordAttempt(attempt);
      return { rows: parsed.rows ?? [], attempt };
    }
    throw new C1TShadowError('C1T_SHADOW_NETWORK_BUDGET_EXHAUSTED', `the baostock query ${method} failed after its bounded retries`, {
      method, attempts: this.network.retryCountPerRequest + 1, reason: String(lastError).slice(0, 200),
    });
  }

  /** The attempt ledger of this adapter. */
  ledger(): NetworkAttempt[] { return this.attempts.map((entry) => ({ ...entry })); }
}
