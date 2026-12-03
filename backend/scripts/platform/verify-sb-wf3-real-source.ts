import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { PrismaClient, type MarketBarCanonical } from '@prisma/client'

const candidate = '/work/candidate'
const resultDir = '/work/results'
const database = candidate + '/test.db'
const schema = '/repo/backend/node_modules/.prisma/client/schema.prisma'
const manifestPath = '/repo/wf3-input/manifest.json'
const oldPath = candidate + '/scripts/verify-investment-workflow-rotation-strategy.ts'
const oldSha = '094489eccb9dcadcf4ca04abfac6ff2499abf8f9b4f5794753c3e09dd537170b'
const receiptName = 'rotation-volatility-contract-audit.json'
const symbols = ['000001', '603323'] as const
const manifestSha = 'c722ff8dc707194375bc251c52bc226540375cd4e03fcea45d6653c66fc65899'
const sha = (bytes: Buffer) => createHash('sha256').update(bytes).digest('hex')

type Pin = { name: string; sha256: string; bytes: number }
type Cache = { schemaVersion: string; itemCount: number; items: Array<{
  code: string; name: string; industryName: string; source: string; fetchedAt: string
}> }
type CapturedBar = Omit<MarketBarCanonical, 'tradeDate' | 'tradeTime' | 'createdAt' | 'updatedAt'> & {
  tradeDate: number; tradeTime: number | null; createdAt: number; updatedAt: number
}
type Receipt = { schemaVersion: string; status: string; realData: {
  symbols: string[]; barCounts: number[]; asOf: string[]; providers: string[]; industry: string[];
  industryProvider: string[]; snapshotHash: string
}; gates: Record<string, boolean | number> }

function checkBytes(bytes: Buffer, pin: Pick<Pin, 'sha256'> & { bytes?: number }) {
  assert.equal(sha(bytes), pin.sha256, 'WF3_INPUT_SHA_MISMATCH')
  if (pin.bytes !== undefined) assert.equal(bytes.length, pin.bytes, 'WF3_INPUT_SIZE_MISMATCH')
  return bytes
}

function checkCache(cache: Cache, schemaVersion: string) {
  assert.equal(cache.schemaVersion, schemaVersion, 'WF3_CACHE_SCHEMA_MISMATCH')
  assert.deepEqual(cache.items.map(row => row.code), symbols, 'WF3_CACHE_SYMBOL_SET_MISMATCH')
  assert.equal(cache.itemCount, symbols.length, 'WF3_CACHE_SIZE_MISMATCH')
}

function run(label: string, args: string[], timeout: number) {
  const result = spawnSync('/usr/bin/node', args, { cwd: candidate, encoding: 'utf8', timeout, maxBuffer: 8 * 1024 ** 2 })
  writeFileSync(resultDir + '/' + label + '-stdout.log', result.stdout ?? '')
  writeFileSync(resultDir + '/' + label + '-stderr.log', result.stderr ?? '')
  writeFileSync(resultDir + '/' + label + '-execution.json', JSON.stringify({
    exitCode: result.status, signal: result.signal, spawnError: result.error?.message ?? null,
  }, null, 2))
  if (result.error) throw result.error
  assert.equal(result.status, 0, label + ' failed; see its complete logs')
}

function decodeBar(row: CapturedBar): MarketBarCanonical {
  return {
    ...row,
    tradeDate: new Date(row.tradeDate),
    tradeTime: row.tradeTime === null ? null : new Date(row.tradeTime),
    createdAt: new Date(row.createdAt),
    updatedAt: new Date(row.updatedAt),
  }
}

async function main() {
  assert.equal(process.env.FAMS_RESEARCH_SANDBOX, 'platform-candidate-v1')
  assert.equal(process.env.FAMS_PLATFORM_CANDIDATE, '1')
  assert.equal(process.env.DATABASE_URL, 'file:' + database)
  assert.equal(process.env.FAMS_SQLITE_DATABASE_PATH, database)
  assert.equal(process.env.FAMS_QUOTE_LIST_CACHE_READ_ONLY, '1')
  assert.equal(process.env.FAMS_REFRESH_QUOTE_LIST_CACHE, undefined)
  assert.equal(realpathSync(candidate), candidate)
  assert.equal(process.cwd(), candidate)
  assert.equal(existsSync(database), false)
  assert.equal(realpathSync(candidate + '/data'), '/repo/backend/data')
  const manifest = JSON.parse(checkBytes(readFileSync(manifestPath), { sha256: manifestSha }).toString()) as {
    caches: { derived: Pin }[]; bars: Pin
  }
  const caches = manifest.caches.map(({ derived }) => {
    const bytes = checkBytes(readFileSync(candidate + '/data/' + derived.name), derived)
    return JSON.parse(bytes.toString()) as Cache
  })
  const schemas = ['fams.a_share_quote_list_canonical.v1', 'fams.a_share_quote_list_cache.v1']
  caches.forEach((cache, index) => {
    checkCache(cache, schemas[index])
    assert.throws(() => checkCache({ ...cache, items: [] }, schemas[index]), /WF3_CACHE_SYMBOL_SET_MISMATCH/)
    assert.throws(() => checkCache({ ...cache, items: cache.items.slice(0, 1) }, schemas[index]), /WF3_CACHE_SYMBOL_SET_MISMATCH/)
    assert.throws(() => checkBytes(Buffer.from('{}'), manifest.caches[index].derived), /WF3_INPUT_SHA_MISMATCH/)
  })
  const bars = JSON.parse(checkBytes(readFileSync('/repo/wf3-input/canonical-bars.json'), manifest.bars).toString()) as {
    raw: Record<(typeof symbols)[number], CapturedBar[]>
  }
  const seeded = symbols.flatMap(code => {
    assert.equal(bars.raw[code].length, 120)
    assert.ok(bars.raw[code].every(row => row.symbol === code && row.market === 'CN' && row.timeframe === '1d'
      && row.dataVersion === 'canonical.v1' && row.primaryProvider === 'sina'))
    return bars.raw[code].map(decodeBar)
  })
  checkBytes(readFileSync(oldPath), { sha256: oldSha })
  const schemaSha = 'f63a7b323019c54c3d89ba17f2be8b6262f1fd90cb9263878169b1f302d4af25'
  checkBytes(readFileSync(schema), { sha256: schemaSha })
  const reference = JSON.parse(checkBytes(readFileSync('/repo/wf3-input/' + receiptName), {
    sha256: 'd21112fc30cf1efd51f357fc91aae6b97ef3a119bd13ec2aad05cdfb3d43d382',
  }).toString()) as Receipt
  run('wf3-seed-types', ['/repo/backend/node_modules/typescript/bin/tsc', '--noEmit', '--strict', '--target', 'ES2022',
    '--module', 'NodeNext', '--moduleResolution', 'NodeNext', '--skipLibCheck', 'scripts/platform/verify-sb-wf3-real-source.ts'], 90000)
  const { isPreciseSnapshotQuoteFresh } = await import('../../src/services/investment-workflow/rotationVolatilityStrategyService.js')
  const quoteClock = new Date('2026-09-18T06:30:00.000Z')
  const dailyDates = [{ tradeDate: '2026-09-18' }, { tradeDate: '2026-09-17' }]
  const quoteChecks = [
    { name: 'recent intraday timestamp', quote: '2026-09-18T06:25:00.000Z', clock: quoteClock, expected: true },
    { name: 'exactly fifteen minutes', quote: '2026-09-18T06:15:00.000Z', clock: quoteClock, expected: true },
    { name: 'older than fifteen minutes', quote: '2026-09-18T06:14:59.999Z', clock: quoteClock, expected: false },
    { name: 'future timestamp', quote: '2026-09-18T06:30:00.001Z', clock: quoteClock, expected: false },
    { name: 'invalid timestamp', quote: 'invalid', clock: quoteClock, expected: false },
    { name: 'missing timestamp', quote: null, clock: quoteClock, expected: false },
    { name: 'zero-age canonical daily label', quote: '2026-09-18T00:00:00.000Z', clock: new Date('2026-09-18T00:00:00.000Z'), expected: false },
    { name: 'invalid evaluation clock', quote: '2026-09-18T06:25:00.000Z', clock: new Date('invalid'), expected: false },
  ]
  for (const check of quoteChecks) assert.equal(isPreciseSnapshotQuoteFresh(check.quote, check.clock, dailyDates), check.expected, check.name)
  writeFileSync(resultDir + '/wf3-quote-controls.json', JSON.stringify({
    inputKind: 'synthetic_timestamp_predicate_controls_not_quote_provenance',
    passed: quoteChecks.length, failed: 0, checks: quoteChecks.map(({ name, expected }) => ({ name, expected })),
    snapshotClockRetained: true, canonicalDailyLabelIsIntraday: false,
  }, null, 2))
  const { fundamentalDataProvider } = await import('../../src/services/technical/fundamentalDataProvider.js')
  const merged = await fundamentalDataProvider.getEastmoneyQuoteListSnapshots()
  assert.deepEqual([...merged.keys()].sort(), symbols)
  const loader = caches[0].items.map((row, index) => {
    const actual = merged.get(row.code)!
    assert.equal(actual.industryName, row.industryName)
    assert.notEqual(caches[1].items[index].industryName, actual.industryName)
    assert.equal(actual.fetchedAt, row.fetchedAt)
    assert.equal(actual.source, 'fams_quote_list_canonical+eastmoney_quote_list_cache')
    return { code: row.code, industryName: actual.industryName, source: actual.source, fetchedAt: actual.fetchedAt,
      originalEastmoneyIndustry: caches[1].items[index].industryName, originalEastmoneyTime: caches[1].items[index].fetchedAt }
  })
  run('wf3-schema', ['/repo/backend/node_modules/prisma/build/index.js', 'db', 'push', '--skip-generate', '--schema', schema], 45000)
  const prisma = new PrismaClient({ datasources: { db: { url: 'file:' + database } } })
  const sort = (rows: MarketBarCanonical[]) => rows.sort((a, b) => a.id.localeCompare(b.id))
  try {
    assert.equal(await prisma.marketBarCanonical.count(), 0)
    assert.equal(await prisma.asset.count(), 0)
    assert.equal(await prisma.user.count(), 0)
    assert.equal((await prisma.marketBarCanonical.createMany({ data: seeded })).count, 240)
    assert.deepEqual(sort(await prisma.marketBarCanonical.findMany()), sort(seeded))
  } finally { await prisma.$disconnect() }
  writeFileSync(resultDir + '/wf3-preflight.json', JSON.stringify({
    schemaSha, manifestSha, originalVerifierSha: oldSha, database, sourceBarsReadback: 240, loader,
    negativeControls: ['empty cache', 'missing peer', 'changed bytes'], cacheReadOnly: true, providerRefreshEnabled: false,
    accountFixture: 'empty before original synthetic setup',
  }, null, 2))
  const oldReceipt = '/work/docs/automation-audits/investment-workflow/WF-3/evidence/' + receiptName
  assert.equal(existsSync(oldReceipt), false)
  run('wf3-original', ['--import', '/repo/backend/node_modules/tsx/dist/loader.mjs', oldPath], 180000)
  const output = readFileSync(oldReceipt)
  writeFileSync(resultDir + '/' + receiptName, output, { flag: 'wx' })
  const actual = JSON.parse(output.toString()) as Receipt
  assert.equal(actual.schemaVersion, reference.schemaVersion)
  assert.equal(actual.status, 'passed')
  const { snapshotHash, ...historicalFacts } = actual.realData
  assert.match(snapshotHash, /^[a-f0-9]{64}$/)
  const { snapshotHash: _oldSnapshotHash, ...historicalExpected } = reference.realData
  assert.deepEqual(historicalFacts, historicalExpected)
  assert.deepEqual(actual.gates, reference.gates)
  await prisma.$connect()
  try {
    assert.equal(await prisma.user.count(), 0)
    assert.equal(await prisma.asset.count(), 0)
    assert.equal(await prisma.position.count(), 0)
    assert.equal(await prisma.transaction.count(), 0)
    assert.deepEqual(sort(await prisma.marketBarCanonical.findMany()), sort(seeded))
  } finally { await prisma.$disconnect() }
  checkBytes(readFileSync(oldPath), { sha256: oldSha })
  for (const { derived } of manifest.caches) checkBytes(readFileSync(candidate + '/data/' + derived.name), derived)
  writeFileSync(resultDir + '/wf3-real-source.json', JSON.stringify({
    verdict: 'historical_compatibility_passed',
    realInputs: 'authorized historical canonical bars and two historical quote-list classifications',
    accountFixture: 'synthetic disposable original verifier fixture',
    originalVerifierExitCode: 0, originalReceiptSha256: sha(output), originalVerifierSha: oldSha,
    originalReceiptRelativeCwd: '../docs/automation-audits/investment-workflow/WF-3/evidence/' + receiptName,
    loader, sourceBarsReadbackBeforeAndAfter: 240, syntheticFixturesAfter: { users: 0, assets: 0, positions: 0, transactions: 0 },
    realData: actual.realData, gates: actual.gates,
  }, null, 2))
}

await main()
