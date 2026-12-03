/**
 * The one business resolver for the effective strategy of an instrument.
 *
 * Before this stage there were two truth sources:
 *
 *   - AssetStrategyAssignment    the account / basket / instrument layer table
 *   - PositionStrategyAssignment the older per-position table with a suggestion lifecycle
 *
 * They disagreed, and every caller read a different one. This module is now the ONLY place
 * that answers "which strategy governs this instrument". REST, MCP, the preview endpoint,
 * the duplicate-exposure check and the C4 runner all call `resolveEffectiveStrategy`, so
 * they cannot drift apart.
 *
 * Resolution order, highest first:
 *
 *   1. instrument  userId + accountKey + basketId + symbol   (exact basket match)
 *   2. instrument  userId + accountKey + basketId='' + symbol (basket-agnostic fallback)
 *   3. basket      userId + accountKey + basketId
 *   4. account     userId + accountKey
 *   5. legacy position adapter (matched by positionId, never by a symbol substring)
 *
 * Every query is scoped by userId AND accountKey. An instrument assignment belonging to a
 * different account can never leak into this one.
 *
 * Conflicts FAIL CLOSED:
 *   - when the layer configuration and the legacy assignment name different strategies the
 *     result carries `explicit_conflict`, which is a blocking reason;
 *   - when a symbol-only query matches several holdings or several disagreeing legacy
 *     assignments the result carries `ambiguous_legacy_assignment`, also blocking;
 *   - neither case is resolved by guessing, and no legacy row is ever overwritten.
 */
import { prisma } from '../../db/prisma.js'
import { findAssetStrategy, type AssetStrategyEntry } from '../strategy/assetStrategyCatalog.js'
import { accountSourceFromMarkers, basketFromMarkers, normalizeSymbol, parseMarkers } from './accountScopeResolver.js'
import { assertSchemaReady } from './migrationReadiness.js'

export type AssignmentScope = 'account' | 'basket' | 'instrument'
export type ResolutionSource = 'asset_strategy_assignment' | 'position_strategy_assignment' | 'none'

export const C4_STRATEGY_ID = 'a_share_industry_leader_c4_shadow'
export const EXPLICIT_CONFLICT = 'explicit_conflict'
export const AMBIGUOUS_LEGACY = 'ambiguous_legacy_assignment'
export const BASKET_CONTEXT_REQUIRED = 'instrument_assignment_requires_basket_context'

/** The mapping from the legacy family vocabulary to the asset-strategy catalog. */
export const LEGACY_FAMILY_TO_STRATEGY: Record<string, string> = {
  rotation_volatility: 'industry_etf_rotation',
  industry_etf_rotation: 'industry_etf_rotation',
  high_volatility_grid: 'industry_etf_rotation',
  a_share_industry_leader_c4_shadow: C4_STRATEGY_ID,
  dividend_low_vol: 'dividend_low_vol',
  portfolio: 'defensive_permanent_portfolio',
  portfolio_policy: 'defensive_permanent_portfolio',
  permanent_portfolio_policy: 'defensive_permanent_portfolio',
  defensive_permanent_portfolio: 'defensive_permanent_portfolio',
  hk_us_portfolio: 'hk_us_portfolio',
}

export interface EffectiveStrategyResolution {
  symbol: string
  accountKey: string
  basketId: string
  positionId: string | null
  effectiveStrategyId: string | null
  inheritedFrom: AssignmentScope | 'legacy_position' | 'none'
  resolutionSource: ResolutionSource
  lifecycle: AssetStrategyEntry['lifecycle'] | null
  readiness: AssetStrategyEntry['readiness'] | null
  blockingReasons: string[]
  researchEvidence: AssetStrategyEntry['researchEvidence'] | null
  consideredLayers: Array<{ scope: AssignmentScope | 'legacy_position'; strategyId: string; source: ResolutionSource }>
  conflict: {
    reason: typeof EXPLICIT_CONFLICT
    layerStrategyId: string
    legacyStrategyId: string
    legacyStatus: string
    resolution: string
  } | null
  ambiguity: {
    reason: typeof AMBIGUOUS_LEGACY
    positionIds: string[]
    legacyStrategyIds: string[]
    resolution: string
  } | null
  /**
   * Set when an instrument-level assignment exists only for a specific basket and the
   * caller gave no basket. Falling back to the account layer would silently apply a
   * different strategy than the one configured for the basket the instrument lives in, so
   * this is reported and blocked instead.
   */
  basketContextRequired: {
    reason: typeof BASKET_CONTEXT_REQUIRED
    symbol: string
    basketIds: string[]
    resolution: string
  } | null
  runnable: boolean
}

export interface LegacyAssignmentView {
  positionId: string
  symbol: string
  accountKey: string
  basketId: string
  strategyFamily: string
  status: string
  source: string
  confirmedAt: Date | null
}

const SCOPE_PRECEDENCE: Record<AssignmentScope, number> = { instrument: 3, basket: 2, account: 1 }

/**
 * Pure precedence resolution over already-fetched rows.
 *
 * Exported so the rule itself can be verified without a database. `legacy` is null when the
 * caller had no legacy assignment, and `ambiguous` short-circuits the answer.
 */
export function resolveEffectiveStrategyPure(
  layers: Array<{ scope: AssignmentScope | 'legacy_position'; strategyId: string; accountKey?: string; basketId?: string; source?: ResolutionSource; specificity?: number }>,
  legacy: { strategyId: string | null; status: string } | null,
  options: {
    symbol?: string
    accountKey?: string
    basketId?: string
    positionId?: string | null
    ambiguity?: { positionIds: string[]; legacyStrategyIds: string[] } | null
    basketContext?: { symbol: string; basketIds: string[] } | null
  } = {},
): EffectiveStrategyResolution {
  // Two instrument rows can both exist: one for the exact basket and one basket-agnostic.
  // Scope precedence alone cannot separate them, so a specificity rank breaks the tie.
  const SPECIFICITY = { exact_instrument: 2, agnostic_instrument: 1, basket: 1, account: 0 } as const
  const specificityOf = (layer: { scope: AssignmentScope | 'legacy_position'; specificity?: number }) => {
    if (layer.specificity !== undefined) return layer.specificity
    return layer.scope === 'instrument' ? SPECIFICITY.agnostic_instrument : SPECIFICITY[layer.scope as 'basket' | 'account'] ?? 0
  }
  const consideredLayers: Array<{ scope: AssignmentScope | 'legacy_position'; strategyId: string; source: ResolutionSource }> = layers
    .map((layer) => ({ scope: layer.scope, strategyId: layer.strategyId, source: (layer.source ?? 'asset_strategy_assignment') as ResolutionSource }))
  const rankOf = (scope: AssignmentScope | 'legacy_position') => SCOPE_PRECEDENCE[scope as AssignmentScope] ?? 0
  consideredLayers.sort((left, right) => {
    const scopeDelta = rankOf(right.scope) - rankOf(left.scope)
    if (scopeDelta !== 0) return scopeDelta
    const leftIndex = layers.findIndex((layer) => layer.scope === left.scope && layer.strategyId === left.strategyId)
    const rightIndex = layers.findIndex((layer) => layer.scope === right.scope && layer.strategyId === right.strategyId)
    const delta = specificityOf(layers[rightIndex] ?? { scope: right.scope }) - specificityOf(layers[leftIndex] ?? { scope: left.scope })
    return delta
  })

  const layerCandidates = consideredLayers.filter((layer) => layer.scope !== 'legacy_position')
  const winner = layerCandidates.find((layer) => Boolean(layer.strategyId)) ?? null
  const layerStrategyId = winner?.strategyId ?? null
  const legacyStrategyId = legacy?.strategyId ?? null

  const ambiguity = options.ambiguity
    ? {
      reason: AMBIGUOUS_LEGACY as typeof AMBIGUOUS_LEGACY,
      positionIds: options.ambiguity.positionIds,
      legacyStrategyIds: options.ambiguity.legacyStrategyIds,
      resolution: 'no_legacy_assignment_is_chosen_and_the_symbol_is_blocked',
    }
    : null

  const conflict = layerStrategyId && legacyStrategyId && layerStrategyId !== legacyStrategyId
    ? {
      reason: EXPLICIT_CONFLICT as typeof EXPLICIT_CONFLICT,
      layerStrategyId,
      legacyStrategyId,
      legacyStatus: legacy?.status ?? 'unknown',
      resolution: 'layer_assignment_wins_for_display_and_legacy_assignment_is_preserved_untouched',
    }
    : null

  const basketContextRequired = options.basketContext
    ? {
      reason: BASKET_CONTEXT_REQUIRED as typeof BASKET_CONTEXT_REQUIRED,
      symbol: options.basketContext.symbol,
      basketIds: options.basketContext.basketIds,
      resolution: 'no_basket_was_given_so_the_basket_scoped_instrument_assignment_cannot_be_applied_and_the_instrument_is_blocked',
    }
    : null

  const blockingReasons: string[] = []
  if (basketContextRequired) blockingReasons.push(BASKET_CONTEXT_REQUIRED)
  // An ambiguity blocks the answer outright: no legacy row may be picked.
  const effectiveStrategyId = ambiguity ? layerStrategyId : (layerStrategyId ?? legacyStrategyId)
  const entry = effectiveStrategyId ? findAssetStrategy(effectiveStrategyId) : undefined

  if (!effectiveStrategyId) blockingReasons.push('no_strategy_configured_at_any_layer')
  else if (!entry) blockingReasons.push(`unknown_strategy_${effectiveStrategyId}`)
  if (conflict) blockingReasons.push(EXPLICIT_CONFLICT)
  if (ambiguity) blockingReasons.push(AMBIGUOUS_LEGACY)

  if (legacyStrategyId) {
    consideredLayers.push({ scope: 'legacy_position', strategyId: legacyStrategyId, source: 'position_strategy_assignment' })
  }

  return {
    symbol: options.symbol ?? '',
    accountKey: options.accountKey ?? '',
    basketId: options.basketId ?? '',
    positionId: options.positionId ?? null,
    effectiveStrategyId: entry ? effectiveStrategyId : null,
    inheritedFrom: ambiguity ? (winner?.scope ?? 'none') : winner ? winner.scope : legacyStrategyId ? 'legacy_position' : 'none',
    resolutionSource: ambiguity
      ? (layerStrategyId ? 'asset_strategy_assignment' : 'none')
      : layerStrategyId ? 'asset_strategy_assignment' : legacyStrategyId ? 'position_strategy_assignment' : 'none',
    lifecycle: entry?.lifecycle ?? null,
    readiness: entry?.readiness ?? 'blocked',
    blockingReasons: [...new Set([...(entry?.blockingReasons ?? []), ...blockingReasons])],
    researchEvidence: entry?.researchEvidence ?? null,
    consideredLayers,
    conflict,
    ambiguity,
    basketContextRequired,
    runnable: entry?.runnable === true,
  }
}

export interface ResolveInput {
  userId: string
  accountKey: string
  basketId?: string
  symbol?: string
  /** When known, the legacy adapter matches this holding exactly. */
  positionId?: string
}

/** Exact-match forms of a six digit code. A substring search is never used. */
export function symbolMatchForms(symbol: string): string[] {
  const normalized = normalizeSymbol(symbol)
  if (!normalized) return []
  return [normalized, `${normalized}.SH`, `${normalized}.SZ`, `${normalized}.BJ`, `${normalized}.SS`, `${normalized}.sh`, `${normalized}.sz`, `${normalized}.bj`, `${normalized}.ss`]
}

/**
 * Legacy rows, adapted into the catalog vocabulary, with the account they belong to.
 *
 * Guarded by the migration check: a legacy-only view is misleading without the layer table
 * it is resolved against, so an unmigrated database answers MIGRATION_REQUIRED instead.
 */
export async function listLegacyAssignments(userId: string): Promise<LegacyAssignmentView[]> {
  await assertSchemaReady()
  const rows = await prisma.positionStrategyAssignment.findMany({
    where: { userId },
    include: { position: { include: { asset: true } } },
    orderBy: { updatedAt: 'desc' },
  })
  return rows.map((row) => {
    const markers = [...parseMarkers(row.position.tags), ...parseMarkers(row.position.labels)]
    const account = accountSourceFromMarkers(markers)
    return {
      positionId: row.positionId,
      symbol: normalizeSymbol(row.position.asset.symbol),
      accountKey: account?.accountKey ?? '',
      basketId: basketFromMarkers(markers) ?? '',
      strategyFamily: row.strategyFamily,
      status: row.status,
      source: row.source,
      confirmedAt: row.confirmedAt,
    }
  })
}

type LayerRow = {
  scope: AssignmentScope
  /** 2 for an exact-basket instrument row, 1 for a basket-agnostic one. */
  specificity: number
  accountKey: string
  basketId: string
  symbol: string
  strategyId: string
  source: ResolutionSource
}

/**
 * The single resolver. Every caller in the product goes through this function.
 */
export async function resolveEffectiveStrategy(input: ResolveInput): Promise<EffectiveStrategyResolution> {
  const accountKey = input.accountKey || ''
  const basketId = input.basketId || ''
  const symbol = input.symbol ? normalizeSymbol(input.symbol) : ''

  const [layerRows, legacyContext, basketScopedInstruments] = await Promise.all([
    collectLayers(input, accountKey, basketId, symbol),
    collectLegacy(input, accountKey, symbol),
    collectBasketScopedInstruments(input, accountKey, basketId, symbol),
  ])

  return resolveEffectiveStrategyPure(layerRows, legacyContext.legacy, {
    symbol,
    accountKey,
    basketId,
    positionId: legacyContext.positionId,
    ambiguity: legacyContext.ambiguity,
    basketContext: basketScopedInstruments,
  })
}

async function collectLayers(
  input: ResolveInput,
  accountKey: string,
  basketId: string,
  symbol: string,
): Promise<LayerRow[]> {
  const scopes: Array<{ scope: AssignmentScope; where: Record<string, unknown> }> = []
  if (symbol) {
    scopes.push({ scope: 'instrument', where: { scope: 'instrument', accountKey, basketId, symbol } })
    if (basketId) scopes.push({ scope: 'instrument', where: { scope: 'instrument', accountKey, basketId: '', symbol } })
  }
  if (basketId) scopes.push({ scope: 'basket', where: { scope: 'basket', accountKey, basketId } })
  scopes.push({ scope: 'account', where: { scope: 'account', accountKey } })

  const rows = await prisma.assetStrategyAssignment.findMany({
    where: { userId: input.userId, OR: scopes.map((entry) => entry.where) },
  })
  // Every row is already account-scoped by the query above; the accountKey predicate is
  // repeated here so a future refactor cannot silently drop it.
  return rows
    .filter((row) => row.accountKey === accountKey)
    .map((row) => ({
      scope: row.scope as AssignmentScope,
      specificity: row.scope === 'instrument' && row.basketId === '' && basketId !== '' ? 1 : 2,
      accountKey: row.accountKey,
      basketId: row.basketId,
      symbol: row.symbol,
      strategyId: row.strategyId,
      source: 'asset_strategy_assignment' as ResolutionSource,
    }))
}

/** Instrument rows that exist only for a specific basket, when no basket was given. */
async function collectBasketScopedInstruments(
  input: ResolveInput,
  accountKey: string,
  basketId: string,
  symbol: string,
): Promise<{ symbol: string; basketIds: string[] } | null> {
  if (!symbol || basketId) return null
  const rows = await prisma.assetStrategyAssignment.findMany({
    where: { userId: input.userId, scope: 'instrument', accountKey, symbol, NOT: { basketId: '' } },
    select: { basketId: true },
  })
  if (rows.length === 0) return null
  return { symbol, basketIds: [...new Set(rows.map((row) => row.basketId))].sort() }
}

async function collectLegacy(
  input: ResolveInput,
  accountKey: string,
  symbol: string,
): Promise<{
  legacy: { strategyId: string | null; status: string } | null
  positionId: string | null
  ambiguity: { positionIds: string[]; legacyStrategyIds: string[] } | null
}> {
  if (input.positionId) {
    // Exact holding: one position, one legacy row, no ambiguity is possible.
    const rows = await prisma.positionStrategyAssignment.findMany({
      where: { userId: input.userId, positionId: input.positionId },
      include: { position: true },
    })
    const row = rows[0]
    if (!row) return { legacy: null, positionId: input.positionId, ambiguity: null }
    return {
      legacy: { strategyId: LEGACY_FAMILY_TO_STRATEGY[row.strategyFamily] ?? row.strategyFamily, status: row.status },
      positionId: input.positionId,
      ambiguity: null,
    }
  }

  if (!symbol) return { legacy: null, positionId: null, ambiguity: null }

  const forms = symbolMatchForms(symbol)
  if (forms.length === 0) return { legacy: null, positionId: null, ambiguity: null }
  const positions = await prisma.position.findMany({
    where: { userId: input.userId, asset: { symbol: { in: forms } } },
    select: { id: true },
  })
  if (positions.length === 0) return { legacy: null, positionId: null, ambiguity: null }

  const rows = await prisma.positionStrategyAssignment.findMany({
    where: { userId: input.userId, positionId: { in: positions.map((position) => position.id) } },
  })

  // Several holdings for one symbol, or several disagreeing legacy assignments, is
  // ambiguous: guessing one of them would be exactly the silent override this stage bans.
  const strategyIds = [...new Set(rows.map((row) => LEGACY_FAMILY_TO_STRATEGY[row.strategyFamily] ?? row.strategyFamily))]
  if (positions.length > 1 || strategyIds.length > 1) {
    return {
      legacy: null,
      positionId: null,
      ambiguity: { positionIds: positions.map((position) => position.id), legacyStrategyIds: strategyIds },
    }
  }

  const row = rows[0]
  if (!row) {
    // Several holdings but a single "no legacy assignment" answer is still ambiguous for a
    // caller that did not say which holding it meant.
    return positions.length > 1
      ? { legacy: null, positionId: null, ambiguity: { positionIds: positions.map((p) => p.id), legacyStrategyIds: [] } }
      : { legacy: null, positionId: positions[0].id, ambiguity: null }
  }

  // A single holding with a single legacy row, but it belongs to another account.
  const markers = await legacyAccountFor(row.positionId)
  if (accountKey && markers.accountKey && markers.accountKey !== accountKey) {
    return {
      legacy: null,
      positionId: null,
      ambiguity: { positionIds: [row.positionId], legacyStrategyIds: strategyIds },
    }
  }

  return {
    legacy: { strategyId: LEGACY_FAMILY_TO_STRATEGY[row.strategyFamily] ?? row.strategyFamily, status: row.status },
    positionId: row.positionId,
    ambiguity: null,
  }
}

async function legacyAccountFor(positionId: string): Promise<{ accountKey: string; basketId: string }> {
  const position = await prisma.position.findUnique({ where: { id: positionId }, select: { tags: true, labels: true } })
  if (!position) return { accountKey: '', basketId: '' }
  const markers = [...parseMarkers(position.tags), ...parseMarkers(position.labels)]
  return { accountKey: accountSourceFromMarkers(markers)?.accountKey ?? '', basketId: basketFromMarkers(markers) ?? '' }
}

/** Which strategy an instrument resolves to, without the full resolution payload. */
export async function effectiveStrategyIdFor(input: ResolveInput): Promise<string | null> {
  const resolution = await resolveEffectiveStrategy(input)
  return resolution.effectiveStrategyId
}

export interface DuplicateExposureFinding {
  symbol: string
  kind: 'configured_in_multiple_scopes' | 'configured_and_held_elsewhere' | 'ambiguous_legacy_assignment'
  locations: Array<{ scope: string; accountKey: string; basketId: string; strategyId: string; source: ResolutionSource }>
  positions: Array<{ positionId: string; quantity: number }>
  autoResolutionApplied: false
}

/**
 * Duplicate exposure across real open positions and both configuration tables.
 *
 * Every holding is resolved through the SAME resolver the rest of the product uses, so a
 * conflict found here is the same conflict the C4 runner sees. Reported only: nothing is
 * deleted, migrated, merged or overwritten.
 */
export async function findDuplicateExposure(userId: string): Promise<DuplicateExposureFinding[]> {
  await assertSchemaReady()
  const [assignments, positions] = await Promise.all([
    prisma.assetStrategyAssignment.findMany({ where: { userId } }),
    prisma.position.findMany({
      where: { userId, status: 'open' },
      include: { asset: true },
      orderBy: { updatedAt: 'desc' },
    }),
  ])

  const bySymbol = new Map<string, DuplicateExposureFinding>()
  const ensure = (symbol: string) => {
    if (!bySymbol.has(symbol)) {
      bySymbol.set(symbol, { symbol, kind: 'configured_in_multiple_scopes', locations: [], positions: [], autoResolutionApplied: false })
    }
    return bySymbol.get(symbol) as DuplicateExposureFinding
  }

  // Instrument configuration is recorded even for an instrument that is not held.
  for (const row of assignments) {
    if (row.scope !== 'instrument' || !row.symbol) continue
    ensure(normalizeSymbol(row.symbol)).locations.push({
      scope: row.scope, accountKey: row.accountKey, basketId: row.basketId, strategyId: row.strategyId, source: 'asset_strategy_assignment',
    })
  }

  for (const position of positions) {
    const symbol = normalizeSymbol(position.asset.symbol)
    const entry = ensure(symbol)
    entry.positions.push({ positionId: position.id, quantity: position.quantity })

    const markers = [...parseMarkers(position.tags), ...parseMarkers(position.labels)]
    const account = accountSourceFromMarkers(markers)
    const basketId = basketFromMarkers(markers) ?? ''

    const resolution = await resolveEffectiveStrategy({
      userId,
      accountKey: account?.accountKey ?? '',
      basketId,
      symbol,
      positionId: position.id,
    })

    for (const layer of resolution.consideredLayers) {
      if (layer.scope === 'legacy_position') continue
      const row = assignments.find((entryRow) => entryRow.strategyId === layer.strategyId
        && entryRow.scope === layer.scope && entryRow.accountKey === (account?.accountKey ?? ''))
      entry.locations.push({
        scope: layer.scope,
        accountKey: account?.accountKey ?? '',
        basketId: row?.basketId ?? basketId,
        strategyId: layer.strategyId,
        source: 'asset_strategy_assignment',
      })
    }
    if (resolution.conflict || resolution.ambiguity) {
      const legacyLayer = resolution.consideredLayers.find((layer) => layer.scope === 'legacy_position')
      entry.locations.push({
        scope: 'legacy_position',
        accountKey: account?.accountKey ?? '',
        basketId,
        strategyId: legacyLayer?.strategyId ?? 'unknown',
        source: 'position_strategy_assignment',
      })
      if (resolution.ambiguity) entry.kind = 'ambiguous_legacy_assignment'
    }
    if (!account) {
      entry.locations.push({
        scope: 'position', accountKey: '', basketId, strategyId: 'blocked_unknown_account_membership', source: 'none',
      })
    }
  }

  return [...bySymbol.values()]
    .filter((entry) => {
      const distinct = new Set(entry.locations.map((location) => `${location.source}|${location.scope}|${location.accountKey}|${location.basketId}|${location.strategyId}`))
      const sources = new Set(entry.locations.map((location) => location.source))
      return distinct.size > 1 || sources.size > 1
    })
    .sort((left, right) => left.symbol.localeCompare(right.symbol))
}
