/**
 * The read-only session of the in-process presentation host.
 *
 * Contract: FAMS mainline integration contract v1.1 section 5 and the R1 addendum.
 *
 * The session is a short lived local read identity. The client never chooses a
 * principal, a scope or an account: it asks the host for the session and then lets the
 * browser send the host only cookie back with every same origin request.
 *
 * The rules this module implements:
 *  - the bootstrap is a single flight: concurrent callers share one request;
 *  - every session carries a client side token that is regenerated with every bootstrap.
 *    The identity is the pair of that token and the generation the host reported, so a
 *    host restart can never make a new session look like an old one;
 *  - a read is stamped with the identity that issued it. The caller compares that stamp
 *    with the live identity, so a late response can never be labelled with a newer
 *    session;
 *  - only a 401 recovers. The recovery is bound to the identity of the failed request, so
 *    two concurrent 401 answers share one recovery instead of racing two bootstraps. A 403
 *    is never upgraded;
 *  - the session state is subscribable, so a page re-renders when the session changes
 *    and can hide the data of an expired or replaced session;
 *  - a failed bootstrap never loops.
 */

import { useSyncExternalStore } from 'react'

/** The fixed bootstrap route of the read-only surface. */
export const READ_ONLY_SESSION_ROUTE = '/api/v1/research-history/session'

export class ReadOnlySessionError extends Error {
  constructor(
    public readonly code: string,
    public readonly status: number,
    message: string,
  ) {
    super(message)
    this.name = 'ReadOnlySessionError'
  }
}

export type ReadOnlySessionState = {
  /**
   * An opaque client side token. It is regenerated for every session, so the identity
   * of a session never collides with the identity of a session of an earlier host
   * process.
   */
  clientToken: string
  /** The generation the host reported for this session. */
  serverGeneration: number
  expiresAt: string
  scopes: readonly string[]
}

/**
 * The identity of a session. It is the pair of the client token and the host
 * generation, so it changes with every session and never repeats across a host restart.
 */
export type ReadOnlyIdentity = string

/** The result of a read: the payload and the identity that issued the request. */
export type ReadOnlyResult<T> = {
  payload: T
  /** The identity that issued this request. */
  identity: ReadOnlyIdentity
  /** The moment the answer arrived. */
  receivedAt: number
}

let currentSession: ReadOnlySessionState | null = null
let sessionPromise: Promise<ReadOnlySessionState> | null = null
let currentIdentity: ReadOnlyIdentity = ''
let expiryTimer: ReturnType<typeof setTimeout> | null = null
const listeners = new Set<() => void>()
/** The pending recoveries, keyed by the identity of the failed request. */
const recoveries = new Map<ReadOnlyIdentity, Promise<ReadOnlySessionState>>()

function identityOf(state: ReadOnlySessionState): ReadOnlyIdentity {
  return `${state.clientToken}#${state.serverGeneration}`
}

function publish(): void {
  for (const listener of [...listeners]) listener()
}

function newClientToken(): string {
  try {
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID()
  } catch {
    // fall through to the weaker token
  }
  return `c${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
}

/* ------------------------------------------------------------- the store */

export function subscribeReadOnlySession(listener: () => void): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function getReadOnlySessionSnapshot(): ReadOnlySessionState | null {
  return currentSession
}

export function getReadOnlyIdentitySnapshot(): ReadOnlyIdentity {
  return currentIdentity
}

/** The live session identity. It is empty when no session was opened yet. */
export function readOnlyIdentity(): ReadOnlyIdentity {
  return currentIdentity
}

/** The scopes the host granted to the current session. */
export function readOnlySessionScopes(): readonly string[] {
  return currentSession?.scopes ?? []
}

/** True when the current session holds the given scope. */
export function readOnlySessionHasScope(scope: string): boolean {
  return readOnlySessionScopes().includes(scope)
}

/**
 * True when the current session has passed its absolute lifetime.
 *
 * A session that expired hides the data that was read with it: the page must not show
 * a result that the host would no longer serve.
 */
export function readOnlySessionExpired(now: number = Date.now()): boolean {
  if (!currentSession) return false
  const expiresAt = Date.parse(currentSession.expiresAt)
  if (!Number.isFinite(expiresAt)) return false
  return expiresAt <= now
}

/** Drops the current session so that the next read opens a new one. */
export function resetReadOnlySession(): void {
  if (expiryTimer !== null) clearTimeout(expiryTimer)
  expiryTimer = null
  sessionPromise = null
  currentSession = null
  currentIdentity = ''
  publish()
}

/* -------------------------------------------------------------- bootstrap */

async function bootstrap(): Promise<ReadOnlySessionState> {
  let response: Response
  try {
    response = await fetch(READ_ONLY_SESSION_ROUTE, {
      method: 'POST',
      credentials: 'same-origin',
      cache: 'no-store',
      headers: { Accept: 'application/json' },
      signal: AbortSignal.timeout(10000),
    })
  } catch (error) {
    throw new ReadOnlySessionError(
      'SESSION_BOOTSTRAP_FAILED',
      0,
      error instanceof Error ? error.message : 'the read-only session could not be opened',
    )
  }
  if (!response.ok) {
    throw new ReadOnlySessionError(
      'SESSION_BOOTSTRAP_FAILED',
      response.status,
      `the read-only session could not be opened (${response.status})`,
    )
  }
  let payload: { generation?: number; expiresAt?: string; scopes?: string[] } | null = null
  try {
    payload = await response.json() as { generation?: number; expiresAt?: string; scopes?: string[] }
  } catch {
    payload = null
  }
  const state: ReadOnlySessionState = {
    clientToken: newClientToken(),
    serverGeneration: typeof payload?.generation === 'number' ? payload.generation : 0,
    expiresAt: typeof payload?.expiresAt === 'string' ? payload.expiresAt : '',
    scopes: Array.isArray(payload?.scopes) ? payload.scopes : [],
  }
  const remaining = Date.parse(state.expiresAt) - Date.now()
  if (!Number.isFinite(remaining) || remaining <= 0) {
    throw new ReadOnlySessionError('SESSION_BOOTSTRAP_INVALID', 0, 'the host returned no valid absolute session lifetime')
  }
  currentSession = state
  currentIdentity = identityOf(state)
  if (expiryTimer !== null) clearTimeout(expiryTimer)
  const identity = currentIdentity
  expiryTimer = setTimeout(() => { if (currentIdentity === identity) resetReadOnlySession() }, Math.min(remaining, 2147483647))
  ;(expiryTimer as unknown as { unref?: () => void }).unref?.()
  publish()
  return state
}

/**
 * Opens the session once. Concurrent callers share the same request; a failure is not
 * retried in a loop, so a broken host cannot turn into a request storm.
 */
export function ensureReadOnlySession(): Promise<ReadOnlySessionState> {
  if (readOnlySessionExpired()) resetReadOnlySession()
  if (!sessionPromise) {
    sessionPromise = bootstrap().catch((error: unknown) => {
      sessionPromise = null
      throw error
    })
  }
  return sessionPromise
}

/**
 * Recovers a session that the host refused.
 *
 * The recovery is bound to the identity of the failed request. Two requests that failed
 * with the same session share one recovery; a request that failed with an older session
 * never cancels the recovery of a newer one.
 */
function recover(identity: ReadOnlyIdentity): Promise<ReadOnlySessionState> {
  const existing = recoveries.get(identity)
  if (existing) return existing
  if (currentIdentity.length > 0 && currentIdentity !== identity && currentSession) {
    // The session was already replaced while this request was in flight. The late failure
    // of the older identity must not reset the newer session.
    return Promise.resolve(currentSession)
  }
  const promise = (async () => {
    resetReadOnlySession()
    return await ensureReadOnlySession()
  })()
  recoveries.set(identity, promise)
  promise.catch(() => undefined).finally(() => { recoveries.delete(identity) })
  return promise
}

async function readFailure(response: Response): Promise<ReadOnlySessionError> {
  let code = `HTTP_${response.status}`
  let message = `请求失败（${response.status}）`
  try {
    const body = await response.json() as { code?: unknown; message?: unknown }
    if (typeof body?.code === 'string') code = body.code
    if (typeof body?.message === 'string') message = body.message
  } catch {
    // keep the generic message
  }
  return new ReadOnlySessionError(code, response.status, message)
}

/**
 * Performs one read against the read-only surface.
 *
 * The request always carries the same origin credentials. The answer is stamped with
 * the identity that issued it, so the caller can reject a late response of an older
 * session. A 401 is recovered exactly once per call, and the recovery is shared with
 * the other requests that failed with the same session. A 403 is never upgraded.
 */
export async function readOnlyFetch<T>(
  path: string,
  options: { signal?: AbortSignal; accept?: string } = {},
): Promise<ReadOnlyResult<T>> {
  const session = await ensureReadOnlySession()
  const identity = identityOf(session)
  const request = async () => fetch(path, {
    method: 'GET',
    credentials: 'same-origin',
    cache: 'no-store',
    headers: { Accept: options.accept ?? 'application/json' },
    ...(options.signal ? { signal: options.signal } : {}),
  })

  let response = await request()
  let issuedIdentity = identity
  if (response.status === 401) {
    const next = await recover(identity)
    issuedIdentity = identityOf(next)
    if (options.signal?.aborted) {
      throw new ReadOnlySessionError('REQUEST_ABORTED', 0, 'the read was cancelled before it could be repeated')
    }
    response = await request()
  }
  if (!response.ok) throw await readFailure(response)
  return { payload: await response.json() as T, identity: issuedIdentity, receivedAt: Date.now() }
}

/* ------------------------------------------------------------ the React hook */

/**
 * The live session identity as a React value.
 *
 * The page re-renders when the session changes, so a replaced or expired session hides
 * the data that was read with the old one.
 */
export function useReadOnlyIdentity(): ReadOnlyIdentity {
  return useSyncExternalStore(subscribeReadOnlySession, getReadOnlyIdentitySnapshot, getReadOnlyIdentitySnapshot)
}

/** The live session state as a React value. */
export function useReadOnlySession(): ReadOnlySessionState | null {
  return useSyncExternalStore(subscribeReadOnlySession, getReadOnlySessionSnapshot, getReadOnlySessionSnapshot)
}
