/**
 * Account and basket membership, derived from real data only.
 *
 * There is no `accountKey` column on Position and no hardcoded list of accounts or
 * baskets anywhere in this stage. Membership comes from the markers the application's own
 * import and capture flows already write:
 *
 *   account : 账户:同花顺 / 账户:支付宝 / 账户:ths ... or ScreenshotCapture.accountSource
 *   basket  : 资产桶:核心仓 / 资产桶:波动仓 ... or Portfolio.name when a basket is explicit
 *
 * A symbol whose account cannot be determined is NOT silently assigned to the 同花顺
 * account: it is reported as `blocked_unknown_account_membership` and the caller decides
 * what to do with it.
 */
import { prisma } from '../../db/prisma.js'

export type AccountSource = 'tonghuashun' | 'alipay'

export interface ScopedInstrument {
  symbol: string
  positionId: string
  quantity: number
  marketValue: number | null
  accountSource: AccountSource | null
  basketId: string | null
  markers: string[]
  /** Present when the account could not be determined from any marker. */
  blockedReason: string | null
}

export interface AccountBasketOption {
  accountKey: string
  accountSource: AccountSource
  symbolCount: number
  baskets: string[]
  source: 'position_markers' | 'screenshot_capture'
}

const ACCOUNT_ALIASES: Array<{ source: AccountSource; needles: string[] }> = [
  { source: 'alipay', needles: ['支付宝', 'alipay'] },
  { source: 'tonghuashun', needles: ['同花顺', 'tonghuashun', 'ths'] },
]

const ACCOUNT_LABEL = /账户\s*[:：]\s*([^,，\s;；]+)/
const BASKET_LABEL = /资产桶\s*[:：]\s*([^,，\s;；]+)/

export function parseMarkers(value: string | null | undefined): string[] {
  try {
    const parsed = JSON.parse(value || '[]')
    return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []
  } catch {
    return []
  }
}

/** The account named by a marker, or null when no marker names one. */
export function accountSourceFromMarkers(markers: string[]): { source: AccountSource; accountKey: string } | null {
  const text = markers.join(' ')
  const lower = text.toLowerCase()
  const labelled = text.match(ACCOUNT_LABEL)
  for (const { source, needles } of ACCOUNT_ALIASES) {
    if (!needles.some((needle) => lower.includes(needle))) continue
    const accountKey = labelled && needles.some((needle) => labelled[1].toLowerCase().includes(needle))
      ? labelled[1]
      : source === 'alipay' ? '支付宝' : '同花顺'
    return { source, accountKey }
  }
  return null
}

/** The basket named by a marker, or null. Never invented. */
export function basketFromMarkers(markers: string[]): string | null {
  for (const marker of markers) {
    const matched = marker.match(BASKET_LABEL)
    if (matched) return matched[1]
  }
  // A `账户·桶` style tag ("同花顺·核心仓") names the basket after the middle dot.
  for (const marker of markers) {
    const parts = marker.split('·').map((part) => part.trim()).filter(Boolean)
    if (parts.length >= 2 && parts[0] !== '') return parts[1]
  }
  return null
}

export function normalizeSymbol(symbol: string): string {
  return String(symbol || '').trim().toUpperCase().replace(/\.(SH|SZ|BJ|SS)$/i, '')
}

export function isEquitySymbol(symbol: string): boolean {
  return /^\d{6}$/.test(normalizeSymbol(symbol))
}

/**
 * Every account and basket the user actually has, with the instruments inside each.
 * Accounts are read from position markers first and from confirmed captures second, so
 * the list reflects real data rather than a constant.
 */
export async function listAccountsAndBaskets(userId: string): Promise<{
  accounts: AccountBasketOption[]
  baskets: Array<{ accountKey: string; basketId: string; symbolCount: number }>
  unresolved: string[]
}> {
  const [positions, captures] = await Promise.all([
    prisma.position.findMany({
      where: { userId, status: 'open' },
      include: { asset: true },
      orderBy: { updatedAt: 'desc' },
    }),
    prisma.screenshotCapture.findMany({
      where: { userId, accountSource: { not: null } },
      select: { accountSource: true },
      orderBy: { confirmedAt: 'desc' },
    }),
  ])

  const accounts = new Map<string, AccountBasketOption>()
  const baskets = new Map<string, { accountKey: string; basketId: string; symbols: Set<string> }>()
  const unresolved = new Set<string>()

  for (const position of positions) {
    const markers = [...parseMarkers(position.tags), ...parseMarkers(position.labels)]
    const account = accountSourceFromMarkers(markers)
    const basketId = basketFromMarkers(markers)
    const symbol = normalizeSymbol(position.asset.symbol)
    if (!account) {
      unresolved.add(symbol)
      continue
    }
    const entry = accounts.get(account.accountKey) ?? {
      accountKey: account.accountKey,
      accountSource: account.source,
      symbolCount: 0,
      baskets: [],
      source: 'position_markers' as const,
    }
    entry.symbolCount += 1
    if (basketId && !entry.baskets.includes(basketId)) entry.baskets.push(basketId)
    accounts.set(account.accountKey, entry)

    if (basketId) {
      const key = `${account.accountKey}|${basketId}`
      const basket = baskets.get(key) ?? { accountKey: account.accountKey, basketId, symbols: new Set<string>() }
      basket.symbols.add(symbol)
      baskets.set(key, basket)
    }
  }

  // An account confirmed by a capture but with no open position still exists.
  for (const capture of captures) {
    const source = capture.accountSource as AccountSource | null
    if (!source) continue
    const accountKey = source === 'alipay' ? '支付宝' : '同花顺'
    if (accounts.has(accountKey)) continue
    accounts.set(accountKey, {
      accountKey,
      accountSource: source,
      symbolCount: 0,
      baskets: [],
      source: 'screenshot_capture',
    })
  }

  return {
    accounts: [...accounts.values()].sort((left, right) => left.accountKey.localeCompare(right.accountKey)),
    baskets: [...baskets.values()]
      .map((basket) => ({ accountKey: basket.accountKey, basketId: basket.basketId, symbolCount: basket.symbols.size }))
      .sort((left, right) => `${left.accountKey}|${left.basketId}`.localeCompare(`${right.accountKey}|${right.basketId}`)),
    unresolved: [...unresolved].sort(),
  }
}

/**
 * The instruments of one account, optionally narrowed to one basket.
 * Instruments whose account cannot be determined are returned separately so the caller can
 * block them instead of guessing.
 */
export async function resolveAccountScope(
  userId: string,
  accountKey: string,
  basketId?: string,
): Promise<{ instruments: ScopedInstrument[]; blocked: ScopedInstrument[]; accountKey: string; basketId: string | null }> {
  const positions = await prisma.position.findMany({
    where: { userId, status: 'open' },
    include: { asset: true },
    orderBy: { updatedAt: 'desc' },
  })

  const instruments: ScopedInstrument[] = []
  const blocked: ScopedInstrument[] = []

  for (const position of positions) {
    const markers = [...parseMarkers(position.tags), ...parseMarkers(position.labels)]
    const symbol = normalizeSymbol(position.asset.symbol)
    const account = accountSourceFromMarkers(markers)
    const positionBasket = basketFromMarkers(markers)

    if (!account) {
      blocked.push({
        symbol,
        positionId: position.id,
        quantity: position.quantity,
        marketValue: position.marketValue,
        accountSource: null,
        basketId: positionBasket,
        markers,
        blockedReason: 'blocked_unknown_account_membership',
      })
      continue
    }
    if (account.accountKey !== accountKey) continue
    if (basketId && positionBasket !== basketId) continue
    if (!isEquitySymbol(symbol)) continue
    instruments.push({
      symbol,
      positionId: position.id,
      quantity: position.quantity,
      marketValue: position.marketValue,
      accountSource: account.source,
      basketId: positionBasket,
      markers,
      blockedReason: null,
    })
  }

  const deduped = new Map<string, ScopedInstrument>()
  for (const instrument of instruments) if (!deduped.has(instrument.symbol)) deduped.set(instrument.symbol, instrument)

  return {
    instruments: [...deduped.values()].sort((left, right) => left.symbol.localeCompare(right.symbol)),
    blocked,
    accountKey,
    basketId: basketId ?? null,
  }
}
