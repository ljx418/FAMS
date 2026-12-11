import { z } from 'zod'
import { exactEqual, parseControlJson, timestamp } from '../strategy-release/validate.js'
import { fail, hashSchema, idSchema } from './contracts.js'
import type { AttachmentObservation, Basis, Fact, TimedObservation } from './accountObservations.js'
import type { FilePin } from './normalSources.js'

const groups = ['alipay', 'tonghuashun'] as const
const groupSchema = z.enum(groups)
const transcript = 'user-submission.json'
const clarification = 'user-clarification-01.json'
const mapping = 'account-observation-mapping.json'
const images = ['alipay-user-screenshot.png', 'tonghuashun-user-screenshot.png'] as const
const factTimePointer = '/effectiveClarifications/bothAccountImages/factAt'
export const attachmentRoles = {
  'manifest.json': 'source_manifest', [transcript]: 'observation', [clarification]: 'observation',
  [mapping]: 'observation', [images[0]]: 'reference_only', [images[1]]: 'reference_only',
} as const
export const attachmentBindingSchema = z.array(z.object({
  accountGroup: groupSchema, principalId: idSchema, accountId: idSchema,
}).strict()).length(2)

const dict = z.record(z.unknown())
const pin = z.object({ bytes: z.number().int().positive(), sha256: hashSchema })
const privatePin = pin.extend({ mode: z.literal('0600') }).strict()
const manifestSchema = z.object({
  schemaVersion: z.literal('fams.sb-user-attachment-mapping-manifest.v1'), stageId: z.literal('S-B'),
  inputFiles: z.object({
    [transcript]: privatePin, [clarification]: privatePin, [images[0]]: privatePin, [images[1]]: privatePin,
  }).strict(),
  files: z.object({ [mapping]: pin.strict() }).strict(),
  scope: z.string(), taskId: z.string(), dispatchId: z.string(), normalizedAt: z.string(),
  originalRoot: z.string(), ratification: z.string(), principalBinding: z.string(), verification: dict,
}).strict()
const lineage = z.object({
  file: z.string(), sha256: hashSchema, pointer: z.string(), kind: z.enum(['account_capture', 'user_statement']),
  image: z.object({ file: z.string(), sha256: hashSchema }).strict().nullable(),
}).strict()
const basisSchema = z.object({
  ref: z.string(), sourceSha256: hashSchema, sourceKind: z.enum(['account_capture', 'user_statement']),
  factAt: z.string().nullable(), recordedAt: z.null(), extractedAt: z.null(),
}).strict()
const evidence = z.object({
  value: z.union([z.string(), z.boolean(), z.array(z.string()), z.null()]),
  reason: z.enum(['NOT_RECORDED', 'AMOUNT_BASIS_ONLY', 'CURRENT_TERMS_UNPROVEN']).nullable(),
  basis: basisSchema, lineage, factAtLineage: lineage.nullable(),
  priceSemantics: z.literal('display_price_only').optional(),
  quoteObservedAt: z.null().optional(), quotePublishedAt: z.null().optional(), quoteSession: z.null().optional(),
}).strict()
const mappedRow = z.object({
  sourceRowRef: idSchema, holdingId: z.null(), assetId: z.null(), symbol: z.string().nullable(), symbolEvidence: evidence,
  market: z.null(), marketLabel: evidence.nullable(), displayName: evidence, fields: dict, displayFacts: dict,
}).strict()
const mappedAccount = z.object({
  accountGroup: groupSchema, principalId: z.null(), accountId: z.null(), identityState: z.literal('unbound_existing_identity'),
  originalInputBinding: z.string(), currency: z.literal('CNY'),
  accountBasis: z.object({
    factAt: z.string(), factAtLineage: lineage, imageFactAt: z.null(), imageClock: z.string().nullable(),
    imageFieldLineage: lineage, recordedAt: z.null(), extractedAt: z.null(),
  }).strict(),
  holdings: z.array(mappedRow), cash: dict, summary: dict, userAvailabilityStatements: dict,
  displayPnlConflict: dict.nullable(), obligations: z.object({
    userStatement: z.null(), historicalOrders: z.null(), reconciliation: z.literal('unverified'),
    priorStatementControlRef: z.string(), priorStatementUse: z.string(),
  }).strict(), policies: z.tuple([]), historicalFeeCoverage: z.null(), currentFee: evidence, userDeclaredFee: dict, blockers: z.array(z.string()),
}).strict()

const amounts = /^-?(?:0|[1-9]\d*)(?:\.\d{1,8})?$/
function displayDecimal(raw: unknown) {
  return z.string().max(32).regex(amounts).parse(raw)
}
function cents(raw: unknown) {
  const value = displayDecimal(raw)
  const [whole, fraction = ''] = value.replace(/^-/, '').split('.')
  if (/[^0]/.test(fraction.slice(2))) fail('ATTACHMENT_FIELD_MISMATCH')
  return (BigInt(whole) * 100n + BigInt(fraction.slice(0, 2).padEnd(2, '0'))) * (value.startsWith('-') ? -1n : 1n)
}
function formatCents(value: bigint) {
  const absolute = value < 0n ? -value : value
  return (value < 0n ? '-' : '') + (absolute / 100n) + '.' + (absolute % 100n).toString().padStart(2, '0')
}
function verify(condition: unknown): asserts condition {
  if (!condition) fail('ATTACHMENT_FIELD_MISMATCH')
}
function originalValue(root: unknown, pointer: string): unknown {
  let selected = root
  for (const key of pointer.slice(1).split('/')) {
    if (!selected || typeof selected !== 'object' || !Object.hasOwn(selected, key)) fail('ATTACHMENT_FIELD_MISMATCH')
    selected = (selected as Record<string, unknown>)[key]
  }
  return selected
}
const accountLabels = {
  alipay: ['screenshotTotal', 'yesterdayChange', 'yesterdayNetInflow', 'yesterdayFinancialReturn'],
  tonghuashun: ['stockMarketValue', 'totalAssets', 'headerHoldingPnl', 'dailyPnl', 'dailyPnlPct'],
} as const
const rowLabels = {
  alipay: ['displayWeightPct', 'yesterdayPnl', 'holdingPnl', 'holdingPnlPct', 'cumulativePnl'],
  tonghuashun: ['displayPnl', 'displayPnlPct', 'dailyPnl', 'boughtToday', 'soldToday'],
} as const

export function projectAttachmentObservations(files: ReadonlyMap<string, { pin: FilePin; bytes: Buffer }>,
  declaration: { consumerPrincipal: string; allowedAccountIds: string[]; allowedActions: string[] },
  bindings: z.infer<typeof attachmentBindingSchema>, validUntil: number, now: Date) {
  const identity = attachmentBindingSchema.parse(bindings)
  const principalId = declaration.consumerPrincipal
  if (!exactEqual(declaration.allowedActions, ['observe_account']) || identity.some(row => row.principalId !== principalId)
    || new Set(identity.map(row => row.accountGroup)).size !== groups.length
    || !exactEqual(identity.map(row => row.accountId).sort(), [...declaration.allowedAccountIds].sort())) fail('SOURCE_USE_REFUSED')

  const read = (name: string) => parseControlJson(files.get(name)!.bytes)
  const digest = (name: string) => files.get(name)!.pin.sha256
  const manifest = manifestSchema.parse(read('manifest.json'))
  for (const [name, { bytes, sha256 }] of Object.entries({ ...manifest.inputFiles, ...manifest.files })) {
    verify(files.get(name)?.pin.bytes === bytes && digest(name) === sha256)
  }
  const original = z.object({
    schemaVersion: z.literal('fams.sb-user-submission.v1'), stageId: z.literal('S-B'),
    principalBinding: z.string(), artifacts: z.array(pin.extend({ image: z.number().int(), file: z.enum(images) }).strict()).length(2),
    alipay: dict, tonghuashun: dict,
  }).parse(read(transcript))
  const clarified = z.object({
    schemaVersion: z.literal('fams.sb-user-clarification.v1'), stageId: z.literal('S-B'),
    originalSubmissionFile: z.literal(transcript), originalSubmissionSha256: hashSchema,
    effectiveClarifications: z.object({
      bothAccountImages: z.object({ factAt: z.string(), marketQuoteObservedAtConfirmed: z.literal(false) }),
      tonghuashunTradingCost: dict,
    }),
  }).parse(read(clarification))
  verify(clarified.originalSubmissionSha256 === digest(transcript))
  const factAt = clarified.effectiveClarifications.bothAccountImages.factAt
  verify(timestamp(factAt) <= now.getTime())
  const derived = z.object({
    schemaVersion: z.literal('fams.sb-user-attachment-observation-mapping.v1'),
    purpose: z.string(), accounts: z.object({ alipay: mappedAccount, tonghuashun: mappedAccount }).strict(),
    originalIntent: dict, clarifiedIntent: dict, authorization: dict, declaredUnknowns: dict,
  }).strict().parse(read(mapping))

  const statementLineage = (file: string, pointer: string) =>
    ({ file, sha256: digest(file), pointer, kind: 'user_statement' as const, image: null })
  const factAtLineage = statementLineage(clarification, factTimePointer)
  const basisFor = (ref: string, source: z.infer<typeof lineage>): Basis => ({
    ref, sourceSha256: source.sha256, sourceKind: source.kind,
    factAt: source.kind === 'account_capture' ? factAt : null, recordedAt: null, extractedAt: null,
  })
  const output = new Map<string, TimedObservation>()
  for (const [index, group] of groups.entries()) {
    const a = derived.accounts[group], raw = original[group], prefix = '/' + group
    const accountId = identity.find(row => row.accountGroup === group)!.accountId
    const imageFile = images[index], image = { file: imageFile, sha256: digest(imageFile) }
    const reference = original.artifacts[index]
    verify(reference.image === index + 1 && reference.file === image.file && reference.sha256 === image.sha256
      && reference.bytes === files.get(imageFile)?.pin.bytes)
    const captureLineage = (pointer: string) =>
      ({ file: transcript, sha256: digest(transcript), pointer, kind: 'account_capture' as const, image })
    verify(a.accountGroup === group && raw.currency === 'CNY' && raw.factAt === null
      && a.accountBasis.factAt === factAt && exactEqual(a.accountBasis.factAtLineage, factAtLineage)
      && exactEqual(a.accountBasis.imageFieldLineage, captureLineage(prefix + '/factAt'))
      && a.accountBasis.imageClock === (raw.visibleDeviceClock ?? null))

    function checkField(field: unknown, ref: string, pointer: string, options: {
      sourceFile?: string; statement?: boolean; unknownReason?: Fact['reason']; displayPrice?: boolean
    } = {}) {
      const parsed = evidence.parse(field), sourceFile = options.sourceFile ?? transcript
      const source = options.statement ? statementLineage(sourceFile, pointer) : captureLineage(pointer)
      const reason = options.unknownReason ?? (parsed.value === null ? 'NOT_RECORDED' : null)
      verify(exactEqual(parsed.lineage, source)
        && exactEqual(parsed.factAtLineage, options.statement || options.unknownReason === 'CURRENT_TERMS_UNPROVEN' ? null : factAtLineage))
      const unsetFee = options.unknownReason === 'CURRENT_TERMS_UNPROVEN'
      const basis = basisFor(ref, source)
      verify(parsed.basis.ref === sourceFile + '#' + pointer && parsed.basis.sourceKind === source.kind
        && parsed.basis.sourceSha256 === source.sha256 && parsed.basis.factAt === (unsetFee ? null : basis.factAt)
        && parsed.reason === reason && (options.displayPrice
          ? parsed.priceSemantics === 'display_price_only' && parsed.quoteObservedAt === null
            && parsed.quotePublishedAt === null && parsed.quoteSession === null
          : parsed.priceSemantics === undefined && parsed.quoteObservedAt === undefined
            && parsed.quotePublishedAt === undefined && parsed.quoteSession === undefined))
      verify(exactEqual(parsed.value, options.unknownReason ? null
        : originalValue(sourceFile === transcript ? original : clarified, pointer)))
      return { value: parsed.value, reason, basis: unsetFee ? { ...basis, factAt: null } : basis }
    }
    function fact(field: unknown, ref: string, pointer: string, options?: Parameters<typeof checkField>[3]): Fact {
      const checked = checkField(field, ref, pointer, options)
      return { ...checked, value: checked.value === null ? null : displayDecimal(checked.value) }
    }
    const rawRows = z.array(dict).length(group === 'alipay' ? 9 : 6).parse(raw.holdings)
    verify(a.holdings.length === rawRows.length)
    const rows = a.holdings.map((row, i): AttachmentObservation['rows'][number] => {
      const ref = group + '-image-row-' + (i + 1), rowPointer = prefix + '/holdings/' + i
      verify(rawRows[i].row === i + 1 && row.sourceRowRef === ref)
      const holdingFact = (name: string, field: string, options?: Parameters<typeof checkField>[3]) =>
        fact(row.fields[name], ref, field ? rowPointer + '/' + field : rowPointer, options)
      const text = (value: unknown) => z.string().min(1).max(160).parse(value)
      const symbol = checkField(row.symbolEvidence, ref, rowPointer + '/symbol').value
      verify(row.symbol === symbol)
      const common = {
        sourceRowRef: ref, displayName: text(checkField(row.displayName, ref, rowPointer + '/name').value),
        symbol: row.symbol, costAmount: holdingFact('costAmount', '', { unknownReason: 'NOT_RECORDED' }),
        displayFacts: Object.fromEntries(rowLabels[group].map(key => [key, fact(row.displayFacts[key], ref, rowPointer + '/' + key)])),
      }
      if (group === 'alipay') {
        verify(symbol === null && row.marketLabel === null && rawRows[i].quantity === null && rawRows[i].sellableQuantity === null)
        const amountOnly = { unknownReason: 'AMOUNT_BASIS_ONLY' as const }
        return { ...common, marketLabel: null, priceSemantics: null,
          marketValue: holdingFact('marketValue', 'amount'), total: holdingFact('total', '', amountOnly),
          sellable: holdingFact('sellable', '', amountOnly), frozen: holdingFact('frozen', '', amountOnly),
          unitCost: holdingFact('unitCost', '', amountOnly), lastPrice: holdingFact('lastPrice', '', { unknownReason: 'NOT_RECORDED' }) }
      }
      const total = holdingFact('total', 'quantity'), sellable = holdingFact('sellable', 'sellableQuantity')
      const frozen = holdingFact('frozen', 'frozenQuantity')
      const quantity = (value: string | null) => BigInt(z.string().regex(/^\d+$/).parse(value))
      verify(quantity(sellable.value) + quantity(frozen.value) <= quantity(total.value))
      return { ...common, marketLabel: text(checkField(row.marketLabel, ref, rowPointer + '/exchangeLabel').value),
        priceSemantics: 'display_price_only', marketValue: holdingFact('marketValue', 'marketValue'), total, sellable, frozen,
        unitCost: holdingFact('unitCost', 'displayCostPrice'), lastPrice: holdingFact('lastPrice', 'displayPrice', { displayPrice: true }) }
    })
    const summary = Object.fromEntries(accountLabels[group].map(key => [key, fact(a.summary[key], group, prefix + '/' + key)]))
    const cashFact = (key: string, originalKey: string) => group === 'alipay'
      ? fact(a.cash[key], group, prefix, { unknownReason: 'NOT_RECORDED' })
      : fact(a.cash[key], group, prefix + '/' + originalKey)
    const cash = { available: cashFact('available', 'cashAvailable'), balance: cashFact('balance', 'cashBalance'),
      withdrawable: cashFact('withdrawable', 'cashWithdrawable'), frozen: cashFact('frozen', 'cashFrozen') }
    const rowValues = rows.reduce((sum, row) => sum + cents(row.marketValue.value), 0n)
    verify(rows.every(row => cents(row.marketValue.value) >= 0n))
    let pnlConflict: AttachmentObservation['pnlConflict'] = null
    if (group === 'alipay') {
      verify(a.displayPnlConflict === null && rowValues === cents(summary.screenshotTotal.value)
        && rows.reduce((sum, row) => sum + cents(row.displayFacts.yesterdayPnl.value), 0n) === cents(summary.yesterdayChange.value))
    } else {
      const conflict = z.object({
        code: z.literal('aggregate_vs_rows_pnl_conflict'), headerPnl: evidence, rowPnlFacts: z.array(evidence).length(6),
        rowPnlSumMinor: z.number().int().safe(), differenceMinor: z.number().int().safe(), affects: z.array(z.string()),
        blocksAccountObservation: z.literal(false),
      }).strict().parse(a.displayPnlConflict)
      const rowsPnl = rows.reduce((sum, row) => sum + cents(row.displayFacts.displayPnl.value), 0n)
      const headerPnl = fact(conflict.headerPnl, group, prefix + '/headerHoldingPnl')
      const difference = rowsPnl - cents(headerPnl.value)
      verify(rowValues === cents(summary.stockMarketValue.value) && rowValues + cents(cash.balance.value) === cents(summary.totalAssets.value)
        && difference !== 0n && rowsPnl === BigInt(conflict.rowPnlSumMinor) && difference === BigInt(conflict.differenceMinor))
      conflict.rowPnlFacts.forEach((pnl, i) => fact(pnl, rows[i].sourceRowRef, prefix + '/holdings/' + i + '/displayPnl'))
      pnlConflict = { code: conflict.code, headerPnl, rowsPnlTotal: formatCents(rowsPnl), difference: formatCents(difference) }
    }
    const priorFee = prefix + (group === 'alipay' ? '/userDeclarations/transactionFeeRate' : '/userDeclaredTradingCost/rate')
    const feeKey = '/effectiveClarifications/tonghuashunTradingCost/'
    const feeSource = { statement: true, sourceFile: group === 'alipay' ? transcript : clarification }
    const fee = a.userDeclaredFee
    const rate = fact(fee.rate, group + '-declared-fee', group === 'alipay' ? priorFee : feeKey + 'rate', feeSource)
    const statement = { statement: true }
    let chargeBasis: 'one_way' | null = null
    let sourceLimits: string[] = []
    verify(fee.executionQualified === false && fee.scheduleEffectiveFrom === null)
    if (group === 'alipay') {
      verify(fee.chargeBasis === null && fee.minimumFee === null && fee.taxesAndOtherFeesIncluded === null)
      sourceLimits = z.array(z.string()).parse(checkField(fee.sourceLimits, group + '-declared-fee', prefix + '/userDeclarations/limits', statement).value)
    } else {
      verify(fact(fee.originalRate, group + '-declared-fee', priorFee, statement).value === rate.value)
      const direction = checkField(fee.chargeBasis, group + '-declared-fee', feeKey + 'chargeBasis', feeSource).value
      verify(direction === 'per_side')
      chargeBasis = 'one_way'
      for (const key of ['minimumFee', 'taxesAndOtherFeesIncluded']) verify(checkField(fee[key], group + '-declared-fee', feeKey + key, feeSource).value === null)
    }
    let userAvailability: AttachmentObservation['userAvailability'] = null
    if (group === 'alipay') {
      const available = (key: string) => checkField(a.userAvailabilityStatements[key], group + '-declared-availability', prefix + '/userDeclarations/' + key, statement)
      const noFrozen = available('noFrozenHoldings'), allAvailable = available('allHoldingsAvailable')
      userAvailability = { noFrozenHoldings: z.boolean().parse(noFrozen.value),
        allHoldingsAvailable: z.boolean().parse(allAvailable.value), basis: allAvailable.basis }
    }
    const attachment: AttachmentObservation = {
      schemaVersion: 'fams.sb-account-attachment.v1',
      factAtBasis: { ...basisFor(group + '-account-cutoff', factAtLineage), factAt },
      rows, summary, pnlConflict, userAvailability, userDeclaredFee: {
        rate, rateUnit: 'fraction_of_amount', chargeBasis, minimumFee: null, taxesAndOtherFeesIncluded: null, executionQualified: false, sourceLimits,
      },
    }
    output.set(JSON.stringify([principalId, accountId]), { validUntil, value: {
      principalId, accountId, accountGroup: group, currency: 'CNY', sourceSetSha256: digest('manifest.json'),
      basis: basisFor(group + '-user-attachment', captureLineage(prefix)), holdings: [], attachment, cash,
      currentFee: fact(a.currentFee, group, prefix, { unknownReason: 'CURRENT_TERMS_UNPROVEN' }),
      historicalFeeCoverage: null, policies: [],
      obligations: { userStatement: null, historicalOrders: null, reconciliation: 'unverified' },
      blockers: ['CURRENT_TERMS_UNPROVEN', group === 'alipay' ? 'AMOUNT_BASIS_ONLY' : 'OWNER_HANDOFF_REQUIRED'],
    } })
  }
  return output
}
