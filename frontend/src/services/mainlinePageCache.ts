/**
 * The scoped page cache of the mainline pages.
 *
 * Contract: FAMS mainline integration contract v1.1 section 4 (缓存按主体/账户/策略版本/日期/记录)
 * and the R1 addendum.
 *
 * A cache entry is only ever reused for the exact scope it was read with:
 *
 *   subject → account → strategy → version → scenario → interval → record
 *
 * and for the session that read it. Switching any of them isolates the data
 * immediately; a stale entry is never presented as a current one. The entry keeps the
 * moment it was read, so the page can state the as-of time and offer an explicit
 * refresh instead of silently refetching.
 *
 * The cache is never an authorisation source: it holds the answer of a read that was
 * already allowed.
 */

import type { ReadOnlyIdentity } from './readOnlySession'

/** The scope a cached value belongs to. A missing part of the scope is part of the key. */
export type PageCacheScope = {
  subject?: string | null
  accountId?: string | null
  currency?: string | null
  strategyKey?: string | null
  version?: string | null
  scenario?: string | null
  start?: string | null
  end?: string | null
  recordId?: string | null
}

const SCOPE_ORDER: (keyof PageCacheScope)[] = [
  'subject', 'accountId', 'currency', 'strategyKey', 'version', 'scenario', 'start', 'end', 'recordId',
]

/** The canonical key of a scope. Two different scopes never share a key. */
export function pageCacheKey(scope: PageCacheScope): string {
  return JSON.stringify(SCOPE_ORDER.map((key) => {
    const value = scope[key]
    return value === null || value === undefined || value === '' ? '~' : String(value)
  }))
}

export type PageCacheEntry<T> = {
  value: T
  /** The moment the value was read. */
  asOf: number
  /** The moment the entry stops being usable. */
  expiresAt: number
  /** The scope key. */
  key: string
  /** The session that read the value. */
  sessionKey: string
}

/** The default lifetime of a cached value. */
export const MAINLINE_PAGE_CACHE_TTL_MS = 120_000

export class ScopedPageCache {
  private readonly entries = new Map<string, PageCacheEntry<unknown>>()

  constructor(
    private readonly ttlMs: number = MAINLINE_PAGE_CACHE_TTL_MS,
    private readonly maxEntries: number = 64,
  ) {}

  /**
   * Reads a cached value.
   *
   * The value is only returned when it belongs to the same scope and the same session
   * and it has not expired. An expired entry is dropped and reported as a miss, so the
   * caller can show the previous as-of time and offer an explicit refresh.
   */
  read<T>(key: string, sessionKey: ReadOnlyIdentity | string): PageCacheEntry<T> | null {
    const entry = this.entries.get(key) as PageCacheEntry<T> | undefined
    if (!entry) return null
    if (entry.sessionKey !== sessionKey) {
      this.entries.delete(key)
      return null
    }
    if (entry.expiresAt <= Date.now()) {
      return null
    }
    return entry
  }

  /** Reads a cached value even when it has expired, so the page can show its as-of time. */
  readStale<T>(key: string, sessionKey: ReadOnlyIdentity | string): PageCacheEntry<T> | null {
    const entry = this.entries.get(key) as PageCacheEntry<T> | undefined
    if (!entry) return null
    if (entry.sessionKey !== sessionKey) return null
    return entry
  }

  /** Writes a value for a scope and a session. */
  write<T>(
    key: string,
    sessionKey: ReadOnlyIdentity | string,
    value: T,
    asOf: number = Date.now(),
  ): PageCacheEntry<T> {
    const entry: PageCacheEntry<T> = {
      value,
      asOf,
      expiresAt: asOf + this.ttlMs,
      key,
      sessionKey: String(sessionKey),
    }
    this.entries.set(key, entry as PageCacheEntry<unknown>)
    while (this.entries.size > this.maxEntries) {
      const oldest = this.entries.keys().next()
      if (oldest.done) break
      this.entries.delete(oldest.value)
    }
    return entry
  }

  /** Drops the entries of one scope, or every entry when no prefix is given. */
  invalidate(prefix?: string): void {
    if (!prefix) {
      this.entries.clear()
      return
    }
    for (const key of [...this.entries.keys()]) {
      if (key.startsWith(prefix)) this.entries.delete(key)
    }
  }

  /** The number of entries that are currently held. */
  get size(): number {
    return this.entries.size
  }
}

/** The cache of the research history page. */
export const researchHistoryCache = new ScopedPageCache()

/** The cache of the actual performance page. */
export const actualPerformanceCache = new ScopedPageCache()

/**
 * The scope of a research history read.
 *
 * The record is the version, the scenario and the observed window: two reads of a
 * different window are two different records and never share a cache entry.
 */
export function researchHistoryScope(input: {
  strategyKey: string
  version: string | null
  scenario: string | null
  start: string | null
  end: string | null
}): PageCacheScope {
  return {
    subject: 'research-history',
    strategyKey: input.strategyKey,
    version: input.version,
    scenario: input.scenario,
    start: input.start,
    end: input.end,
  }
}

/** Keys a research observation by both the reader session and its exact record. */
export function researchHistoryRecordKey(identity: ReadOnlyIdentity, recordId: string): string {
  return pageCacheKey({ subject: JSON.stringify(['research-history', identity]), recordId })
}

/** The scope of an actual performance read. */
export function actualPerformanceScope(input: {
  accountId: string
  currency: string
  start: string
  end: string
  basketId?: string | null
  strategyKey?: string | null
}): PageCacheScope {
  return {
    subject: 'actual-performance',
    accountId: input.accountId,
    currency: input.currency,
    strategyKey: input.strategyKey ?? null,
    start: input.start,
    end: input.end,
    recordId: input.basketId ?? null,
  }
}
