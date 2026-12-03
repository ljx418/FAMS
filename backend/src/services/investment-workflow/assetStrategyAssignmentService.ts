/**
 * Account / basket / instrument strategy assignment.
 *
 * Three layers, one precedence rule:
 *
 *     instrument > basket > account
 *
 * Resolving an effective strategy never mutates anything and never guesses: when no
 * layer is configured it says so explicitly and returns no effective strategy rather
 * than falling back to a default that was never chosen by anyone.
 *
 * Duplicate exposure is REPORTED, never acted on. A symbol configured in several
 * accounts, baskets or instruments produces a warning that lists where it appears. The
 * service does not delete, migrate, merge or refuse to save.
 *
 * This service writes configuration only. It never creates an order, a trade, or touches
 * a real position.
 */
import { z } from 'zod'
import { prisma } from '../../db/prisma.js'
import { assertSchemaReady } from './migrationReadiness.js'
import { resolveAccountScope } from './accountScopeResolver.js'
import { findDuplicateExposure, resolveEffectiveStrategy, type EffectiveStrategyResolution } from './strategyAssignmentResolver.js'

export const assignmentScopeSchema = z.enum(['account', 'basket', 'instrument'])
export type AssignmentScope = z.infer<typeof assignmentScopeSchema>

export const assignmentKeySchema = z.object({
  userId: z.string().min(1),
  scope: assignmentScopeSchema,
  accountKey: z.string().default(''),
  basketId: z.string().default(''),
  symbol: z.string().default(''),
})
export type AssignmentKey = z.infer<typeof assignmentKeySchema>

export const upsertAssignmentSchema = assignmentKeySchema.extend({
  strategyId: z.string().min(1),
  note: z.string().optional(),
}).superRefine((value, ctx) => {
  // Each layer requires exactly the identity that layer is defined by: an account layer
  // names an account, a basket layer names a basket, an instrument layer names a symbol.
  if (value.scope === 'account' && !value.accountKey) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['accountKey'], message: 'account scope requires accountKey' })
  }
  if (value.scope === 'basket' && (!value.basketId || !value.accountKey)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['basketId'], message: 'basket scope requires accountKey and basketId' })
  }
  if (value.scope === 'instrument' && (!value.symbol || !value.accountKey)) {
    ctx.addIssue({ code: z.ZodIssueCode.custom, path: ['symbol'], message: 'instrument scope requires accountKey and symbol' })
  }
})
export type UpsertAssignmentInput = z.infer<typeof upsertAssignmentSchema>

export function normalizeSymbol(symbol: string) {
  return String(symbol || '').trim().toUpperCase().replace(/\.(SH|SZ|BJ|SS)$/, '')
}

type AssignmentRow = {
  id: string
  userId: string
  scope: string
  accountKey: string
  basketId: string
  symbol: string
  strategyId: string
  source: string
  note: string | null
  createdAt: Date
  updatedAt: Date
}

export class AssetStrategyAssignmentService {
  async list(userId: string, scope?: AssignmentScope) {
    await assertSchemaReady()
    const rows = await prisma.assetStrategyAssignment.findMany({
      where: { userId, ...(scope ? { scope } : {}) },
      orderBy: [{ scope: 'asc' }, { accountKey: 'asc' }, { basketId: 'asc' }, { symbol: 'asc' }],
    })
    return { assignments: rows.map(serializeAssignment) }
  }

  async upsert(input: UpsertAssignmentInput) {
    await assertSchemaReady()
    const parsed = upsertAssignmentSchema.parse(input)
    const scope = parsed.scope
    const accountKey = scope === 'account' ? parsed.accountKey : (parsed.accountKey || '')
    const basketId = scope === 'basket' ? parsed.basketId : (parsed.basketId || '')
    const symbol = scope === 'instrument' ? normalizeSymbol(parsed.symbol) : ''
    if (scope === 'basket' && !basketId) throw new Error('basket scope requires basketId')
    if (scope === 'instrument' && !symbol) throw new Error('instrument scope requires a symbol')

    const row = await prisma.assetStrategyAssignment.upsert({
      where: { userId_scope_accountKey_basketId_symbol: { userId: parsed.userId, scope, accountKey, basketId, symbol } },
      create: { userId: parsed.userId, scope, accountKey, basketId, symbol, strategyId: parsed.strategyId, source: 'user_configured', note: parsed.note ?? null },
      update: { strategyId: parsed.strategyId, source: 'user_configured', note: parsed.note ?? null },
    })
    return serializeAssignment(row)
  }

  async remove(key: AssignmentKey) {
    await assertSchemaReady()
    const parsed = assignmentKeySchema.parse(key)
    await prisma.assetStrategyAssignment.deleteMany({
      where: {
        userId: parsed.userId,
        scope: parsed.scope,
        accountKey: parsed.accountKey || '',
        basketId: parsed.basketId || '',
        symbol: parsed.scope === 'instrument' ? normalizeSymbol(parsed.symbol) : '',
      },
    })
    return { removed: true, scope: parsed.scope }
  }

  /**
   * Resolve the effective strategy for one instrument.
   *
   * This delegates to the single business resolver. The precedence rule and the data
   * sources live there and only there; this method exists so existing callers keep working.
   */
  async resolve(query: { userId: string; accountKey?: string; basketId?: string; symbol: string; positionId?: string }): Promise<EffectiveStrategyResolution> {
    return resolveEffectiveStrategy({
      userId: query.userId,
      accountKey: query.accountKey || '',
      basketId: query.basketId || '',
      symbol: query.symbol,
      positionId: query.positionId,
    })
  }

  /**
   * Preview resolves every open instrument of an account without writing anything.
   *
   * The scope comes from the real position markers and every instrument goes through the
   * one resolver, with its holding id, so a preview can never disagree with the C4 runner.
   */
  async preview(userId: string, accountKey = '', basketId = '') {
    await assertSchemaReady()
    const scope = await resolveAccountScope(userId, accountKey, basketId || undefined)
    const resolved = await Promise.all(scope.instruments.map((instrument) => this.resolve({
      userId, accountKey, basketId, symbol: instrument.symbol, positionId: instrument.positionId,
    })))
    const duplicates = await findDuplicateExposure(userId)
    return {
      userId,
      accountKey,
      basketId,
      instruments: resolved,
      blockedInstruments: scope.blocked.map((instrument) => ({ symbol: instrument.symbol, reason: instrument.blockedReason })),
      duplicateExposureWarning: duplicates,
      autoResolutionApplied: false,
      note: '重复暴露与冲突只做提示：不删除、不迁移、不合并仓位，也不覆盖已确认的旧分配。',
    }
  }

  /** Duplicate exposure, computed by the same implementation the runner and REST use. */
  async duplicateWarnings(userId: string) {
    await assertSchemaReady()
    return { duplicateExposureWarning: await findDuplicateExposure(userId), autoResolutionApplied: false }
  }
}



function serializeAssignment(row: AssignmentRow) {
  return {
    id: row.id,
    userId: row.userId,
    scope: row.scope,
    accountKey: row.accountKey,
    basketId: row.basketId || null,
    symbol: row.symbol || null,
    strategyId: row.strategyId,
    source: row.source,
    note: row.note,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    createsOrder: false,
    permissionState: {
      formalTradingUnlocked: false,
      autoTradeUnlocked: false,
      canCreateOrder: false,
      orderCreateAllowed: false,
    },
  }
}

export const assetStrategyAssignmentService = new AssetStrategyAssignmentService()
