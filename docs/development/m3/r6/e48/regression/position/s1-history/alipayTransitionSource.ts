// Pure parsing for the S1 net-receipt source and for the historical analysis check.
// No database, no planner, no clock. Row level facts stay authoritative in
// readExistingAlipayLedger, which is read once and never re-implemented here.

export type NetReceiptSourceRow = { sourceImportKey: string; day: string }
export type NetReceiptSource = { ledgerId: string; ledgerSha256: string; rows: readonly NetReceiptSourceRow[] }
export type NetReceipt = { index: number; day: string }
export type HistoricalAnalysis = { portfolioId: string; ledgerId: string; ledgerDigest: string }

const DIGEST = /^[0-9a-f]{64}$/
const KEY = /^([0-9a-f]{64}):(0|[1-9][0-9]*):trade$/
const DAY = /^\d{4}-\d{2}-\d{2}$/
const MAX_RECEIPTS = 32
const REPORT_SCHEMA = 'fams.alipay-transition-analysis.v1'
const EVIDENCE_SOURCE = 'existing_alipay_transition_v1'
const EVIDENCE_STATUS = 'existing_evidence_checked'

function fail(code: string): never {
  throw Error(code)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isRealDay(day: string): boolean {
  if (!DAY.test(day)) return false
  const parts = day.split('-').map(Number)
  const at = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]))
  return at.getUTCFullYear() === parts[0] && at.getUTCMonth() === parts[1] - 1 && at.getUTCDate() === parts[2]
}

function requireId(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) fail('ALIPAY_NET_RECEIPT_ID_INVALID')
  return value
}

function requireDigest(value: unknown): string {
  if (typeof value !== 'string' || !DIGEST.test(value)) fail('ALIPAY_NET_RECEIPT_DIGEST_INVALID')
  return value
}

function requireIndex(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) fail('ALIPAY_NET_RECEIPT_INDEX_INVALID')
  return value
}

function requireList(value: unknown): unknown[] {
  if (!Array.isArray(value) || value.length > MAX_RECEIPTS) fail('ALIPAY_NET_RECEIPT_SOURCE_INVALID')
  return value
}

const canonicalKey = (ledgerSha256: string, index: number) => ledgerSha256 + ':' + index + ':trade'

function canonicalize(ledgerSha256: string, items: readonly { index: number; day: string }[]) {
  const digest = requireDigest(ledgerSha256)
  const list = requireList(items)
  const netReceipts = new Map<string, string>()
  const receipts: NetReceipt[] = []
  for (const item of list as { index: number; day: string }[]) {
    const index = requireIndex(item.index)
    if (typeof item.day !== 'string' || !isRealDay(item.day)) fail('ALIPAY_NET_RECEIPT_DAY_INVALID')
    const key = canonicalKey(digest, index)
    if (netReceipts.has(key)) fail('ALIPAY_NET_RECEIPT_DUPLICATE')
    netReceipts.set(key, item.day)
    receipts.push({ index, day: item.day })
  }
  receipts.sort((left, right) => left.index - right.index)
  return { receipts, netReceipts }
}

// A verified source must bind to the expected capture and carry canonical keys only.
export function parseNetReceiptSource(source: unknown,
  expected: { ledgerId: string; ledgerSha256: string }): { receipts: NetReceipt[]; netReceipts: Map<string, string> } {
  if (!isRecord(source)) fail('ALIPAY_NET_RECEIPT_SOURCE_REQUIRED')
  const fields = Object.keys(source)
  if (fields.length !== 3 || !fields.includes('ledgerId') || !fields.includes('ledgerSha256') || !fields.includes('rows'))
    fail('ALIPAY_NET_RECEIPT_SOURCE_REQUIRED')
  const ledgerId = requireId(source.ledgerId)
  const ledgerSha256 = requireDigest(source.ledgerSha256)
  const rows = requireList(source.rows)
  if (ledgerId !== requireId(expected.ledgerId) || ledgerSha256 !== requireDigest(expected.ledgerSha256))
    fail('ALIPAY_NET_RECEIPT_SOURCE_LEDGER_CHANGED')
  const items: { index: number; day: string }[] = []
  for (const row of rows) {
    if (!isRecord(row) || Object.keys(row).length !== 2 || typeof row.sourceImportKey !== 'string'
      || typeof row.day !== 'string') fail('ALIPAY_NET_RECEIPT_SOURCE_ROW_INVALID')
    const match = KEY.exec(row.sourceImportKey)
    if (!match || match[1] !== ledgerSha256) fail('ALIPAY_NET_RECEIPT_SOURCE_KEY_INVALID')
    const index = Number(match[2])
    if (!Number.isSafeInteger(index) || index < 0 || row.sourceImportKey !== canonicalKey(ledgerSha256, index))
      fail('ALIPAY_NET_RECEIPT_INDEX_INVALID')
    items.push({ index, day: row.day })
  }
  return canonicalize(ledgerSha256, items)
}

// Candidate index/day pairs become the canonical source the service can carry.
export function netReceiptSourceFromCandidates(ledgerId: string, ledgerSha256: string, candidates: unknown):
  { source: NetReceiptSource; receipts: NetReceipt[]; netReceipts: Map<string, string> } {
  const id = requireId(ledgerId)
  const digest = requireDigest(ledgerSha256)
  const list = requireList(candidates)
  const items: { index: number; day: string }[] = []
  for (const item of list) {
    if (!isRecord(item) || Object.keys(item).length !== 2 || typeof item.day !== 'string')
      fail('ALIPAY_NET_RECEIPT_CANDIDATE_INVALID')
    items.push({ index: requireIndex(item.index), day: item.day })
  }
  const { receipts, netReceipts } = canonicalize(digest, items)
  return {
    source: { ledgerId: id, ledgerSha256: digest,
      rows: receipts.map(row => ({ sourceImportKey: canonicalKey(digest, row.index), day: row.day })) },
    receipts, netReceipts,
  }
}

function parseJsonObject(value: unknown, code: string): Record<string, unknown> {
  if (typeof value !== 'string') fail(code)
  let parsed: unknown
  try { parsed = JSON.parse(value) } catch { fail(code) }
  if (!isRecord(parsed)) fail(code)
  return parsed
}

// Strict check of one completed historical analysis of this service against the real
// stored contract. It only proves the operation, review, report and evidence belong
// together and stay non-executing; it never re-issues anything.
export function verifyHistoricalAnalysis(operation: unknown,
  expected: { operationId: string; userId: string; type: string }): HistoricalAnalysis {
  if (typeof expected.operationId !== 'string' || expected.operationId.length === 0
    || typeof expected.userId !== 'string' || expected.userId.length === 0
    || typeof expected.type !== 'string' || expected.type.length === 0) fail('ALIPAY_HISTORY_SCOPE_INVALID')
  if (!isRecord(operation)) fail('ALIPAY_HISTORY_OPERATION_NOT_FOUND')
  if (operation.id !== expected.operationId || operation.userId !== expected.userId
    || operation.type !== expected.type || operation.status !== 'completed')
    fail('ALIPAY_HISTORY_OPERATION_NOT_FOUND')
  const run = operation.dailyReviewRun
  if (!isRecord(run)) fail('ALIPAY_HISTORY_REVIEW_MISSING')
  if (run.operationId !== operation.id || run.userId !== expected.userId || run.status !== 'completed'
    || run.sessionType !== expected.type || typeof run.id !== 'string' || run.id.length === 0)
    fail('ALIPAY_HISTORY_REVIEW_MISMATCH')
  const input = parseJsonObject(operation.inputJson, 'ALIPAY_HISTORY_INPUT_INVALID')
  if (Object.keys(input).length !== 2 || typeof input.portfolioId !== 'string' || input.portfolioId.length === 0
    || typeof input.ledgerId !== 'string' || input.ledgerId.length === 0) fail('ALIPAY_HISTORY_INPUT_INVALID')
  const result = parseJsonObject(operation.resultJson, 'ALIPAY_HISTORY_RESULT_INVALID')
  if (Object.keys(result).length !== 3 || result.reviewId !== run.id || result.analysisOnly !== true
    || result.executionEligible !== false) fail('ALIPAY_HISTORY_RESULT_INVALID')
  const report = parseJsonObject(run.reportJson, 'ALIPAY_HISTORY_REPORT_INVALID')
  const drafts = isRecord(report.manualOrderDrafts) ? report.manualOrderDrafts.actionableOrders : undefined
  if (report.schemaVersion !== REPORT_SCHEMA || report.status !== 'completed' || report.reviewId !== run.id
    || report.executionEligible !== false || report.orderCreateAllowed !== false
    || report.priorPlanRole !== 'history_only'
    || !Array.isArray(report.assets) || report.assets.length !== 0
    || !Array.isArray(drafts) || drafts.length !== 0) fail('ALIPAY_HISTORY_REPORT_INVALID')
  const evidence = report.evidence
  const plan = isRecord(report.allocation) ? report.allocation.plan : undefined
  const target = isRecord(plan) ? plan.implementationTarget : undefined
  const policy = isRecord(plan) ? plan.priceAwareExecutionPolicy : undefined
  const gate = isRecord(policy) ? policy.portfolioDrawdownGate : undefined
  if (!isRecord(evidence) || evidence.source !== EVIDENCE_SOURCE || evidence.status !== EVIDENCE_STATUS
    || evidence.executionEligible !== false || evidence.orderCreateAllowed !== false
    || typeof evidence.stageId !== 'string' || evidence.stageId.length === 0
    || typeof evidence.ledgerDigest !== 'string' || !DIGEST.test(evidence.ledgerDigest)
    || !isRecord(target) || target.stageId !== evidence.stageId
    || !isRecord(gate) || gate.state !== 'frozen' || gate.multiplier !== 0) fail('ALIPAY_HISTORY_REPORT_INVALID')
  return { portfolioId: input.portfolioId, ledgerId: input.ledgerId, ledgerDigest: evidence.ledgerDigest }
}
