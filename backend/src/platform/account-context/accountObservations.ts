import { z } from 'zod'
import { parseControlJson, timestamp } from '../strategy-release/validate.js'
import { decimal, executionBoundary, fail, idSchema, units } from './contracts.js'
import type { FilePin, LoadedSources } from './normalSources.js'
import type { PlatformPrincipal } from '../../services/investment-workflow/twoStrategyApplicationService.js'

export function authorizePlatformAccount(principal: PlatformPrincipal, accountId: string, write = false) {
  idSchema.parse(principal.principalId)
  idSchema.parse(accountId)
  if (!principal.accountIds.has(accountId)) fail('ACCOUNT_MISMATCH')
  if (!principal.scopes.has(write ? 'platform:write' : 'platform:read')) fail('MCP_SCOPE_REQUIRED')
}

export type Basis = {
  ref: string; sourceSha256: string
  sourceKind: 'account_capture' | 'historical_execution' | 'policy_record' | 'user_statement'
  factAt: string | null; recordedAt: string | null; extractedAt: string | null
}
type UnknownReason = 'NOT_RECORDED' | 'AMOUNT_BASIS_ONLY' | 'FACT_TIME_MISSING' |
  'CURRENT_TERMS_UNPROVEN' | 'NO_COMMON_CUTOFF' | 'OWNER_HANDOFF_REQUIRED'
export type Fact = { value: string | null; reason: UnknownReason | null; basis: Basis }
type Holding = {
  holdingId: string; assetId: string; symbol: string | null; market: string | null
  marketValue: Fact; costAmount: Fact; unitCost: Fact; total: Fact; sellable: Fact; frozen: Fact; lastPrice: Fact
}
export type AttachmentObservation = {
  schemaVersion: 'fams.sb-account-attachment.v1'
  factAtBasis: Basis
  rows: (Omit<Holding, 'holdingId' | 'assetId' | 'market'> & {
    sourceRowRef: string; displayName: string; marketLabel: string | null
    priceSemantics: 'display_price_only' | null; displayFacts: Record<string, Fact>
  })[]
  summary: Record<string, Fact>
  userDeclaredFee: {
    rate: Fact; rateUnit: 'fraction_of_amount'; chargeBasis: 'one_way' | null
    minimumFee: null; taxesAndOtherFeesIncluded: null; executionQualified: false; sourceLimits: string[]
  }
  userAvailability: { noFrozenHoldings: boolean; allHoldingsAvailable: boolean; basis: Basis } | null
  pnlConflict: { code: 'aggregate_vs_rows_pnl_conflict'; headerPnl: Fact; rowsPnlTotal: string; difference: string } | null
}
export type AccountObservation = {
  principalId: string; accountId: string; accountGroup: 'alipay' | 'tonghuashun'; currency: 'CNY'
  sourceSetSha256: string; basis: Basis; holdings: Holding[]; attachment?: AttachmentObservation
  cash: { available: Fact; balance: Fact; withdrawable: Fact; frozen: Fact }
  obligations: {
    userStatement: { noInTransit: boolean; noOrders: boolean; basis: Basis } | null
    historicalOrders: { observed: number; unresolved: number; basis: Basis } | null
    reconciliation: 'unverified' | 'needs_reconciliation'
  }
  policies: { policyId: string; appliesTo: 'principal' | 'account'; version: number; hash: string; storedState: string; basis: Basis }[]
  historicalFeeCoverage: { rows: number; nonzeroRows: number; basis: Basis } | null
  currentFee: Fact; blockers: string[]
}
export type TimedObservation = { value: AccountObservation; validUntil: number }

const accountGroups = ['alipay', 'tonghuashun'] as const
const sourceFields = {
  quantity: 'quantity', sellableQuantity: 'availableQuantity', frozenQuantity: 'frozenQuantity',
  marketValue: 'marketValue', averageCost: 'avgCost', price: 'currentPrice', symbol: 'symbol',
} as const
const sourceValue = z.union([z.string(), z.number().finite(), z.null()])
const sourceField = z.object({ value: sourceValue, sourceColumn: z.string(), sourceRowId: idSchema }).strict()
const mappedHolding = z.object({
  rowId: idSchema, observedAsOf: z.string().nullable(), recordedAt: z.string().nullable(), assetId: idSchema,
  sourceSnapshotIds: z.array(idSchema).min(1), sourcePositionIds: z.array(idSchema).min(1),
  fields: z.object({
    quantity: sourceField, sellableQuantity: sourceField, frozenQuantity: sourceField, marketValue: sourceField,
    averageCost: sourceField, price: sourceField, symbol: sourceField, costAmount: sourceField.optional(),
  }).strict(),
}).strict()
// Reference sections are recognized for compatibility and never projected.
const ignored = z.unknown().optional()
const mappedAccount = z.object({ fieldMappedHoldingsFromBaseSnapshot: z.array(mappedHolding), strictSnapshotIssued: z.literal(false),
  confirmedHistoricalAccountSummaryRows: ignored, accountKeyBoundLedgerRows: ignored, seriesCoverage: ignored }).strict()
const holdingValues = z.object({
  accountId: idSchema, symbol: z.string().nullable().optional(),
  marketValue: sourceValue.optional(), quantity: sourceValue.optional(), availableQuantity: sourceValue.optional(),
  frozenQuantity: sourceValue.optional(), avgCost: sourceValue.optional(), currentPrice: sourceValue.optional(),
  costAmount: sourceValue.optional(), costAmountBasis: z.literal('total_cost_cny').optional(),
  asOfDate: ignored, cumulativePnl: ignored, dayPnl: ignored, holdingPnl: ignored, holdingPnlPct: ignored,
  name: ignored, valueBasis: ignored, weightPct: ignored,
}).strict()
const summaryValues = z.object({
  accountId: idSchema, availableCash: sourceValue.optional(), cashBalance: sourceValue.optional(), withdrawableCash: sourceValue.optional(),
  asOfDate: ignored, dayPnl: ignored, investmentMarketValue: ignored, monthChange: ignored, totalAssets: ignored,
  dayPnlPct: ignored, holdingPnl: ignored, stockMarketValue: ignored,
}).strict()

const captureRow = z.object({
  rowId: idSchema, assetId: idSchema.nullable(), rowType: z.enum(['account_summary', 'holding']), observedAsOf: z.string().nullable(),
  recordedAt: z.string().nullable(), fieldSource: ignored, values: z.record(z.unknown()),
}).strict()
const positions = z.object({ id: idSchema, userId: idSchema, assetId: idSchema })
const packetSchema = z.object({
  current: z.object({
    accountGroup: z.enum(accountGroups), principalId: idSchema, sourceAccountId: idSchema,
    latestConfirmedCapture: z.object({ id: idSchema, userId: idSchema, createdAt: z.number().int(), status: z.literal('confirmed'),
      documentType: ignored, sha256: ignored, capturedAt: ignored, confirmedAt: ignored, accountSource: ignored }).strict(),
    captureFieldRows: z.array(captureRow), currentFeeRate: z.null(), unknownPolicy: ignored,
    userCurrentConfirmation: z.object({
      authority: z.literal('user_conversation_instruction'), reference: z.string().min(1), confirmedLocalDate: z.literal('2026-11-27'),
      inTransitObservation: z.literal('none'), pendingOrdersObservation: z.literal('none'), brokerVerified: z.literal(false),
    }).strict(),
  }).strict(),
  linkedPositionRows: z.array(positions),
  linkedPositionSnapshots: z.array(positions.extend({ positionId: idSchema, sourceCaptureId: idSchema.nullable() })),
  linkedAssets: z.array(z.object({ id: idSchema, exchange: z.string().nullable(), symbol: z.string(), currency: z.string() })),
  captureLinkedOrderObservations: z.array(z.object({ id: idSchema, userId: idSchema, status: z.string(), observedAt: z.number().int(),
    createdAt: z.number().int() })),
  captureLinkedTransactions: z.array(z.object({ id: idSchema, userId: idSchema, fee: z.number().finite().nullable(),
    executedAt: z.number().int(), createdAt: z.number().int() })),
  holdingCaptures: ignored, historyCaptureDescriptors: ignored, confirmedHistoricalCaptureRows: ignored,
  positionLinkedTransactionsWithoutCapture: ignored, captureLinkedFundLedger: ignored,
}).strict()
const policyCommon = z.object({
  id: idSchema, userId: idSchema, version: z.number().int().positive(), status: idSchema,
  createdAt: z.union([z.number().int(), z.string()]),
})
const sha = z.string().regex(/^[a-f0-9]{64}$/)
const policyRecords = z.object({
  investmentPolicyVersions: z.array(policyCommon.extend({ contractHash: sha, contractJson: z.string(),
    activatedAt: ignored, supersededAt: ignored, name: ignored, schemaVersion: ignored, updatedAt: ignored }).strict()),
  managedStrategyVersions: z.array(policyCommon.extend({ strategyKey: idSchema, configHash: sha, configJson: z.string(),
    activatedAt: ignored, schemaVersion: ignored, updatedAt: ignored }).strict()),
  relatedFacts: ignored, crossGroupLinkedPositionIds: ignored,
}).strict()

function archiveTime(value: string | null): string | null {
  if (value === null) return null
  timestamp(value.replace(/(\.\d{3})\d+(?=Z|[+-]\d{2}:\d{2}$)/, '$1'))
  return value
}

function archiveWindow(window: [string, string]) {
  const [from, until] = window.map(value => archiveTime(value)!)
  if (Date.parse(from) >= Date.parse(until)) fail('SOURCE_MANIFEST_WINDOW_INVALID')
  return { from, until }
}

const baseMembers = ['alipay.json', 'canonical-bars.json', 'policies-and-assignments.json',
  'strategy-state-selected.json', 'tonghuashun.json', 'volatility-execution.json']
const policyScope = z.object({ accountId: idSchema.optional(), accountScope: idSchema.optional() })

function byId<T extends { id: string }>(rows: readonly T[]) {
  const map = new Map(rows.map(row => [row.id, row]))
  if (map.size !== rows.length) fail('SOURCE_ID_DUPLICATE')
  return map
}

function fact(raw: unknown, basis: Basis, reason: UnknownReason = 'NOT_RECORDED'): Fact {
  if (raw === null || raw === undefined) return { value: null, reason, basis }
  if (typeof raw !== 'number' && typeof raw !== 'string') fail('SOURCE_DECIMAL_INVALID')
  return { value: decimal(units(String(raw))), reason: null, basis }
}

export function projectObservations(files: ReadonlyMap<string, { pin: FilePin; bytes: Buffer }>,
  declaration: { consumerPrincipal: string; allowedAccountIds: string[]; userEvidenceRef: string }, validUntil: number, now: Date) {
  const read = (name: string) => parseControlJson(files.get(name)!.bytes)
  const digest = (name: string) => files.get(name)!.pin.sha256
  const sourceSetSha256 = digest('manifest.json')
  const manifest = z.object({
    schema: z.literal('fams.sb.current-source-return.v1'), readOnly: z.literal(true),
    db: z.object({ queryOnly: z.literal(true), consistentTransaction: z.literal(true),
      path: ignored, metadata: ignored, liveFd: ignored, journal: ignored, busyTimeoutMs: ignored, mainPathMetadataStable: ignored }).strict(),
    readWindowUtc: z.tuple([z.string(), z.string()]),
    scope: z.object({ principalId: idSchema, accountGroups: z.array(z.enum(accountGroups)),
      selection: ignored, rawTables: ignored, consumption: ignored }).strict(),
    files: z.record(z.object({ sha256: sha, bytes: z.number().int().positive() }).strict()),
    contract: ignored, sqliteVersion: ignored, strategyState: ignored, summary: ignored,
  }).strict().parse(read('manifest.json'))
  const partial = z.object({
    schema: z.literal('fams.sb.current-source-partial-mapping.v1'), baseManifestSha256: sha,
    transactionsAreSeparate: z.literal(true), supplementalReadWindowUtc: z.tuple([z.string(), z.string()]),
    dbMetadata: ignored, summary: ignored, accounts: z.object({ alipay: mappedAccount, tonghuashun: mappedAccount }).strict(),
  }).strict().parse(read('partial-mapping.json'))
  if (JSON.stringify(Object.keys(manifest.files).sort()) !== JSON.stringify(baseMembers)
    || JSON.stringify([...manifest.scope.accountGroups].sort()) !== JSON.stringify(accountGroups)) fail('SOURCE_MANIFEST_MISMATCH')
  const baseWindow = archiveWindow(manifest.readWindowUtc)
  const supplementWindow = archiveWindow(partial.supplementalReadWindowUtc)
  if (Date.parse(supplementWindow.from) < Date.parse(baseWindow.until) || Date.parse(supplementWindow.until) > now.getTime()) fail('SOURCE_MANIFEST_WINDOW_INVALID')
  for (const [name, pin] of Object.entries(manifest.files)) {
    if (files.get(name)?.pin.sha256 !== pin.sha256 || files.get(name)?.pin.bytes !== pin.bytes) fail('SOURCE_MANIFEST_MISMATCH')
  }
  const principalId = declaration.consumerPrincipal
  if (manifest.scope.principalId !== principalId || partial.baseManifestSha256 !== sourceSetSha256) fail('SOURCE_SUBJECT_MISMATCH')
  const extractedAt = baseWindow.until
  const policies = policyRecords.parse(read('policies-and-assignments.json'))
  byId([...policies.investmentPolicyVersions, ...policies.managedStrategyVersions])
  const output = new Map<string, TimedObservation>()
  const seenAccounts = new Set<string>(), seenPositions = new Set<string>()
  for (const accountGroup of accountGroups) {
    const packetName = accountGroup + '.json'
    const packet = packetSchema.parse(read(packetName))
    const current = packet.current, accountId = current.sourceAccountId
    if (current.accountGroup !== accountGroup || current.principalId !== principalId
      || current.latestConfirmedCapture.userId !== principalId || seenAccounts.has(accountId)) fail('SOURCE_SUBJECT_MISMATCH')
    seenAccounts.add(accountId)
    if (!declaration.allowedAccountIds.includes(accountId)) continue
    const rows = current.captureFieldRows, summaryRows = rows.filter(row => row.rowType === 'account_summary')
    for (const row of rows) {
      const values = row.rowType === 'holding' ? holdingValues.parse(row.values) : summaryValues.parse(row.values)
      if (values.accountId !== accountId) fail('SOURCE_ACCOUNT_KEY_REQUIRED')
    }
    const summary = summaryRows[0]
    if (summaryRows.length !== 1 || summary.values.accountId !== accountId || new Set(rows.map(row => row.rowId)).size !== rows.length)
      fail('SOURCE_ACCOUNT_KEY_REQUIRED')
    const basis: Basis = {
      ref: current.latestConfirmedCapture.id, sourceSha256: digest(packetName), sourceKind: 'account_capture',
      factAt: archiveTime(summary.observedAsOf), recordedAt: new Date(current.latestConfirmedCapture.createdAt).toISOString(), extractedAt,
    }
    const positionById = byId(packet.linkedPositionRows), snapshotById = byId(packet.linkedPositionSnapshots)
    const assetById = byId(packet.linkedAssets), captureById = new Map(rows.map(row => [row.rowId, row]))
    const mapped = partial.accounts[accountGroup].fieldMappedHoldingsFromBaseSnapshot
    if (new Set(mapped.map(row => row.rowId)).size !== mapped.length || mapped.length !== rows.length - 1)
      fail('SOURCE_HOLDING_SET_INVALID')
    const amountOnly = accountGroup === 'alipay'
    const holdings = mapped.map((row): Holding => {
      const capture = captureById.get(row.rowId), asset = assetById.get(row.assetId)
      if (capture?.rowType !== 'holding' || capture.assetId !== row.assetId || asset?.currency !== 'CNY'
        || row.observedAsOf !== capture.observedAsOf || row.recordedAt !== capture.recordedAt) fail('SOURCE_HOLDING_LINK_REQUIRED')
      for (const id of row.sourcePositionIds) {
        const position = positionById.get(id)
        if (seenPositions.has(id) || position?.assetId !== row.assetId || position.userId !== principalId) fail('SOURCE_HOLDING_LINK_REQUIRED')
        seenPositions.add(id)
      }
      const linked = new Set<string>()
      for (const id of row.sourceSnapshotIds) {
        const snapshot = snapshotById.get(id)
        if (snapshot?.sourceCaptureId !== current.latestConfirmedCapture.id || snapshot.assetId !== row.assetId
          || snapshot.userId !== principalId || !row.sourcePositionIds.includes(snapshot.positionId) || linked.has(snapshot.positionId))
          fail('SOURCE_HOLDING_LINK_REQUIRED')
        linked.add(snapshot.positionId)
      }
      if (linked.size !== row.sourcePositionIds.length) fail('SOURCE_HOLDING_LINK_REQUIRED')
      for (const key of Object.keys(sourceFields) as (keyof typeof sourceFields)[]) {
        const field = row.fields[key], column = sourceFields[key]
        if (field.sourceRowId !== row.rowId || field.sourceColumn !== 'ScreenshotCaptureRow.fieldsJson.' + column
          || field.value !== (capture.values[column] ?? null)) fail('SOURCE_FIELD_MISMATCH')
      }
      const rowBasis = { ...basis, ref: row.rowId, sourceSha256: digest('partial-mapping.json'),
        factAt: archiveTime(row.observedAsOf), recordedAt: archiveTime(row.recordedAt) }
      const total = fact(row.fields.quantity.value, rowBasis, amountOnly ? 'AMOUNT_BASIS_ONLY' : 'NOT_RECORDED')
      const sellable = fact(row.fields.sellableQuantity.value, rowBasis, amountOnly ? 'AMOUNT_BASIS_ONLY' : 'NOT_RECORDED')
      const frozen = fact(row.fields.frozenQuantity.value, rowBasis, amountOnly ? 'AMOUNT_BASIS_ONLY' : 'NOT_RECORDED')
      const unitCost = fact(row.fields.averageCost.value, rowBasis, amountOnly ? 'AMOUNT_BASIS_ONLY' : 'NOT_RECORDED')
      if (amountOnly ? [total, sellable, frozen, unitCost].some(value => value.value !== null)
        : [total, sellable, frozen].some(value => value.value === null)
          || units(sellable.value!) + units(frozen.value!) > units(total.value!)) fail('SOURCE_QUANTITY_INCONSISTENT')
      const cost = row.fields.costAmount
      if (cost && (cost.sourceRowId !== row.rowId || cost.sourceColumn !== 'ScreenshotCaptureRow.fieldsJson.costAmount'
        || cost.value !== capture.values.costAmount || capture.values.costAmountBasis !== 'total_cost_cny'))
        fail('SOURCE_FIELD_MISMATCH')
      const code = row.fields.symbol.value
      const symbol = typeof code === 'string' && /^[A-Z0-9][A-Z0-9.:-]{0,31}$/.test(code) ? code : null
      return { holdingId: row.sourcePositionIds[0], assetId: row.assetId, symbol,
        market: symbol && asset.symbol === symbol ? asset.exchange : null, total, sellable, frozen, unitCost,
        costAmount: fact(cost?.value, rowBasis), marketValue: fact(row.fields.marketValue.value, rowBasis),
        lastPrice: fact(row.fields.price.value, rowBasis) }
    })
    const cashBasis = { ...basis, ref: summary.rowId, recordedAt: archiveTime(summary.recordedAt) }
    const orders = packet.captureLinkedOrderObservations, transactions = packet.captureLinkedTransactions
    byId(orders); byId(transactions)
    if (orders.some(row => row.userId !== principalId) || transactions.some(row => row.userId !== principalId)) fail('SOURCE_SUBJECT_MISMATCH')
    const historicalBasis: Basis = { ...basis, ref: accountGroup + '-historical-orders', sourceKind: 'historical_execution',
      factAt: orders.length ? new Date(Math.max(...orders.map(order => order.observedAt))).toISOString() : null,
      recordedAt: orders.length ? new Date(Math.max(...orders.map(order => order.createdAt))).toISOString() : null }
    const unresolved = orders.filter(row => ['open', 'running', 'active', 'submitted', 'partial'].includes(row.status)).length
    const blockers = ['CURRENT_TERMS_UNPROVEN', 'NO_COMMON_CUTOFF', amountOnly ? 'AMOUNT_BASIS_ONLY' : 'FACT_TIME_MISSING']
    if (!amountOnly) blockers.push('OWNER_HANDOFF_REQUIRED')
    const storedPolicies = [
      ...policies.investmentPolicyVersions.map(row => ({ ...row, hash: row.contractHash, family: 'investment_policy',
        scope: policyScope.parse(parseControlJson(Buffer.from(row.contractJson))) })),
      ...policies.managedStrategyVersions.filter(row => row.strategyKey === (amountOnly ? 'defensive_permanent_portfolio' : 'industry_etf_rotation'))
        .map(row => ({ ...row, hash: row.configHash, family: 'managed_config',
          scope: policyScope.parse(parseControlJson(Buffer.from(row.configJson))) })),
    ].filter(row => row.userId === principalId && (!row.scope.accountId || row.scope.accountId === accountId)
      && (!row.scope.accountScope || row.scope.accountScope === accountId
        || (row.scope.accountScope === 'alipay_investment_account' && amountOnly))).map(row => ({
      policyId: row.id, version: row.version, hash: row.hash, storedState: row.status,
      appliesTo: row.family === 'investment_policy' && !row.scope.accountId && !row.scope.accountScope
        ? 'principal' as const : 'account' as const,
      basis: { ref: row.family, sourceSha256: digest('policies-and-assignments.json'), sourceKind: 'policy_record' as const,
        factAt: null, recordedAt: typeof row.createdAt === 'string' ? archiveTime(row.createdAt) : new Date(row.createdAt).toISOString(), extractedAt },
    }))
    output.set(JSON.stringify([principalId, accountId]), { validUntil, value: {
      principalId, accountId, accountGroup, currency: 'CNY', sourceSetSha256, basis, holdings, blockers, policies: storedPolicies,
      cash: { available: fact(summary.values.availableCash, cashBasis), balance: fact(summary.values.cashBalance, cashBasis),
        withdrawable: fact(summary.values.withdrawableCash, cashBasis), frozen: fact(null, cashBasis) },
      obligations: {
        userStatement: { noInTransit: true, noOrders: true, basis: { ...basis, ref: declaration.userEvidenceRef,
          sourceKind: 'user_statement', factAt: null, recordedAt: null } },
        historicalOrders: orders.length ? { observed: orders.length, unresolved, basis: historicalBasis } : null,
        reconciliation: unresolved ? 'needs_reconciliation' : 'unverified',
      },
      historicalFeeCoverage: transactions.length ? { rows: transactions.filter(row => row.fee !== null).length,
        nonzeroRows: transactions.filter(row => row.fee !== null && row.fee !== 0).length, basis: {
          ...historicalBasis, ref: accountGroup + '-historical-fees',
          factAt: new Date(Math.max(...transactions.map(row => row.executedAt))).toISOString(),
          recordedAt: new Date(Math.max(...transactions.map(row => row.createdAt))).toISOString(),
        } } : null,
      currentFee: fact(null, basis, 'CURRENT_TERMS_UNPROVEN'),
    } })
  }
  if (output.size !== declaration.allowedAccountIds.length) fail('SOURCE_ACCOUNT_KEY_REQUIRED')
  return output
}

export function getObservations(sources: LoadedSources, clock: () => Date, principal: PlatformPrincipal, accountId: string) {
  authorizePlatformAccount(principal, accountId)
  const key = JSON.stringify([principal.principalId, accountId])
  const entry = sources.observations.get(key)
  const observation = entry && clock().getTime() < entry.validUntil ? entry.value : null
  return {
    schemaVersion: 'fams.sb-account-observation.v1' as const, principalId: principal.principalId, accountId,
    status: observation ? 'succeeded' as const : 'insufficient' as const, readOnly: true as const, observation, executionBoundary,
    evaluatedAt:clock().toISOString(),validUntil:observation&&entry?new Date(entry.validUntil).toISOString():null,
    blockers: observation?.blockers ?? sources.blocked.get(key) ?? [entry ? 'SOURCE_USE_EXPIRED' : 'OBSERVATION_SOURCE_UNAVAILABLE'],
  }
}
