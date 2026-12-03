// Limit-order quantity rules only; does not establish fillability, T+1, or price limits.
// STAR source: https://edu.sse.com.cn/tib/qa/c/4761956.shtml
export function normalizeAshareOrderQuantity(symbol: string, side: 'buy' | 'sell', requested: number, held = 0): number {
  if (!/^(?:00[0-3]|30[01]|60[0135]|688)\d{3}$/.test(symbol) || !Number.isFinite(requested) || requested <= 0) return 0
  const star = symbol.startsWith('688')
  const maximum = star ? 100_000 : 1_000_000
  const quantity = Math.min(maximum, Math.floor(requested))
  if (side === 'sell') {
    if (!Number.isFinite(held) || held <= 0) return 0
    const balance = Math.floor(held)
    if (quantity >= balance) return balance
    if (star) return quantity >= 200 ? quantity : 0
    return Math.floor(quantity / 100) * 100
  }
  return star ? quantity >= 200 ? quantity : 0 : Math.floor(quantity / 100) * 100
}
