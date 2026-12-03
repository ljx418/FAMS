import { z } from 'zod'
import { dateTimeSchema, hashSchema, idSchema, decimalSchema, hash, fail } from './contracts.js'
import type { AccountContext } from './repository.js'

const cell = z.union([z.string().max(4096), z.number().finite(), z.boolean(), z.null()])
export const intakeSchema = z.object({
  accountId: idSchema, sourceKind: z.enum(['excel', 'capture_extraction', 'csv']),
  sourceRef: z.string().trim().min(1).max(2048), sourceSha256: hashSchema,
  accountGroup: z.enum(['alipay', 'tonghuashun']), currency: z.enum(['CNY', 'USD', 'HKD']), asOf: dateTimeSchema,
  rows: z.array(z.object({ section: z.enum(['holdings', 'cash', 'account', 'orders']), sheet: z.string().min(1).max(100),
    rowIndex: z.number().int().min(1).max(100000), fields: z.record(cell).refine(v => Object.keys(v).length <= 40, 'TOO_MANY_COLUMNS'),
  }).strict()).min(1).max(1000),
}).strict()

const aliases: Record<string, string[]> = {
  accountId: ['accountId', '账户ID'], accountGroup: ['accountGroup', '账户渠道'], currency: ['currency', '币种'],
  symbol: ['symbol', '证券代码', '股票代码', '基金代码', '代码'], market: ['market', '市场'],
  holdingId: ['holdingId', '持仓ID'], assetId: ['assetId', '资产ID'],
  quantity: ['quantity', '持有份额', '持仓数量', '股票余额', '股份余额', '数量', '份额'],
  sellableQuantity: ['sellableQuantity', 'availableQuantity', '可卖数量', '可用份额', '可用余额'], frozenQuantity: ['frozenQuantity', '冻结数量', '冻结份额'],
  costAmount: ['costAmount', '成本金额', '总成本'],
  availableAmount: ['availableAmount', 'availableCash', '可用金额', '可用资金'], frozenAmount: ['frozenAmount', '冻结金额', '冻结资金'],
  inTransitAmount: ['inTransitAmount', '在途金额', '在途资金'],
  orderId:['orderId','外部委托ID','委托编号'],direction:['direction','方向'],amount:['amount','委托金额'],status:['status','委托状态'],
}
const aliasFields = Object.keys(aliases)
const knownHeaders = new Set(Object.values(aliases).flat())
const csvCategoryColumns: Record<z.infer<typeof intakeSchema>['rows'][number]['section'], { required: string[]; allowed: string[] }> = {
  holdings: { required: ['symbol', 'holdingId'], allowed: ['symbol', 'market', 'holdingId', 'assetId', 'quantity', 'sellableQuantity', 'frozenQuantity', 'costAmount'] },
  cash: { required: ['availableAmount', 'frozenAmount', 'inTransitAmount'], allowed: ['availableAmount', 'frozenAmount', 'inTransitAmount'] },
  account: { required: ['accountId', 'accountGroup'], allowed: [] },
  orders: { required: ['orderId'], allowed: ['orderId', 'holdingId', 'assetId', 'symbol', 'market', 'direction', 'quantity', 'amount', 'status'] },
}
const commonCsvColumns = new Set(['accountId', 'accountGroup', 'currency'])

export function prepareFactsIntake(ctx: AccountContext, principalId: string, raw: unknown, now: Date) {
  const input = intakeSchema.parse(raw)
  if (Date.parse(input.asOf) > now.getTime()) fail('FUTURE_SNAPSHOT')
  if (input.sourceKind === 'csv' && ctx.snapshot && ctx.snapshot.accountId !== input.accountId) fail('ACCOUNT_MISMATCH')
  if (ctx.snapshot && (ctx.snapshot.accountGroup !== input.accountGroup || ctx.snapshot.currency !== input.currency)) fail('INTAKE_ACCOUNT_IDENTITY_MISMATCH')
  const issues: Array<{ row: string; field: string; code: string }> = []
  const holdings = new Map<string, Record<string, unknown>>((ctx.snapshot?.holdings ?? []).map(h => [h.holdingId, { ...h }]))
  const touched = new Set<string>(), locations = new Set<string>()
  const orders=new Map<string,Record<string,unknown>>((ctx.snapshot?.pendingOrders??[]).map(order=>[order.orderId,{...order}]))
  const touchedOrders=new Set<string>()
  let cash: Record<string, unknown> = ctx.snapshot ? { ...ctx.snapshot.cash } : {
    availableAmount: null, frozenAmount: null, inTransitAmount: null, asOf: input.asOf, sourceRef: input.sourceRef,
  }
  let cashSeen = false
  const firstRow = input.rows[0]
  if (input.sourceKind === 'csv' && !Object.keys(firstRow.fields).some(name => knownHeaders.has(name))) fail('CSV_HEADER_REQUIRED')
  // Orders may precede their holdings sheet. Resolve them only after the complete
  // batch of holdings has been parsed, retaining each original row location.
  const orderedRows = [...input.rows.filter(row => row.section !== 'orders'), ...input.rows.filter(row => row.section === 'orders')]
  for (const row of orderedRows) {
    if (input.sourceKind === 'csv') {
      if (row.section !== firstRow.section || row.sheet !== firstRow.sheet || row.rowIndex < 2 || row.rowIndex > 1001) fail('INVALID_CSV_RECORD')
      if (Object.entries(row.fields).some(([name, value]) => !name.trim() || name.length > 4096 || /^[=+\-@]/.test(name.trimStart())
        || (value !== null && (typeof value !== 'string' || /^[=+\-@]/.test(value.trimStart()))))) fail('INVALID_CSV_CELL')
    }
    const location = `${row.sheet}:${row.rowIndex}`
    if (locations.has(location)) fail('DUPLICATE_INTAKE_ROW')
    locations.add(location)
    const ref = `${input.sourceRef}#sha256=${input.sourceSha256};${location}`
    const read = (field: string) => {
      const found = (aliases[field] ?? [field]).filter(key => Object.hasOwn(row.fields, key) && row.fields[key] !== null && row.fields[key] !== '')
      if (found.length > 1) fail('AMBIGUOUS_INTAKE_COLUMN')
      const value = found.length ? row.fields[found[0]] : null
      return value === null ? null : String(value).trim()
    }
    if (input.sourceKind === 'csv') {
      for (const field of aliasFields) read(field)
      const category = csvCategoryColumns[row.section]
      const supplied = aliasFields.filter(field => aliases[field].some(name => Object.hasOwn(row.fields, name)))
      // Reject category mistakes before a cash or holding row can replace known facts.
      if (!category.required.some(field => supplied.includes(field))
        || supplied.some(field => !commonCsvColumns.has(field) && !category.allowed.includes(field))) fail('CSV_SECTION_MISMATCH')
    }
    const number = (field: string) => {
      const value = read(field)
      if (value === null) return null
      if (value.includes(',') && !/^[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?$/.test(value)) {
        issues.push({ row: location, field, code: 'INVALID_DECIMAL' }); return null
      }
      const normalized = value.replace(/,/g, '').replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, '')
      if (!decimalSchema.safeParse(normalized).success) { issues.push({ row: location, field, code: 'INVALID_DECIMAL' }); return null }
      return normalized
    }
    const rowAccount = read('accountId')
    if (rowAccount !== null && rowAccount !== input.accountId) fail('ACCOUNT_MISMATCH')
    const rowCurrency = read('currency'), rowGroup = read('accountGroup')
    if (rowGroup !== null && rowGroup !== input.accountGroup) fail('INTAKE_ACCOUNT_IDENTITY_MISMATCH')
    if (input.sourceKind === 'csv' && rowCurrency !== null && !['CNY', 'USD', 'HKD'].includes(rowCurrency)) fail('INTAKE_ACCOUNT_IDENTITY_MISMATCH')
    if (row.section === 'account') {
      if (rowCurrency !== null && rowCurrency !== input.currency) fail('INTAKE_ACCOUNT_IDENTITY_MISMATCH')
      continue
    }
    if (row.section === 'cash') {
      if (cashSeen) fail('AMBIGUOUS_CASH_ROW')
      if (rowCurrency !== null && rowCurrency !== input.currency) fail('INTAKE_ACCOUNT_IDENTITY_MISMATCH')
      cashSeen = true
      cash = { availableAmount: number('availableAmount'), frozenAmount: number('frozenAmount'), inTransitAmount: number('inTransitAmount'), asOf: input.asOf, sourceRef: ref }
      continue
    }
    if(row.section==='orders'){
      const orderId=read('orderId')??'',id=read('holdingId')
      if (input.sourceKind === 'csv' && id && rowCurrency !== null && holdings.has(id) && holdings.get(id)?.currency !== rowCurrency)
        fail('INTAKE_HOLDING_IDENTITY_MISMATCH')
      const matches=[...holdings.values()].filter(h=>(id?h.holdingId===id:read('symbol')!==null&&h.symbol===read('symbol'))
        &&(read('market')===null||h.market===read('market'))&&(rowCurrency===null||h.currency===rowCurrency))
      if(matches.length>1)fail('AMBIGUOUS_HOLDING_IDENTITY')
      const holdingId=matches.length===1?String(matches[0].holdingId):''
      if(orderId&&touchedOrders.has(orderId))fail('DUPLICATE_ORDER')
      touchedOrders.add(orderId||location)
      const direction=read('direction'),status=read('status')
      if(!orderId||!holdingId||!['buy','sell'].includes(direction??'')||!['submitted','partial'].includes(status??''))issues.push({row:location,field:'pendingOrders',code:'EXPLICIT_FACT_REQUIRED'})
      orders.set(orderId||`unidentified-${location}`,{orderId,holdingId,direction,status,quantity:number('quantity'),amount:number('amount')})
      continue
    }
    const suppliedId = read('holdingId'), symbol = read('symbol'), market = read('market')
    if ((aliases.symbol ?? []).some(key=>typeof row.fields[key]==='number')) issues.push({row:location,field:'symbol',code:'NUMERIC_SECURITY_CODE_REQUIRES_REVIEW'})
    const matches = (ctx.snapshot?.holdings ?? []).filter(h => suppliedId ? h.holdingId === suppliedId : symbol !== null && h.symbol === symbol && (market === null || market === h.market) && (rowCurrency === null || rowCurrency === h.currency))
    if (matches.length > 1) fail('AMBIGUOUS_HOLDING_IDENTITY')
    const prior = matches[0]
    if (prior && ((symbol !== null && symbol !== prior.symbol) || (market !== null && market !== prior.market) || (rowCurrency !== null && rowCurrency !== prior.currency)
      || (read('assetId') !== null && read('assetId') !== prior.assetId))) fail('INTAKE_HOLDING_IDENTITY_MISMATCH')
    const holdingId = suppliedId ?? prior?.holdingId ?? `intake-${hash([input.sourceSha256, location]).slice(0, 24)}`
    if (touched.has(holdingId)) fail('DUPLICATE_HOLDING')
    touched.add(holdingId)
    const quantity = number('quantity')
    const value = { holdingId, version: prior?.version ?? 1,
      assetId: read('assetId') ?? prior?.assetId ?? holdingId,
      symbol: symbol ?? prior?.symbol ?? '', market: market ?? prior?.market ?? '', currency: rowCurrency ?? prior?.currency ?? input.currency,
      quantity, sellableQuantity: number('sellableQuantity'), frozenQuantity: number('frozenQuantity'),
      costAmount: number('costAmount'), sourceRef: ref, asOf: input.asOf }
    // Preserve a known cost only when the source did not change the actual quantity.
    if (read('costAmount') === null && prior && quantity === prior.quantity) {
      value.costAmount = prior.costAmount
      if (prior.costAmount !== null) issues.push({ row: location, field: 'costAmount', code: 'PRIOR_COST_RETAINED' })
    }
    for (const field of ['symbol', 'market', 'quantity'] as const) if (!value[field]) issues.push({ row: location, field, code: 'EXPLICIT_FACT_REQUIRED' })
    holdings.set(holdingId, value)
  }
  if (!cashSeen) issues.push({ row: '-', field: 'cash', code: ctx.snapshot ? 'PRIOR_CASH_RETAINED_WITH_ORIGINAL_TIME' : 'CASH_UNKNOWN' })
  for (const h of ctx.snapshot?.holdings ?? []) if (!touched.has(h.holdingId)) issues.push({ row: h.holdingId, field: 'holdings', code: 'PRIOR_HOLDING_RETAINED_NOT_ZERO_CLOSED' })
  if (ctx.snapshot?.pendingOrders.length) issues.push({ row: '-', field: 'pendingOrders', code: 'PRIOR_ORDERS_RETAINED_RECONCILIATION_REQUIRED' })
  const snapshotDraft = { schemaVersion: 'fams.account-snapshot.v1', snapshotId: `intake-${hash(input).slice(0, 32)}`,
    principalId, accountId: input.accountId, accountGroup: input.accountGroup, currency: input.currency,
    asOf: input.asOf, recordedAt: now.toISOString(), sourceSetSha256: input.sourceSha256,
    holdings: [...holdings.values()], cash, pendingOrders:[...orders.values()], confirmedInputReceiptRef: null }
  return { schemaVersion: 'fams.facts-intake.v1', accountId: input.accountId, principalId, readOnly: true,
    sourceKind: input.sourceKind, sourceSha256: input.sourceSha256, sourceRef: input.sourceRef,
    snapshotDraft, issues, planningQualificationGranted: false }
}
