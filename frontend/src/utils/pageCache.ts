type CacheEnvelope<T> = { savedAt: number; data: T }
const memoryCache = new Map<string, CacheEnvelope<unknown>>()

export function readPageCache<T>(key: string, ttlMs: number): { data: T; fresh: boolean } | null {
  const memoryValue = memoryCache.get(key) as CacheEnvelope<T> | undefined
  if (memoryValue) return { data: memoryValue.data, fresh: Date.now() - memoryValue.savedAt <= ttlMs }
  try {
    const parsed = JSON.parse(window.sessionStorage.getItem(`fams.page-cache.${key}`) || 'null') as CacheEnvelope<T> | null
    if (!parsed || typeof parsed.savedAt !== 'number') return null
    memoryCache.set(key, parsed)
    return { data: parsed.data, fresh: Date.now() - parsed.savedAt <= ttlMs }
  } catch { return null }
}

export function writePageCache<T>(key: string, data: T) {
  const envelope: CacheEnvelope<T> = { savedAt: Date.now(), data }
  memoryCache.set(key, envelope)
  try { window.sessionStorage.setItem(`fams.page-cache.${key}`, JSON.stringify(envelope)) } catch { /* large research payloads remain in memory */ }
}

export function clearPageCache(key: string) {
  memoryCache.delete(key)
  try { window.sessionStorage.removeItem(`fams.page-cache.${key}`) } catch { /* ignore */ }
}
