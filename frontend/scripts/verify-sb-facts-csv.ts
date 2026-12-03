import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import * as XLSX from 'xlsx'
import { intakeSchema, prepareFactsIntake } from '../../backend/src/platform/account-context/intake.js'
import { executionBoundary } from '../../backend/src/platform/account-context/contracts.js'
import { createNormalStdioProxy } from '../../backend/src/platform/account-context/normalStdioProxy.js'
import type { AccountContext } from '../../backend/src/platform/account-context/repository.js'
import { checkSbCsvPrepareSize, maxSbCsvBytes, readSbCsv, readSbWorkbook, sbCsvSections, sbCsvTemplate } from '../src/components/investment-workflow/sbFactsDelimited.js'
import type { SbIntake } from '../src/services/platformWorkflowService.js'

const accountId = 'synthetic-account'
const principalId = 'synthetic-principal'
const priorTime = '2026-01-01T00:00:00Z'
const asOf = '2026-01-02T00:00:00+08:00'
const now = new Date('2026-01-03T00:00:00Z')
const empty: AccountContext = { revision: 0, snapshotVersion: 0, policyVersion: 0, sliceVersion: 0, snapshot: null, policy: null, assignment: null }
const oldHolding = { holdingId: 'holding-1', version: 1, assetId: 'asset-1', symbol: '000001', market: 'CN', currency: 'CNY' as const,
  quantity: '9007199254740993.12345678', sellableQuantity: null, frozenQuantity: null, costAmount: '12.25', sourceRef: 'prior-facts', asOf: priorTime }
const otherHolding = { ...oldHolding, holdingId: 'holding-2', assetId: 'asset-2', symbol: '000002' }
const oldOrder = { orderId: 'order-old', holdingId: oldHolding.holdingId, direction: 'buy' as const,
  status: 'submitted' as const, quantity: '2', amount: null }
const prior: AccountContext = { ...empty, revision: 1, snapshotVersion: 1, snapshot: {
  schemaVersion: 'fams.account-snapshot.v1', snapshotId: 'prior-snapshot', principalId, accountId, accountGroup: 'alipay', currency: 'CNY',
  asOf: priorTime, recordedAt: priorTime, sourceSetSha256: '0'.repeat(64), holdings: [oldHolding, otherHolding],
  cash: { availableAmount: '42', frozenAmount: '7', inTransitAmount: null, sourceRef: 'prior-cash', asOf: priorTime },
  pendingOrders: [oldOrder], confirmedInputReceiptRef: null,
} }
const priorBefore = structuredClone(prior)
const bytes = (text: string) => new TextEncoder().encode(text).buffer
const sha = (buffer: ArrayBuffer) => createHash('sha256').update(new Uint8Array(buffer)).digest('hex')
const metadata = { accountId, sourceRef: 'synthetic.csv', accountGroup: 'alipay', currency: 'CNY', asOf } as const
async function csvInput(text: string, section: SbIntake['rows'][number]['section']): Promise<SbIntake> {
  const file = bytes(text)
  return { ...metadata, sourceKind: 'csv', sourceSha256: sha(file), rows: await readSbCsv(file, section) }
}
const prepare = (input: SbIntake, context = prior) => prepareFactsIntake(context, principalId, input, now)

async function checkProxy(input: SbIntake) {
  const draft = prepare(input)
  let reply: unknown = draft
  let prepares = 0
  const fetch = globalThis.fetch
  globalThis.fetch = async (url, init) => {
    const path = new URL(String(url)).pathname
    if (path === '/api/v1/platform-workflow/v2/capabilities') return Response.json({
      schemaVersion: 'fams.platform-capabilities.v2', principalId, executionBoundary,
      allowedAccounts: [accountId], storageReady: true, writeEnabled: true,
    })
    assert.equal(path, '/api/v1/platform-workflow/v2/intake/prepare')
    assert.equal(init?.method, 'POST')
    assert.deepEqual(JSON.parse(String(init?.body)), JSON.parse(JSON.stringify(input)))
    prepares++
    return Response.json(reply)
  }
  try {
    const proxy = await createNormalStdioProxy({ base: 'http://127.0.0.1:1', bearer: 'synthetic-test-token', expectedPrincipalId: principalId,
      accounts: [accountId], write: false })
    for (const sourceKind of ['csv', 'excel', 'capture_extraction']) {
      reply = { ...draft, sourceKind }
      assert.deepEqual(await proxy.prepareIntake(input), reply)
    }
    const rejectedReplies = [
      { ...draft, sourceKind: 'manual' },
      { ...draft, principalId: 'other-principal' },
      { ...draft, accountId: 'other-account' },
      { ...draft, readOnly: false },
      { ...draft, snapshotDraft: { ...draft.snapshotDraft, accountId: 'other-account' } },
      { ...draft, snapshotDraft: { ...draft.snapshotDraft, sourceSetSha256: '9'.repeat(64) } },
    ]
    for (const rejected of rejectedReplies) {
      reply = rejected
      await assert.rejects(proxy.prepareIntake(input), /PLATFORM_STDIO_SCOPE_MISMATCH/)
    }
    await assert.rejects(proxy.prepareIntake({ ...input, accountId: 'other-account' }), /ACCOUNT_MISMATCH/)
    assert.equal(prepares, 3 + rejectedReplies.length)
    console.log('PASS normal stdio proxy via in-process fetch stub: CSV/Excel/receipt replies, 6 reply rejections, and local scope rejection')
  } finally {
    globalThis.fetch = fetch
  }
}

async function main() {
  const examples = {
    holdings: '\uFEFF代码,市场,持有份额,备注\r\n000001,CN,9007199254740993.12345678,"带逗号,与双引号""\r\n下一行"\r\n\r\n90071992547409999,CN,1,备注',
    cash: '可用金额,冻结金额,币种\r\n"1,234.12345678",,CNY\r\n',
    account: '账户ID,账户渠道,币种\nsynthetic-account,alipay,CNY',
    orders: '外部委托ID,持仓ID,方向,数量,委托金额,委托状态\norder-new,holding-1,sell,1.25,40.01,partial',
  } as const
  const sources = {} as Record<keyof typeof examples, SbIntake>
  for (const section of Object.keys(examples) as Array<keyof typeof examples>) {
    const input = await csvInput(examples[section], section)
    sources[section] = input
    const book = XLSX.utils.book_new()
    const header = Object.keys(input.rows[0].fields)
    const worksheetRows = [header, ...Array.from({ length: input.rows.at(-1)!.rowIndex - 1 }, (_, index) => {
      const row = input.rows.find(entry => entry.rowIndex === index + 2)
      return row ? header.map(name => row.fields[name]) : []
    })]
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet(worksheetRows), sbCsvSections[section].label)
    const xlsx = await readSbWorkbook(XLSX.write(book, { type: 'array', bookType: 'xlsx' }))
    assert.deepEqual(xlsx, input.rows)
    const draft = prepare(input)
    for (const sourceKind of ['excel', 'capture_extraction'] as const) {
      const legacy = prepare({ ...input, sourceKind, rows: xlsx })
      assert.equal(legacy.sourceKind, sourceKind)
      assert.deepEqual(legacy.issues, draft.issues)
      assert.deepEqual({ ...legacy.snapshotDraft, snapshotId: null }, { ...draft.snapshotDraft, snapshotId: null })
    }
    const template = await sbCsvTemplate(section)
    assert.equal(template, '\uFEFF' + sbCsvSections[section].headers.join(',') + '\r\n')
    await assert.rejects(readSbCsv(bytes(template), section), /没有可导入的数据/)
    console.log(`PASS ${section} template, CSV and equivalent Excel and receipt mapping`)
  }

  const draft = prepare(sources.holdings)
  assert.equal(draft.readOnly, true)
  assert.equal(draft.planningQualificationGranted, false)
  assert.equal(draft.sourceKind, 'csv')
  assert.equal(draft.sourceRef, metadata.sourceRef)
  assert.equal(draft.sourceSha256, '466955118df8fd2ab719160ca02a5c1fddf64fa7d28f2674ba7638cc03abb6ce')
  assert.equal(draft.snapshotDraft.sourceSetSha256, draft.sourceSha256)
  assert.notEqual(sha(bytes(examples.holdings.slice(1))), draft.sourceSha256)
  assert.deepEqual(sources.holdings.rows.map(row => row.rowIndex), [2, 4])
  assert.equal(sources.holdings.rows[0].fields['备注'], '带逗号,与双引号"\n下一行')
  assert.equal(draft.snapshotDraft.holdings[0].symbol, '000001')
  assert.equal(draft.snapshotDraft.holdings[0].quantity, oldHolding.quantity)
  assert.equal(draft.snapshotDraft.holdings[0].sourceRef, `${metadata.sourceRef}#sha256=${draft.sourceSha256};持仓:2`)
  assert.equal(draft.snapshotDraft.holdings[2].symbol, '90071992547409999')
  assert.match(String(draft.snapshotDraft.holdings[2].sourceRef), /;持仓:4$/)
  assert.equal(draft.snapshotDraft.holdings[0].costAmount, oldHolding.costAmount)
  assert.deepEqual(draft.snapshotDraft.holdings[1], otherHolding)
  assert.deepEqual(draft.snapshotDraft.cash, prior.snapshot!.cash)
  assert.deepEqual(draft.snapshotDraft.pendingOrders, [oldOrder])
  const unknown = prepare(sources.holdings, empty)
  assert.equal(unknown.snapshotDraft.cash.availableAmount, null)
  assert.ok(unknown.issues.some(issue => issue.code === 'CASH_UNKNOWN'))
  for (const code of ['PRIOR_COST_RETAINED', 'PRIOR_CASH_RETAINED_WITH_ORIGINAL_TIME', 'PRIOR_HOLDING_RETAINED_NOT_ZERO_CLOSED',
    'PRIOR_ORDERS_RETAINED_RECONCILIATION_REQUIRED']) assert.ok(draft.issues.some(issue => issue.code === code), code)
  const cash = prepare(sources.cash).snapshotDraft.cash
  assert.equal(cash.availableAmount, '1234.12345678')
  assert.equal(cash.frozenAmount, null)
  assert.match(String(cash.sourceRef), /;现金:2$/)
  assert.deepEqual(prepare(sources.orders).snapshotDraft.pendingOrders, [oldOrder, {
    orderId: 'order-new', holdingId: 'holding-1', direction: 'sell', status: 'partial', quantity: '1.25', amount: '40.01',
  }])
  assert.deepEqual(prepare(sources.account).snapshotDraft.holdings, prior.snapshot!.holdings)
  assert.deepEqual(prior, priorBefore)
  console.log('PASS BOM, UTF-8, quoted fields, decimal/code precision, original-byte hash, logical locations, and no mutation of prior facts')

  let mismatches = 0
  for (const original of Object.keys(examples) as Array<keyof typeof examples>) {
    for (const selected of Object.keys(examples) as Array<keyof typeof examples>) {
      if (original === selected) continue
      const input = await csvInput(examples[original], selected)
      input.rows = input.rows.slice(0, 1)
      for (const context of [empty, prior]) {
        assert.throws(() => prepare(input, context), /CSV_SECTION_MISMATCH/, `${original} interpreted as ${selected}`)
        mismatches++
      }
    }
  }
  assert.deepEqual(prior, priorBefore)
  console.log(`PASS ${mismatches} category mismatches rejected without changing prior facts`)

  let preparations = 0
  const parseBeforePrepare = async (file: ArrayBuffer) => {
    const rows = await readSbCsv(file, 'holdings')
    preparations++
    return prepare({ ...metadata, sourceKind: 'csv', sourceSha256: sha(file), rows })
  }
  const negatives: Array<[string, ArrayBuffer, RegExp]> = [
    ['empty', bytes('\uFEFF'), /文件为空/],
    ['UTF-8', Uint8Array.of(0xff, 0xfe, 0x61, 0, 0).buffer, /必须使用UTF-8/],
    ['unterminated', bytes('代码,备注\n000001,"oops'), /引号未闭合/],
    ['quote in unquoted', bytes('代码,备注\n000001,no"pe'), /引号位置无效/],
    ['after quote', bytes('代码,备注\n000001,"no"tail'), /引号位置无效/],
    ['duplicate header', bytes('代码, 代码 \n000001,000002'), /表头重复/],
    ['missing header cell', bytes('代码,,备注\n000001,,字段'), /表头不能为空/],
    ['missing trailing header', bytes('代码,\n000001,'), /表头不能为空/],
    ['extra data column', bytes('代码\n000001,'), /数据列缺少表头/],
    ['extra columns', bytes(Array(41).fill('列').join(',') + '\n'), /最多40列/],
    ['extra rows', bytes('代码\n' + '000001\n'.repeat(1001)), /最多1000条/],
    ['long cell', bytes(`代码,备注\n000001,${'商'.repeat(4097)}`), /最多4096字符/],
    ['oversize file', new ArrayBuffer(maxSbCsvBytes + 1), /超过10MiB/],
    ['empty data', bytes('代码,备注\n,\n,   \n'), /没有可导入的数据/],
    ['formula header', bytes('代码,=SUM(A1)\n000001,x'), /表头不能使用公式/],
    ['formula cell', bytes('代码,备注\n000001," \t=HYPERLINK(""https://example.invalid"")"'), /公式或不支持的前置符号/],
    ['late formula', bytes('代码,备注\n' + '000001,ok\n'.repeat(999) + '000002,@SUM(A1)'), /公式或不支持的前置符号/],
  ]
  for (const [name, file, error] of negatives) await assert.rejects(parseBeforePrepare(file), error, name)
  assert.equal(preparations, 0)
  const capped = await readSbCsv(bytes('代码\r' + '000001\r'.repeat(1000)), 'holdings')
  assert.equal(capped.length, 1000)
  assert.equal(capped[999].rowIndex, 1001)
  const headers = ['代码', ...Array.from({ length: 39 }, (_, index) => `列${index + 2}`)].join(',')
  const fullCell = '商'.repeat(4096)
  const widest = await readSbCsv(bytes(`${headers}\n000001,${fullCell}`), 'holdings')
  assert.equal(Object.keys(widest[0].fields).length, 40)
  assert.equal(widest[0].fields['列2'], fullCell)
  for (const first of ['ID', 'sep=', '<xml', 'TABLE', 'socialcalc:version:']) {
    const parsed = await readSbCsv(bytes(`${first},代码\n值,000001`), 'holdings')
    assert.equal(parsed[0].fields[first], '值')
  }
  const oversizeJson = await csvInput('代码,备注\n' + `000001,${fullCell}\n`.repeat(90), 'holdings')
  assert.doesNotThrow(() => checkSbCsvPrepareSize(sources.holdings))
  assert.throws(() => checkSbCsvPrepareSize(oversizeJson), /请求超过1 MiB/)
  console.log(`PASS ${negatives.length} invalid files rejected before prepare, valid boundaries, parser sniffing guards, and current JSON transport bound`)

  const identityCases: Array<[SbIntake, RegExp]> = [
    [await csvInput('代码,symbol\n000001,000002', 'holdings'), /AMBIGUOUS_INTAKE_COLUMN/],
    [await csvInput('外部委托ID,持仓ID,代码,symbol\norder-check,holding-1,000001,000002', 'orders'), /AMBIGUOUS_INTAKE_COLUMN/],
    [await csvInput('账户ID,币种\nwrong-account,CNY', 'account'), /ACCOUNT_MISMATCH/],
    [await csvInput('账户渠道\ntonghuashun', 'account'), /INTAKE_ACCOUNT_IDENTITY_MISMATCH/],
    [await csvInput('可用金额,币种\n10,USD', 'cash'), /INTAKE_ACCOUNT_IDENTITY_MISMATCH/],
    [await csvInput('代码,币种\n000001,XXX', 'holdings'), /INTAKE_ACCOUNT_IDENTITY_MISMATCH/],
    [await csvInput('外部委托ID,持仓ID,币种\norder-check,holding-1,USD', 'orders'), /INTAKE_HOLDING_IDENTITY_MISMATCH/],
    [await csvInput('000001,CN,1\n000002,CN,2', 'holdings'), /CSV_HEADER_REQUIRED/],
    [{ ...sources.holdings, accountId: 'wrong-account' }, /ACCOUNT_MISMATCH/],
    [{ ...sources.holdings, currency: 'HKD' }, /INTAKE_ACCOUNT_IDENTITY_MISMATCH/],
    [{ ...sources.holdings, asOf: '2026-01-04T00:00:00Z' }, /FUTURE_SNAPSHOT/],
    [{ ...sources.holdings, rows: [...sources.holdings.rows, ...sources.cash.rows] }, /INVALID_CSV_RECORD/],
    [{ ...sources.holdings, rows: [sources.holdings.rows[0], sources.holdings.rows[0]] }, /DUPLICATE_INTAKE_ROW/],
    [{ ...sources.holdings, rows: [{ ...sources.holdings.rows[0], fields: { '代码': 100001 } }] }, /INVALID_CSV_CELL/],
    [{ ...sources.holdings, rows: [{ ...sources.holdings.rows[0], fields: { '代码': '\t=1+1' } }] }, /INVALID_CSV_CELL/],
  ]
  for (const [source, error] of identityCases) assert.throws(() => prepare(source), error)
  assert.deepEqual(prior, priorBefore)
  assert.equal(intakeSchema.shape.rows.min(0).parse([]).length, 0)
  const numericBook = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(numericBook, XLSX.utils.aoa_to_sheet([['代码', '市场', '持有份额'], [1, 'CN', 2]]), 'holdings')
  const numeric = await readSbWorkbook(XLSX.write(numericBook, { type: 'array', bookType: 'xlsx' }))
  assert.ok(prepare({ ...sources.holdings, sourceKind: 'excel', rows: numeric }).issues.some(issue => issue.code === 'NUMERIC_SECURITY_CODE_REQUIRES_REVIEW'))
  console.log(`PASS ${identityCases.length} source/scope/shape rejections, legacy Excel numeric-code issue, and capture schema compatibility`)
  await checkProxy(sources.holdings)
}

main().catch(error => { console.error(error); process.exitCode = 1 })
