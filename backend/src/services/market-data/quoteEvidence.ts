import { timestamp } from '../../platform/strategy-release/validate.js'

export const ETF_QUOTE_MAX_AGE_MS = 300000

type QuoteEvidence = { kind: string; price: string; sessionId: string; observedAt: string; publishedAt: string }
type TradingInterval = { sessionId?: string; opensAt: string; closesAt: string }
type QuoteCheck =
  | { ok: true; expiresAt: number }
  | { ok: false; code: 'INPUT_INSUFFICIENT' | 'STALE_INPUT' | 'MARKET_CALENDAR_REQUIRED' | 'MARKET_CLOSED' }

export function checkQuoteEvidence(quote: QuoteEvidence, intervals: readonly TradingInterval[], cutoff: number, maxAgeMs: number): QuoteCheck {
  if (quote.kind !== 'quote' || !Number.isFinite(Number(quote.price)) || Number(quote.price) <= 0)
    return { ok: false, code: 'INPUT_INSUFFICIENT' }
  let observed: number, published: number
  try { observed = timestamp(quote.observedAt); published = timestamp(quote.publishedAt) } catch {
    return { ok: false, code: 'STALE_INPUT' }
  }
  if (!Number.isFinite(cutoff) || !Number.isSafeInteger(maxAgeMs) || maxAgeMs < 0
    || observed > published || published > cutoff || cutoff - observed > maxAgeMs)
    return { ok: false, code: 'STALE_INPUT' }

  const named = intervals.filter(interval => interval.sessionId === quote.sessionId)
  let sessions: { open: number; close: number }[]
  try { sessions = named.map(interval => ({ open: timestamp(interval.opensAt), close: timestamp(interval.closesAt) })) } catch {
    return { ok: false, code: 'MARKET_CALENDAR_REQUIRED' }
  }
  if (!sessions.length || sessions.some(interval => interval.open >= interval.close))
    return { ok: false, code: 'MARKET_CALENDAR_REQUIRED' }
  const matches = sessions.filter(interval => interval.open <= observed && cutoff < interval.close)
  if (matches.length > 1) return { ok: false, code: 'MARKET_CALENDAR_REQUIRED' }
  if (!matches.length) return { ok: false, code: 'MARKET_CLOSED' }
  // Quote age is inclusive. Plan expiration and session close are exclusive millisecond cutoffs.
  return { ok: true, expiresAt: Math.min(observed + maxAgeMs + 1, matches[0].close) }
}
