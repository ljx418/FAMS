/**
 * FSI-5A: formal-provider preflight.
 *
 * It answers "could FSI-2 obtain a usable formal tradeability fact for this session?" using
 * the SAME closed provider set and the SAME predicate the virtual engine already uses
 * (`FORMAL_TRADEABILITY_PROVIDERS` / `isFormalTradeabilityFact`). This module defines no
 * second notion of "formal".
 *
 * Two properties matter more than the feature itself:
 *
 *   - with no credential the preflight issues ZERO network requests. It reports
 *     `external_credentials_missing` and stops. There is no exploratory probe and no
 *     heuristic fallback.
 *   - no credential material is ever returned, logged or persisted. Only PRESENCE is
 *     reported, never the value, not even a length.
 */
import { prisma } from '../../db/prisma.js'
import { securityStatusService } from './securityStatusService.js'
import { FORMAL_TRADEABILITY_PROVIDERS, isFormalTradeabilityFact } from '../investment-workflow/forwardShadowVirtualEngine.js'

/** The three evidence categories a usable FSI-2 fact requires. Never fewer. */
export const REQUIRED_EVIDENCE_CATEGORIES = ['listing', 'suspend', 'limit'] as const
export type EvidenceCategory = (typeof REQUIRED_EVIDENCE_CATEGORIES)[number]

export interface FormalProviderPreflight {
  schemaVersion: 'fams.c4-formal-provider-preflight.v1'
  tradeDate: string
  credentialPresent: boolean
  /** The ONLY credential state ever surfaced. The token itself never appears anywhere. */
  credentialStatus: 'available' | 'external_credentials_missing'
  /** This module NEVER contacts a provider. The number is always 0 by construction. */
  networkRequestsIssued: 0
  closedProviderSet: string[]
  configuredProviders: Array<{ provider: string; configured: boolean; reason: string | null }>
  requiredEvidenceCategories: Array<{ category: EvidenceCategory; present: boolean; provider: string | null; symbolCount: number }>
  /** Facts already stored in the database can satisfy FSI-2 today. */
  storedEvidenceUsable: boolean
  /** The system is CONFIGURED to obtain new formal facts. Never implies a request was made. */
  refreshCapable: boolean
  usableForFsi2: boolean
  symbolsWithCompleteEvidence: number
  symbolsMissingEvidence: number
  missingEvidenceExamples: Array<{ symbol: string; missingCategories: string[] }>
  /** Why the STORED facts cannot be used for FSI-2 right now. */
  storedEvidenceBlockingReasons: string[]
  /** Why new facts cannot be obtained right now. */
  refreshBlockingReasons: string[]
  blockingReasons: string[]
  coverage: { expected: number; rowsPresent: number; formallyValid: number; completeSymbols: number }
  observed: {
    latestTradeabilityDate: string | null
    formallyValidByProvider: Record<string, number>
    invalidReasons: Record<string, number>
  }
  permissionState: { createsOrder: false; createsTrade: false; tradeWorkflowCalled: false }
}

/** A finite, strictly positive price. */
const isPositive = (value: unknown): boolean =>
  typeof value === 'number' && Number.isFinite(value) && value > 0

/** The evidence categories a stored row actually carries. */
function evidenceCategoriesOf(row: { sourceRefsJson: string | null }): Set<string> {
  const found = new Set<string>()
  try {
    const refs = JSON.parse(row.sourceRefsJson || '[]') as Array<Record<string, unknown>>
    for (const ref of refs) {
      const status = ref.categoryStatus as Record<string, boolean> | undefined
      for (const category of REQUIRED_EVIDENCE_CATEGORIES) {
        if (status?.[category] === true) found.add(category)
        else if (String(ref.category ?? '') === category) found.add(category)
      }
    }
  } catch {
    // Unparsable evidence carries no category.
  }
  return found
}

/**
 * How usable a stored row is: a row whose core facts hold outranks a row that only carries
 * more categories, and among equals the row with more categories wins.
 */
function rowScore(row: { provider: string | null; validationStatus: string | null; limitUp: number | null; limitDown: number | null; sourceRefsJson: string | null }): number {
  const core = (row.provider && FORMAL_TRADEABILITY_PROVIDERS.has(row.provider) ? 1 : 0)
    + (row.validationStatus === 'valid' ? 1 : 0)
    + (isPositive(row.limitUp) && isPositive(row.limitDown) ? 1 : 0)
  return core * 10 + evidenceCategoriesOf(row).size
}

/** Reads credential PRESENCE through the existing service; never exposes the value. */
function credentialPresence(): boolean {
  const getter = (securityStatusService as unknown as { getTushareToken?: () => string | null }).getTushareToken
  if (typeof getter !== 'function') return false
  try {
    const token = getter.call(securityStatusService)
    return typeof token === 'string' && token.trim().length > 0
  } catch {
    return false
  }
}

export class FormalProviderPreflightService {
  /**
   * This preflight is a READ-ONLY inspection: it never performs a provider request, with or
   * without a `fetch` flag. Obtaining fresh formal facts is the daily cycle's job, and it
   * happens only after this inspection reports that a credential exists.
   */
  async preflight(input: { tradeDate: string; symbols?: string[]; fetch?: boolean }): Promise<FormalProviderPreflight> {
    const tradeDate = input.tradeDate
    const hasCredential = credentialPresence()
    const closedProviderSet = [...FORMAL_TRADEABILITY_PROVIDERS].sort()
    const cutoff = new Date(`${tradeDate}T00:00:00Z`)

    const universe = (await import('../investment-workflow/arc1MarketSnapshot.js')).loadFrozenUniverse
    // The scope is de-duplicated and stably sorted, so the same set always produces the same
    // report and a duplicate input can never inflate a count.
    const symbols = [...new Set((input.symbols ?? (await universe()).universe.symbols)
      .map((symbol) => String(symbol).trim().toUpperCase())
      .filter(Boolean))].sort()

    // The query is scoped by market, date and version, and only the fields the judgement
    // needs are read.
    const rows = await prisma.marketTradeabilityDaily.findMany({
      where: { symbol: { in: symbols }, market: 'CN', dataVersion: 'tradeability.v1', tradeDate: cutoff },
      select: { symbol: true, provider: true, validationStatus: true, limitUp: true, limitDown: true, sourceRefsJson: true },
    })
    // Coverage is counted per DISTINCT symbol: two rows for one symbol are still one symbol.
    const distinctSymbols = new Set(rows.map((row) => row.symbol))
    const latest = await prisma.marketTradeabilityDaily.findMany({
      where: { symbol: { in: symbols }, market: 'CN', dataVersion: 'tradeability.v1' },
      distinct: ['symbol'], orderBy: { tradeDate: 'desc' }, take: symbols.length,
      select: { tradeDate: true },
    })

    const formallyValid = rows.filter((row) => isFormalTradeabilityFact(row as never))
    const formallyValidSymbols = new Set(formallyValid.map((row) => row.symbol))
    const byProvider: Record<string, number> = {}
    for (const row of formallyValid) byProvider[row.provider!] = (byProvider[row.provider!] ?? 0) + 1
    const invalidReasons: Record<string, number> = {}
    for (const row of rows.filter((entry) => !isFormalTradeabilityFact(entry as never))) {
      const reason = !row.provider || !FORMAL_TRADEABILITY_PROVIDERS.has(row.provider)
        ? 'provider_outside_closed_set'
        : row.validationStatus !== 'valid' ? 'validation_status_not_valid'
          : !(Number(row.limitUp) > 0) || !(Number(row.limitDown) > 0) ? 'limit_prices_not_positive_finite'
            : 'evidence_categories_incomplete'
      invalidReasons[reason] = (invalidReasons[reason] ?? 0) + 1
    }

    const blockingReasons: string[] = []
    // A missing credential blocks REFRESH only. Stored facts that are already complete keep
    // FSI-2 usable.

    // Per-symbol completeness: the provider, the validation status, positive limits and
    // ALL THREE evidence categories must hold for THAT symbol. A symbol with no row, or with
    // an invalid row, or with only some categories, is missing.
    const completeSymbols = new Set<string>()
    const missingBySymbol = new Map<string, string[]>()
    const bestRowBySymbol = new Map<string, (typeof rows)[number]>()
    for (const row of rows) {
      const existing = bestRowBySymbol.get(row.symbol)
      if (!existing) { bestRowBySymbol.set(row.symbol, row); continue }
      // Keep the most complete row for the symbol: a row whose core facts hold beats a row
      // that merely carries more categories, and among equals the fuller one wins.
      if (rowScore(row) > rowScore(existing)) bestRowBySymbol.set(row.symbol, row)
    }
    for (const symbol of symbols) {
      const row = bestRowBySymbol.get(symbol)
      const missing: string[] = []
      if (!row) {
        missing.push('no_tradeability_row')
      } else {
        if (!row.provider || !FORMAL_TRADEABILITY_PROVIDERS.has(row.provider)) missing.push('provider_outside_closed_set')
        if (row.validationStatus !== 'valid') missing.push('validation_status_not_valid')
        if (!isPositive(row.limitUp) || !isPositive(row.limitDown)) missing.push('limit_prices_not_positive_finite')
        const categories = evidenceCategoriesOf(row)
        for (const category of REQUIRED_EVIDENCE_CATEGORIES) {
          if (!categories.has(category)) missing.push(`evidence_${category}_missing`)
        }
      }
      if (missing.length === 0) completeSymbols.add(symbol)
      else missingBySymbol.set(symbol, missing)
    }
    // The category view is computed over EVERY complete symbol, never sampled from one row.
    const evidenceCategories = REQUIRED_EVIDENCE_CATEGORIES.map((category) => {
      let present = false
      let provider: string | null = null
      let symbolCount = 0
      for (const symbol of completeSymbols) {
        const row = bestRowBySymbol.get(symbol)
        if (!row) continue
        if (!evidenceCategoriesOf(row).has(category)) continue
        symbolCount += 1
        if (!present) { present = true; provider = row.provider }
      }
      return { category, present, provider, symbolCount }
    })
    // The blockers are computed per distinct symbol, never per row.
    if (completeSymbols.size < symbols.length) {
      blockingReasons.push(`stored_evidence_incomplete:${completeSymbols.size}_of_${symbols.length}`)
    }
    if (!hasCredential) blockingReasons.push('external_credentials_missing')

    const storedEvidenceUsable = completeSymbols.size >= symbols.length
    const missingExamples = [...missingBySymbol.entries()]
      .slice(0, 10)
      .map(([symbol, missing]) => ({ symbol, missingCategories: missing }))
    // A Tushare credential configures the tushare provider ONLY. It never claims that the
    // exchange_public provider is configured, and it never turns a heuristic row into one.
    const refreshCapable = hasCredential && closedProviderSet.includes('tushare')

    return {
      schemaVersion: 'fams.c4-formal-provider-preflight.v1',
      tradeDate,
      credentialPresent: hasCredential,
      credentialStatus: hasCredential ? 'available' : 'external_credentials_missing',
      networkRequestsIssued: 0,
      closedProviderSet,
      configuredProviders: closedProviderSet.map((provider) => ({
        provider,
        configured: provider === 'tushare' ? hasCredential : false,
        reason: provider === 'tushare'
          ? (hasCredential ? null : 'external_credentials_missing')
          : 'no_credential_configures_this_provider',
      })),
      requiredEvidenceCategories: evidenceCategories,
      storedEvidenceUsable,
      refreshCapable,
      symbolsWithCompleteEvidence: completeSymbols.size,
      symbolsMissingEvidence: symbols.length - completeSymbols.size,
      missingEvidenceExamples: missingExamples,
      storedEvidenceBlockingReasons: storedEvidenceUsable
        ? []
        : [`stored_evidence_incomplete:${completeSymbols.size}_of_${symbols.length}`],
      refreshBlockingReasons: hasCredential
        ? []
        : ['external_credentials_missing'],
      // Usable means: the stored facts are complete. A missing credential does not make
      // complete stored facts unusable.
      usableForFsi2: storedEvidenceUsable,
      blockingReasons,
      coverage: {
        expected: symbols.length,
        rowsPresent: distinctSymbols.size,
        formallyValid: formallyValidSymbols.size,
        completeSymbols: completeSymbols.size,
      },
      observed: {
        latestTradeabilityDate: latest.map((row) => row.tradeDate.toISOString().slice(0, 10)).sort().at(-1) ?? null,
        formallyValidByProvider: byProvider,
        invalidReasons,
      },
      permissionState: { createsOrder: false, createsTrade: false, tradeWorkflowCalled: false },
    }
  }
}

export const formalProviderPreflightService = new FormalProviderPreflightService()
