import { AsyncLocalStorage } from 'node:async_hooks'
import type { Prisma } from '@prisma/client'
import { databaseConfig, prisma } from '../../db/prisma.js'
import { sha256, stableJson } from './tradeLedgerService.js'

type ExecutionSource =
  | { kind: 'transaction'; id: string; assetId: string; side: string; quantity: number; price: number; occurredAt: Date; evidenceRef: string }
  | { kind: 'order_observation'; id: string; assetId: string | null; side: string; quantity: number; price: number | null; occurredAt: Date; evidenceRef: string }

type MatchDecision = 'confirmed' | 'rejected'

const pendingDrafts = ['proposed', 'accepted', 'active', 'submitted', 'partially_filled', 'manual_confirmation_required']
const linkRelations = {
  gridOrderDraft: { include: { gridPlan: true } }, transaction: true, externalOrderObservation: true,
} as const
type Linked = Prisma.PlanExecutionLinkGetPayload<{ include: typeof linkRelations }>

function assertLinkOwner(link: Linked, userId: string) {
  const source = link.transaction ?? link.externalOrderObservation
  if (link.userId !== userId || Boolean(link.transactionId) === Boolean(link.externalOrderObservationId)
    || source?.userId !== userId || (link.gridOrderDraftId && link.gridOrderDraft?.gridPlan.userId !== userId)) {
    throw conflict('Execution link identity mismatch', 'EXECUTION_LINK_IDENTITY_MISMATCH')
  }
}

function parseJson<T>(value: string, fallback: T): T {
  try { return JSON.parse(value) as T } catch { return fallback }
}

function normalizedSide(value: string) {
  return String(value || '').trim().toLowerCase()
}

function priceTolerance(price: number) {
  return price < 2 ? 0.001 : Math.max(0.01, price * 0.002)
}

function conflict(message: string, code: string) {
  const error = new Error(message) as Error & { statusCode?: number; code?: string }
  error.statusCode = 409
  error.code = code
  return error
}

/**
 * Interactive transactions of this service are queued per Prisma client and per SQLite
 * database file, so that the competing entry points of one service writer start their
 * transaction one at a time instead of colliding on the single SQLite write lock.
 *
 * The scope is deliberately narrow:
 *
 *  - SQLite only. Any other datasource keeps the historical behaviour unchanged.
 *  - One queue per Prisma client object, so two clients never wait for each other.
 *  - One chain per resolved database path, so two databases never wait for each other.
 *  - Every interactive transaction of this service takes the queue, not only the ones
 *    a caller happens to know about.
 *  - The queue is taken before the transaction starts and released in `finally`, so a
 *    failed, cancelled or timed-out transaction releases it as well.
 *  - A genuine re-entry on a chain that this call stack still holds is a type conflict:
 *    it fails immediately with an explicit code and never opens a second independent
 *    transaction, which could only time out on the single SQLite write lock.
 *  - The hold marker is invalidated in `finally`, so asynchronous descendants that
 *    inherited the finished context queue normally instead of being treated as re-entrant.
 *  - Nothing is caught, rewritten, delayed or retried: the request validation, the
 *    conflict checks, the same-key original answer and the audit receipts all stay
 *    inside the transaction body, and the queue never widens a timeout.
 *  - The helper is a module function, so no entry point gains a new `this` dependency.
 */
type InteractiveTransactionHold = { active: boolean }
type InteractiveTransactionQueue = {
  chains: Map<string, Promise<void>>
  held: AsyncLocalStorage<ReadonlyMap<string, InteractiveTransactionHold>>
}

const INTERACTIVE_TRANSACTION_QUEUES = Symbol.for('fams.plan-execution.interactive-transaction-queues.v1')

function interactiveTransactionQueue(client: object): InteractiveTransactionQueue {
  const scope = globalThis as unknown as Record<symbol, WeakMap<object, InteractiveTransactionQueue> | undefined>
  const registry = scope[INTERACTIVE_TRANSACTION_QUEUES]
    || (scope[INTERACTIVE_TRANSACTION_QUEUES] = new WeakMap<object, InteractiveTransactionQueue>())
  let queue = registry.get(client)
  if (!queue) {
    queue = { chains: new Map(), held: new AsyncLocalStorage<ReadonlyMap<string, InteractiveTransactionHold>>() }
    registry.set(client, queue)
  }
  return queue
}

async function runInteractiveTransaction<T>(run: () => Promise<T>): Promise<T> {
  if (databaseConfig.kind !== 'sqlite' || !databaseConfig.sqlitePath) return run()
  const queue = interactiveTransactionQueue(prisma)
  const key = databaseConfig.sqlitePath
  const inherited = queue.held.getStore()
  const own = inherited?.get(key)
  // A call stack that still owns this chain must not open a second independent
  // transaction: that could only time out on the single SQLite write lock.
  if (own?.active) {
    throw conflict('Interactive transaction re-entry on the same database chain',
      'PLAN_EXECUTION_INTERACTIVE_TRANSACTION_REENTRANT')
  }
  const previous = queue.chains.get(key) ?? Promise.resolve()
  let release!: () => void
  const gate = new Promise<void>((resolve) => { release = () => resolve() })
  const next = previous.then(() => gate)
  queue.chains.set(key, next)
  await previous
  const hold: InteractiveTransactionHold = { active: true }
  const holds = new Map(inherited ?? [])
  holds.set(key, hold)
  try {
    return await queue.held.run(holds, run)
  } finally {
    hold.active = false
    release()
    if (queue.chains.get(key) === next) queue.chains.delete(key)
  }
}
class PlanExecutionService {
  private async loadSource(userId: string, input: { transactionId?: string; externalOrderObservationId?: string }): Promise<ExecutionSource> {
    if (Boolean(input.transactionId) === Boolean(input.externalOrderObservationId)) {
      throw new Error('Exactly one execution source is required')
    }
    if (input.transactionId) {
      const transaction = await prisma.transaction.findFirst({
        where: { id: input.transactionId, userId, status: 'confirmed', supersededByTransaction: null },
      })
      if (!transaction) throw new Error('Transaction not found')
      if (!['buy', 'sell'].includes(normalizedSide(transaction.type))) throw new Error('Only buy/sell transactions can be linked to a plan')
      return {
        kind: 'transaction',
        id: transaction.id,
        assetId: transaction.assetId,
        side: normalizedSide(transaction.type),
        quantity: Math.abs(transaction.quantity),
        price: transaction.price,
        occurredAt: transaction.executedAt,
        evidenceRef: `transaction:${transaction.id}`,
      }
    }
    const observation = await prisma.externalOrderObservation.findFirst({
      where: { id: input.externalOrderObservationId!, userId },
    })
    if (!observation) throw new Error('External order observation not found')
    return {
      kind: 'order_observation',
      id: observation.id,
      assetId: observation.assetId,
      side: normalizedSide(observation.side),
      quantity: Math.abs(observation.quantity),
      price: observation.limitPrice,
      occurredAt: observation.submittedAt || observation.observedAt,
      evidenceRef: `external_order_observation:${observation.id}`,
    }
  }

  private async candidates(userId: string, source: ExecutionSource) {
    if (!source.assetId) return []
    return prisma.gridOrderDraft.findMany({
      where: {
        side: source.side,
        status: { in: pendingDrafts },
        OR: [{ validUntil: null }, { validUntil: { gte: source.occurredAt } }],
        gridPlan: {
          userId,
          assetId: source.assetId,
          createdAt: { lte: source.occurredAt },
          status: { notIn: ['cancelled', 'expired', 'superseded'] },
        },
      },
      include: { gridPlan: true },
      orderBy: [{ createdAt: 'desc' }, { level: 'asc' }],
    })
  }

  private matchScore(source: ExecutionSource, draft: { price: number; quantity: number }) {
    if (source.price === null) return { method: 'heuristic' as const, confidence: source.quantity === draft.quantity ? 0.72 : 0.55 }
    const priceDelta = Math.abs(source.price - draft.price)
    const exactPrice = priceDelta <= priceTolerance(draft.price)
    const exactQuantity = Math.abs(source.quantity - draft.quantity) < 0.000001
    if (exactPrice && exactQuantity) return { method: 'exact_composite' as const, confidence: 0.98 }
    if (priceDelta / draft.price <= 0.01 && source.quantity <= draft.quantity) return { method: 'heuristic' as const, confidence: 0.75 }
    return null
  }

  private linkKey(source: ExecutionSource, gridOrderDraftId: string | null) {
    return sha256({ sourceKind: source.kind, sourceId: source.id, gridOrderDraftId })
  }

  async suggest(input: {
    userId: string
    transactionId?: string
    externalOrderObservationId?: string
    explicitGridOrderDraftId?: string
  }) {
    const source = await this.loadSource(input.userId, input)
    let candidates = await this.candidates(input.userId, source)
    let explicit = false
    if (input.explicitGridOrderDraftId) {
      const requested = candidates.find(draft => draft.id === input.explicitGridOrderDraftId)
      if (!requested) throw new Error('Explicit grid order draft not found')
      candidates = [requested]
      explicit = true
    }
    const matched = candidates.flatMap((draft) => {
      if (draft.gridPlan.assetId !== source.assetId || normalizedSide(draft.side) !== source.side) return []
      const scored = explicit ? { method: 'explicit_draft_id' as const, confidence: 1 } : this.matchScore(source, draft)
      return scored ? [{ draft, ...scored }] : []
    })
    const rows = matched.length > 0 ? matched : [{ draft: null, method: 'heuristic' as const, confidence: 0 }]
    const links = []
    for (const row of rows) {
      const key = this.linkKey(source, row.draft?.id || null)
      const link = await prisma.planExecutionLink.upsert({
        where: { linkKey: key },
        update: {},
        create: {
          linkKey: key,
          userId: input.userId,
          gridOrderDraftId: row.draft?.id || null,
          transactionId: source.kind === 'transaction' ? source.id : null,
          externalOrderObservationId: source.kind === 'order_observation' ? source.id : null,
          matchStatus: row.draft ? 'suggested' : 'unmatched',
          matchMethod: row.method,
          confidence: row.confidence,
          reason: row.draft
            ? `${row.method} match requires explicit user confirmation`
            : 'No eligible plan draft matched this execution fact',
          evidenceRefsJson: stableJson([source.evidenceRef]),
        },
        include: { gridOrderDraft: { include: { gridPlan: true } }, transaction: true, externalOrderObservation: true },
      })
      assertLinkOwner(link, input.userId)
      links.push(link)
    }
    return { source, links: links.map((link) => this.presentLink(link)) }
  }

  async suggestForIngestionBatch(userId: string, ingestionBatchId: string) {
    const batch = await prisma.tradeIngestionBatch.findFirst({
      where: { id: ingestionBatchId, userId },
      include: { transactions: true, externalOrderObservations: true },
    })
    if (!batch) throw new Error('Trade ingestion batch not found')
    const results = []
    for (const transaction of batch.transactions) {
      if (['buy', 'sell'].includes(normalizedSide(transaction.type))) {
        results.push(await this.suggest({ userId, transactionId: transaction.id }))
      }
    }
    for (const observation of batch.externalOrderObservations) {
      results.push(await this.suggest({ userId, externalOrderObservationId: observation.id }))
    }
    return { ingestionBatchId, results }
  }

  async decide(input: {
    userId: string
    linkId: string
    decision: MatchDecision
    confirmedBy: string
    reason?: string
    idempotencyKey: string
  }) {
    if (input.decision !== 'confirmed' && input.decision !== 'rejected')
      throw conflict('Unknown execution decision', 'INVALID_EXECUTION_DECISION')
    const confirmedBy = input.confirmedBy.trim()
    if (!confirmedBy || !input.idempotencyKey.trim()) throw conflict('Missing confirmation or key', 'INVALID_EXECUTION_DECISION')
    return runInteractiveTransaction(() => prisma.$transaction(async tx => {
      const link = await tx.planExecutionLink.findFirst({
        where: { id: input.linkId, userId: input.userId }, include: linkRelations,
      })
      if (!link) throw conflict('Plan execution link not found', 'EXECUTION_LINK_NOT_FOUND')
      assertLinkOwner(link, input.userId)
      // Rejections have no draft event. Preserve the request digest with the link's evidence.
      const refs = parseJson<unknown>(link.evidenceRefsJson, null)
      if (!Array.isArray(refs)) throw conflict('Invalid execution evidence', 'EXECUTION_EVIDENCE_INVALID')
      const receipt = 'decision:v1:' + sha256({
        userId: input.userId, linkId: link.id, draft: link.gridOrderDraftId, transaction: link.transactionId,
        observation: link.externalOrderObservationId, decision: input.decision, confirmedBy,
        reason: input.reason ?? null, key: input.idempotencyKey,
      })
      if (link.matchStatus === 'confirmed' || link.matchStatus === 'rejected') {
        if (link.matchStatus === input.decision && refs.includes(receipt)) return this.presentLink(link)
        throw conflict('Decision already recorded; read original link', 'EXECUTION_DECISION_CONFLICT')
      }
      if (link.matchStatus !== 'suggested' && !(input.decision === 'rejected' && link.matchStatus === 'unmatched'))
        throw conflict('Execution link is not pending', 'EXECUTION_LINK_NOT_PENDING')
      const decision = {
        where: { id: link.id, userId: input.userId, matchStatus: link.matchStatus },
        data: { matchStatus: input.decision, reason: input.reason || link.reason, confirmedBy,
          confirmedAt: new Date(), evidenceRefsJson: stableJson([...refs, receipt]) },
        include: linkRelations,
      }
      if (input.decision === 'rejected') return this.presentLink(await tx.planExecutionLink.update(decision))
      const draft = link.gridOrderDraft
      if (!draft) throw conflict('Missing draft', 'EXECUTION_DRAFT_REQUIRED')
      const occurredAt = link.transaction?.executedAt ?? link.externalOrderObservation?.submittedAt ?? link.externalOrderObservation!.observedAt
      if (!pendingDrafts.includes(draft.status) || ['cancelled', 'expired', 'superseded'].includes(draft.gridPlan.status)
        || draft.gridPlan.createdAt > occurredAt || (draft.validUntil && draft.validUntil < occurredAt))
        throw conflict('Draft unavailable for this fact', 'DRAFT_NOT_ELIGIBLE')
      if (link.transactionId && !await tx.transaction.findFirst({
        where: { id: link.transactionId, userId: input.userId, status: 'confirmed', supersededByTransaction: null },
        select: { id: true },
      })) throw conflict('Unconfirmed or replaced transaction', 'EXECUTION_SOURCE_INVALID')
      if (await tx.gridOrderDraftEvent.findUnique({
        where: { gridOrderDraftId_idempotencyKey: { gridOrderDraftId: draft.id, idempotencyKey: input.idempotencyKey } },
      })) throw conflict('Draft event key already used', 'DRAFT_EVENT_IDEMPOTENCY_CONFLICT')
      const sourceFilter: Prisma.PlanExecutionLinkWhereInput = link.transactionId
        ? { transactionId: link.transactionId }
        : { externalOrderObservationId: link.externalOrderObservationId }
      const otherConfirmed = await tx.planExecutionLink.findFirst({
        where: { ...sourceFilter, matchStatus: 'confirmed', id: { not: link.id } },
      })
      if (otherConfirmed) throw conflict('This execution fact is already confirmed against another draft', 'EXECUTION_ALREADY_ATTRIBUTED')
      const sourceAssetId = link.transaction?.assetId || link.externalOrderObservation?.assetId
      const sourceSide = normalizedSide(link.transaction?.type || link.externalOrderObservation?.side || '')
      if (sourceAssetId !== draft.gridPlan.assetId || sourceSide !== normalizedSide(draft.side)) {
        throw conflict('Execution asset or side does not match the selected draft', 'EXECUTION_DRAFT_MISMATCH')
      }
      const confirmedTransactionLinks = await tx.planExecutionLink.findMany({
        where: { gridOrderDraftId: draft.id, matchStatus: 'confirmed', transactionId: { not: null }, id: { not: link.id } },
        include: { transaction: true },
      })
      if (confirmedTransactionLinks.some(row => row.userId !== input.userId || row.transaction?.userId !== input.userId))
        throw conflict('Previous fill identity mismatch', 'EXECUTION_LINK_IDENTITY_MISMATCH')
      const existingFilled = confirmedTransactionLinks.reduce((sum, item) => sum + Math.abs(item.transaction?.quantity || 0), 0)
      const addedFilled = Math.abs(link.transaction?.quantity || 0)
      if (existingFilled + addedFilled > draft.quantity + 0.000001) {
        throw conflict('Confirmed transaction quantity would exceed the draft quantity', 'DRAFT_QUANTITY_EXCEEDED')
      }
      const confirmed = await tx.planExecutionLink.update(decision)
      const eventType = link.transactionId
        ? existingFilled + addedFilled >= draft.quantity - 0.000001 ? 'filled' : 'partially_filled'
        : Number(link.externalOrderObservation?.filledQuantity || 0) > 0 ? 'partially_filled' : 'submitted'
      const eventQuantity = link.transaction?.quantity || link.externalOrderObservation?.filledQuantity || link.externalOrderObservation?.quantity || null
      const eventPrice = link.transaction?.price || link.externalOrderObservation?.limitPrice || null
      await tx.gridOrderDraftEvent.create({
        data: {
          gridOrderDraftId: draft.id,
          idempotencyKey: input.idempotencyKey,
          eventType,
          quantity: eventQuantity,
          price: eventPrice,
          sourceType: link.transactionId ? 'transaction' : 'broker_observation',
          sourceRef: link.transactionId ? `transaction:${link.transactionId}` : `external_order_observation:${link.externalOrderObservationId}`,
          evidenceRefsJson: link.evidenceRefsJson,
          metadataJson: stableJson({ planExecutionLinkId: link.id, confirmedBy: input.confirmedBy.trim() }),
          occurredAt,
        },
      })
      const updated = await tx.gridOrderDraft.update({
        where: { id: draft.id, status: draft.status, gridPlan: { userId: input.userId } },
        data: { status: draft.status === 'partially_filled' && eventType === 'submitted' ? draft.status : eventType },
        include: { gridPlan: true },
      })
      return this.presentLink({ ...confirmed, gridOrderDraft: updated })
    }))
  }

  async appendLifecycleEvent(input: {
    userId: string
    gridOrderDraftId: string
    eventType: 'accepted' | 'cancelled' | 'expired'
    confirmedBy: string
    idempotencyKey: string
    reason?: string
    occurredAt?: Date
  }) {
    if (!['accepted', 'cancelled', 'expired'].includes(input.eventType)
      || !input.confirmedBy.trim() || !input.idempotencyKey.trim()
      || (input.occurredAt && !Number.isFinite(input.occurredAt.getTime())))
      throw conflict('Invalid lifecycle request', 'INVALID_DRAFT_EVENT')
    return runInteractiveTransaction(() => prisma.$transaction(async tx => {
      const draft = await tx.gridOrderDraft.findFirst({
        where: { id: input.gridOrderDraftId, gridPlan: { userId: input.userId } },
      })
      if (!draft) throw conflict('Grid order draft not found', 'DRAFT_NOT_FOUND')
      const existing = await tx.gridOrderDraftEvent.findUnique({
        where: { gridOrderDraftId_idempotencyKey: { gridOrderDraftId: draft.id, idempotencyKey: input.idempotencyKey } },
      })
      const expectedMetadata = stableJson({ confirmedBy: input.confirmedBy.trim(), reason: input.reason || null,
        ...(input.occurredAt ? { occurredAt: input.occurredAt.toISOString() } : {}) })
      if (existing) {
        if (existing.sourceType !== 'user' || existing.eventType !== input.eventType || existing.metadataJson !== expectedMetadata)
          throw conflict('The lifecycle event key was already used with different content', 'DRAFT_EVENT_IDEMPOTENCY_CONFLICT')
        return existing
      }
      if (['filled', 'cancelled', 'expired', 'superseded'].includes(draft.status)
        || (input.eventType === 'accepted' && !['proposed', 'active', 'manual_confirmation_required'].includes(draft.status)))
        throw conflict(`Draft status ${draft.status} cannot transition to ${input.eventType}`, 'DRAFT_TERMINAL_STATE')
      const event = await tx.gridOrderDraftEvent.create({
        data: {
          gridOrderDraftId: draft.id,
          idempotencyKey: input.idempotencyKey,
          eventType: input.eventType,
          quantity: draft.quantity,
          price: draft.price,
          sourceType: 'user',
          sourceRef: `user:${input.confirmedBy.trim()}`,
          metadataJson: expectedMetadata,
          occurredAt: input.occurredAt || new Date(),
        },
      })
      await tx.gridOrderDraft.update({
        where: { id: draft.id, status: draft.status, gridPlan: { userId: input.userId } },
        data: { status: input.eventType },
      })
      return event
    }))
  }

  async listLinks(userId: string, options: { status?: string; limit?: number } = {}) {
    const links = await prisma.planExecutionLink.findMany({
      where: { userId, ...(options.status ? { matchStatus: options.status } : {}) },
      include: { gridOrderDraft: { include: { gridPlan: true } }, transaction: true, externalOrderObservation: true },
      orderBy: { createdAt: 'desc' },
      take: Math.min(Math.max(options.limit || 100, 1), 500),
    })
    return links.map((link) => {
      assertLinkOwner(link, userId)
      return this.presentLink(link)
    })
  }

  async getPlanLifecycle(userId: string, gridPlanId: string) {
    const plan = await prisma.gridPlan.findFirst({
      where: { id: gridPlanId, userId },
      include: {
        orders: {
          include: {
            events: { orderBy: { occurredAt: 'asc' } },
            executionLinks: { include: { transaction: true, externalOrderObservation: true }, orderBy: { createdAt: 'asc' } },
          },
          orderBy: [{ side: 'asc' }, { level: 'asc' }],
        },
        investmentStrategyRun: true,
        dailyReviewRun: true,
      },
    })
    if (!plan) throw new Error('Grid plan not found')
    if ((plan.dailyReviewRun && plan.dailyReviewRun.userId !== userId)
      || (plan.investmentStrategyRun && plan.investmentStrategyRun.userId !== userId))
      throw conflict('Plan owner mismatch', 'EXECUTION_LINK_IDENTITY_MISMATCH')
    for (const order of plan.orders) {
      for (const link of order.executionLinks) assertLinkOwner({ ...link, gridOrderDraft: { ...order, gridPlan: plan } }, userId)
    }
    return {
      ...plan,
      constraints: parseJson(plan.constraintsJson, {}),
      changeReasons: parseJson(plan.changeReasonsJson, []),
      evidenceRefs: parseJson(plan.evidenceRefsJson, []),
      orders: plan.orders.map((order) => ({
        ...order,
        triggerCondition: parseJson(order.triggerConditionJson, {}),
        evidenceRefs: parseJson(order.evidenceRefsJson, []),
        events: order.events.map((event) => ({
          ...event,
          evidenceRefs: parseJson(event.evidenceRefsJson, []),
          metadata: parseJson(event.metadataJson, {}),
        })),
        executionLinks: order.executionLinks.map((link) => this.presentLink(link)),
      })),
    }
  }

  presentLink<T extends { evidenceRefsJson: string }>(link: T) {
    return { ...link, evidenceRefs: parseJson(link.evidenceRefsJson, []) }
  }
}

export const planExecutionService = new PlanExecutionService()
