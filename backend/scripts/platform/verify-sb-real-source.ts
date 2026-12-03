import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { units, decimal } from '../../src/platform/account-context/contracts.js'

if (process.env.FAMS_RESEARCH_SANDBOX !== 'platform-candidate-v1'
  || process.env.FAMS_PLATFORM_CANDIDATE !== '1') throw Error('ISOLATION_REQUIRED')

const root = '/repo/inputs/'
const digest = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')
const json = (name: string, expected: string) => {
  try {
    const bytes = readFileSync(root + name)
    if (digest(bytes) !== expected) throw Error('SOURCE_INPUT_INVALID')
    return JSON.parse(bytes.toString('utf8'))
  } catch { throw Error('SOURCE_INPUT_INVALID') }
}
const checks: Array<{ id: string; status: string }> = []
const check = (id: string, work: () => void) => {
  try { work(); checks.push({ id, status: 'passed' }); console.log(`PASS ${id}`) }
  catch { checks.push({ id, status: 'failed' }); console.error(`FAIL ${id}`) }
}
const manifest = json('manifest.json', '922cfadab5a96ad0772b80fad2010962294b863819cdcf045f9afe9ba0161ec1')
const partial = json('partial-mapping.json', 'f45fa1f2ed4c48cd38a056a545cc7ef2800d8d19707662027b29ca44c23de964')
const alipay = json('alipay.json', manifest.files['alipay.json'].sha256)
const ths = json('tonghuashun.json', manifest.files['tonghuashun.json'].sha256)
const bars = json('canonical-bars.json', manifest.files['canonical-bars.json'].sha256)
const validateBytes = (bytes: Buffer, expected: { bytes: number; sha256: string }) => {
  assert.ok(bytes.length === expected.bytes && digest(bytes) === expected.sha256, 'FIXED_BYTES_REQUIRED')
}
check('REAL-01 sealed source and supplemental mapping retain exact identities', () => {
  assert.ok(digest(readFileSync(root + 'manifest.json')) === '922cfadab5a96ad0772b80fad2010962294b863819cdcf045f9afe9ba0161ec1')
  assert.ok(digest(readFileSync(root + 'partial-mapping.json')) === 'f45fa1f2ed4c48cd38a056a545cc7ef2800d8d19707662027b29ca44c23de964')
  for (const [name, identity] of Object.entries(manifest.files)) {
    assert.ok(/^[a-z-]+\.json$/.test(name)); validateBytes(readFileSync(root + name), identity as any)
  }
  assert.ok(partial.baseManifestSha256 === digest(readFileSync(root + 'manifest.json')))
})
check('REAL-02 tampered copied bytes are rejected without changing sealed inputs', () => {
  const bytes = readFileSync(root + 'alipay.json'), changed = Buffer.from(bytes)
  changed[0] ^= 1
  assert.throws(() => validateBytes(changed, manifest.files['alipay.json']), /FIXED_BYTES_REQUIRED/)
})
check('REAL-03 source transactions and different cutoffs are not merged', () => {
  assert.ok(manifest.readOnly === true && manifest.db.queryOnly === true && manifest.db.consistentTransaction === true)
  assert.ok(partial.transactionsAreSeparate === true)
  assert.ok(Date.parse(partial.supplementalReadWindowUtc[0]) > Date.parse(manifest.readWindowUtc[1]))
})
const validateLinks = (packet: any, row: any, principal: string) => {
  assert.ok(Array.isArray(row.sourcePositionIds) && row.sourcePositionIds.length > 0, 'SOURCE_LINK_REQUIRED')
  assert.ok(Array.isArray(row.sourceSnapshotIds) && row.sourceSnapshotIds.length > 0, 'SOURCE_LINK_REQUIRED')
  assert.ok(row.sourcePositionIds.every((id: string) => packet.linkedPositionRows.some((p: any) =>
    p.id === id && p.assetId === row.assetId && p.userId === principal)), 'SOURCE_LINK_REQUIRED')
  assert.ok(row.sourceSnapshotIds.every((id: string) => packet.linkedPositionSnapshots.some((p: any) =>
    p.id === id && p.assetId === row.assetId && p.userId === principal && row.sourcePositionIds.includes(p.positionId)
    && p.sourceCaptureId === packet.current.latestConfirmedCapture.id)), 'SOURCE_LINK_REQUIRED')
}
check('REAL-04 one principal and disjoint account holdings retain exact capture references', () => {
  assert.ok(alipay.current.principalId === ths.current.principalId)
  assert.ok(alipay.current.principalId === manifest.scope.principalId)
  assert.ok(alipay.current.sourceAccountId !== ths.current.sourceAccountId)
  const holdings = new Set<string>()
  for (const [name, packet] of [['alipay', alipay], ['tonghuashun', ths]] as const) {
    assert.ok(packet.current.accountGroup === name)
    for (const row of partial.accounts[name].fieldMappedHoldingsFromBaseSnapshot) {
      validateLinks(packet, row, manifest.scope.principalId)
      for (const id of row.sourcePositionIds) { assert.ok(!holdings.has(id)); holdings.add(id) }
    }
  }
})
const validQuantity = (row: any) => {
  const get = (key: string) => units(String(row.fields[key].value))
  const total = get('quantity'), sellable = get('sellableQuantity'), frozen = get('frozenQuantity')
  assert.ok(total >= 0n && sellable >= 0n && frozen >= 0n && sellable + frozen <= total, 'SOURCE_QUANTITY_INCONSISTENT')
}
check('REAL-05 six real quantity triples conserve total holdings', () => {
  const rows = partial.accounts.tonghuashun.fieldMappedHoldingsFromBaseSnapshot
  assert.ok(rows.length === 6); rows.forEach(validQuantity)
})
check('REAL-06 copied over-allocation is rejected without modifying real holdings', () => {
  const changed = structuredClone(partial.accounts.tonghuashun.fieldMappedHoldingsFromBaseSnapshot[0])
  validQuantity(changed)
  changed.fields.sellableQuantity.value = decimal(units(String(changed.fields.quantity.value)) + 1n)
  assert.throws(() => validQuantity(changed), /SOURCE_QUANTITY_INCONSISTENT/)
})
check('REAL-07 eight monetary holdings never become inferred shares', () => {
  const rows = partial.accounts.alipay.fieldMappedHoldingsFromBaseSnapshot
  assert.ok(rows.length === 8)
  for (const row of rows) {
    assert.ok(row.fields.quantity.value === null && row.fields.sellableQuantity.value === null && row.fields.frozenQuantity.value === null)
    assert.ok(Number.isFinite(row.fields.marketValue.value))
  }
  assert.ok(partial.accounts.alipay.strictSnapshotIssued === false)
})
check('REAL-08 stored missing time and strict-snapshot flag remain unchanged', () => {
  assert.ok(ths.current.latestConfirmedCapture.capturedAt === null)
  const rows = partial.accounts.tonghuashun.fieldMappedHoldingsFromBaseSnapshot
  assert.ok(rows.every((row: any) => row.observedAsOf === null && row.recordedAt !== null))
  assert.ok(partial.accounts.tonghuashun.strictSnapshotIssued === false)
  assert.ok(alipay.current.latestConfirmedCapture.capturedAt !== null)
})
const validateZero = (confirmation: any) => {
  assert.ok(confirmation.brokerVerified === false && confirmation.confirmedLocalDate === '2026-11-27', 'USER_ZERO_DECLARATION_REQUIRED')
  assert.ok(confirmation.authority === 'user_conversation_instruction' && typeof confirmation.reference === 'string'
    && confirmation.reference.length > 0, 'USER_ZERO_DECLARATION_REQUIRED')
  assert.ok(confirmation.inTransitObservation === 'none' && confirmation.pendingOrdersObservation === 'none', 'USER_ZERO_DECLARATION_REQUIRED')
}
check('REAL-09 user zero declarations and historical order observations coexist', () => {
  for (const packet of [alipay, ths]) {
    const confirmation = packet.current.userCurrentConfirmation
    validateZero(confirmation)
  }
  assert.ok(ths.captureLinkedOrderObservations.length === 249)
  assert.ok(ths.captureLinkedOrderObservations.some((row: any) => ['open','running','active','submitted','partial'].includes(row.status)))
})
check('REAL-10 historical paid fees do not become current fee rates', () => {
  assert.ok(alipay.current.currentFeeRate === null && ths.current.currentFeeRate === null)
  assert.ok(ths.captureLinkedTransactions.length === 118)
  assert.ok(ths.captureLinkedTransactions.filter((row: any) => Number.isFinite(row.fee) && row.fee !== 0).length === 113)
})
check('REAL-11 two real series preserve 120 valid dates and structured upstream references each', () => {
  assert.ok(Object.keys(bars.raw).sort().join(',') === '000001,603323')
  for (const symbol of ['000001', '603323']) {
    const rows = bars.raw[symbol]
    assert.ok(rows.length === 120 && new Set(rows.map((r: any) => r.tradeDate)).size === 120)
    for (const row of rows) {
      assert.ok(row.symbol === symbol && row.market === 'CN' && row.timeframe === '1d' && row.dataVersion === 'canonical.v1')
      assert.ok(row.primaryProvider === 'sina' && row.adjustType === 'none')
      assert.ok(Number.isFinite(row.openPrice) && Number.isFinite(row.closePrice) && row.lowPrice > 0 && row.highPrice >= row.lowPrice)
      assert.ok(row.highPrice >= Math.max(row.openPrice, row.closePrice) && row.lowPrice <= Math.min(row.openPrice, row.closePrice))
      assert.ok(typeof row.tradeDate === 'number' && Number.isFinite(row.tradeDate) && Number.isFinite(new Date(row.tradeDate).getTime()))
      const refs = JSON.parse(row.sourceRefsJson), day = new Date(row.tradeDate).toISOString().slice(0,10)
      assert.ok(Array.isArray(refs) && refs.length > 0)
      for (const ref of refs) assert.ok(ref.symbol === symbol && ref.tradeDate === day && ref.provider === row.primaryProvider
        && typeof ref.rawId === 'string' && ref.rawId.length > 0 && /^[a-f0-9]{64}$/.test(ref.hash))
    }
  }
})
check('REAL-12 incomplete source coverage flags stay explicit without calculating performance', () => {
  for (const account of Object.values(partial.accounts) as any[]) {
    assert.ok(account.strictSnapshotIssued === false)
    assert.ok(account.seriesCoverage && Object.values(account.seriesCoverage).some(value => value !== 'complete'))
  }
})
check('REAL-13 missing snapshot chain and wrong subject position or capture are rejected', () => {
  const row = partial.accounts.tonghuashun.fieldMappedHoldingsFromBaseSnapshot[0]
  assert.throws(() => validateLinks(ths, { ...row, sourceSnapshotIds: [] }, manifest.scope.principalId), /SOURCE_LINK_REQUIRED/)
  for (const change of [{ userId: 'synthetic-foreign' }, { positionId: 'synthetic-foreign' }, { sourceCaptureId: 'synthetic-foreign' }]) {
    const copied = { ...ths, linkedPositionSnapshots: ths.linkedPositionSnapshots.map((p: any) =>
      row.sourceSnapshotIds.includes(p.id) ? { ...p, ...change } : p) }
    assert.throws(() => validateLinks(copied, row, manifest.scope.principalId), /SOURCE_LINK_REQUIRED/)
  }
})
check('REAL-14 altered user declarations cannot masquerade as zero', () => {
  for (const key of ['inTransitObservation', 'pendingOrdersObservation']) {
    for (const value of [false, 'present']) assert.throws(() =>
      validateZero({ ...ths.current.userCurrentConfirmation, [key]: value }), /USER_ZERO_DECLARATION_REQUIRED/)
  }
})
writeFileSync('/work/results/real-source.json', JSON.stringify({ stage: 'S-B', inputKind: 'authorized_real_archive',
  verificationScope: 'fixed-source-integrity-and-real-field-coverage-only', checks,
  sourceManifestSha256: digest(readFileSync(root + 'manifest.json')), monetaryHoldings: 8, quantityHoldings: 6, canonicalBars: 240,
  realAccountPositive: 'BLOCKED_EXTERNAL', originalMixedWorkflowRegression: 'NOT_EXECUTED',
  normalDeployment: 'NOT_PERFORMED', completeStageAccepted: false,
  overallStatus: checks.every(row => row.status === 'passed') ? 'passed' : 'failed' }, null, 2))
if (checks.some(row => row.status !== 'passed')) process.exitCode = 1
