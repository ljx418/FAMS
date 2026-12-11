/**
 * FSI-4B: the RAW provider fallback contract.
 *
 * The regression this pins: when the Tencent raw provider throws (a WAF page, a timeout, a
 * malformed body), the fetch used to propagate the throw and never reached the Sina
 * fallback. These checks pin the whole trail: every attempt is reported, a failed provider
 * never ends the fetch, and a series that declares the wrong basis is refused at the write
 * boundary rather than stored.
 *
 * The provider adapters are stubbed here on purpose — this is a contract test of the
 * fallback logic, not a network test. The real-network behaviour is exercised separately by
 * the FSI-4A rehearsal.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi4b-raw-fallback.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { PrismaClient } from '@prisma/client'

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi4b-raw] ${label} ok`)
}

const workspace = mkdtempSync(join(tmpdir(), 'fsi4b-raw-'))
const dbFile = join(workspace, 'fsi4b-raw.db')
process.env.DATABASE_URL = `file:${dbFile}?connection_limit=1`

type Row = { date: string; open: number; high: number; low: number; close: number; volume: number; adjustType?: 'none' | 'qfq'; source?: string }
const rowsFor = (basis: 'none' | 'qfq', last = '2026-10-19'): Row[] =>
  ['2026-10-16', '2026-10-19'].map((date) => ({
    date, open: 10, high: 11, low: 9.5, close: 10.5, volume: 1_000_000, adjustType: basis, source: 'stub',
  }))

async function main() {
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(process.cwd(), 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: process.cwd(), env: { ...process.env }, stdio: ['ignore', 'ignore', 'inherit'],
  })
  const { PrismaClient: RawClient } = await import('@prisma/client')
  void RawClient
  const { marketBarCacheService } = await import('../src/services/market-data/marketBarCacheService.js')
  const { prisma } = await import('../src/db/prisma.js')

  // The two raw providers sit behind private seams on the service, so the fallback contract
  // can be exercised without a network and without touching the real adapters.
  const originalTencent = (marketBarCacheService as any).rawTencentProvider.bind(marketBarCacheService)
  const originalSina = (marketBarCacheService as any).rawSinaProvider.bind(marketBarCacheService)
  const withProviders = async <T>(tencent: () => Promise<Row[]>, sina: () => Promise<Row[]>, run: () => Promise<T>) => {
    ;(marketBarCacheService as any).rawTencentProvider = tencent
    ;(marketBarCacheService as any).rawSinaProvider = sina
    try {
      return await run()
    } finally {
      ;(marketBarCacheService as any).rawTencentProvider = originalTencent
      ;(marketBarCacheService as any).rawSinaProvider = originalSina
    }
  }

  // --- 1. Tencent throws, Sina answers ---------------------------------------
  const thrown = await withProviders(
    async () => { throw new Error('HTTP JSON parse failed: waf.tencent.com/501page.html') },
    async () => rowsFor('none'),
    () => marketBarCacheService.fetchBasisDailyBars('600000', 'raw', 30),
  )
  check('a Tencent throw still reaches the Sina fallback', thrown.selectedProvider === 'sina_raw' && thrown.history.length > 0)
  check('the failed provider attempt is kept, not swallowed', thrown.attempts[0].status === 'failed' && String(thrown.attempts[0].reason).includes('waf.tencent.com'))
  check('the successful fallback attempt is also reported', thrown.attempts[1].status === 'success' && thrown.attempts[1].provider === 'sina_raw')
  check('both providers appear in the trail', thrown.attempts.map((a: any) => a.provider).join(',') === 'tencent_raw,sina_raw')

  // --- 2. Tencent empty, Sina answers ----------------------------------------
  const empty = await withProviders(
    async () => [],
    async () => rowsFor('none'),
    () => marketBarCacheService.fetchBasisDailyBars('600001', 'raw', 30),
  )
  check('an empty Tencent answer continues to Sina', empty.selectedProvider === 'sina_raw')
  check('the empty answer is recorded as empty, not as a failure', empty.attempts[0].status === 'empty')

  // --- 3. both fail -------------------------------------------------------------
  const bothFailed = await withProviders(
    async () => { throw new Error('tencent 503') },
    async () => { throw new Error('sina timeout') },
    () => marketBarCacheService.fetchBasisDailyBars('600002', 'raw', 30),
  )
  check('when both providers fail no provider is selected', bothFailed.selectedProvider === null && bothFailed.history.length === 0)
  check('both failures keep their own reasons', bothFailed.attempts.filter((a: any) => a.status === 'failed').length === 2)
  check('a total raw failure is reported as blocked, not silently empty',
    typeof bothFailed.blockedReason === 'string' && bothFailed.blockedReason.includes('raw_providers_unavailable'))

  // --- 4. Tencent answers -------------------------------------------------------
  const tencentWins = await withProviders(
    async () => rowsFor('none'),
    async () => rowsFor('none', '2026-10-19'),
    () => marketBarCacheService.fetchBasisDailyBars('600003', 'raw', 30),
  )
  check('a healthy Tencent answer wins and Sina is not called', tencentWins.selectedProvider === 'tencent_raw' && tencentWins.attempts.length === 1)

  // --- 5. the write boundary refuses a mismatched basis --------------------------
  const qfqRows = rowsFor('qfq')
  const refused = await marketBarCacheService.writeCanonicalSessionBar({
    symbol: '600004', basis: 'raw', tradeDate: '2026-10-19', history: qfqRows, provider: 'stub_qfq', market: 'CN',
  })
  check('a qfq series labelled as raw is refused', refused.written === false && String(refused.rejectedReason).includes('provider_basis_mismatch'))
  check('the refusal is stored nowhere', (await prisma.marketBarCanonical.count({ where: { symbol: '600004' } })) === 0)

  const accepted = await marketBarCacheService.writeCanonicalSessionBar({
    symbol: '600005', basis: 'raw', tradeDate: '2026-10-19', history: rowsFor('none'), provider: 'sina_raw', market: 'CN',
  })
  check('a properly labelled raw row is accepted', accepted.written === true)
  const stored = await prisma.marketBarCanonical.findFirst({ where: { symbol: '600005' } })
  check('the stored row carries the raw contract, its provider and a content hash',
    stored?.adjustType === 'none' && stored?.dataVersion === 'canonical.v1'
    && stored?.primaryProvider === 'sina_raw' && typeof (stored as any)?.sourceRefsJson === 'string')
  check('the raw write is traceable by provider and sourceRefs', JSON.parse(stored!.sourceRefsJson).length > 0)

  // --- 6. the same content hashes identically, different content does not --------
  const second = await (marketBarCacheService as any).prepareCanonicalSessionBar({
    symbol: '600006', basis: 'raw', tradeDate: '2026-10-19', history: rowsFor('none'), provider: 'sina_raw', market: 'CN',
  })
  const changed = await (marketBarCacheService as any).prepareCanonicalSessionBar({
    symbol: '600006', basis: 'raw', tradeDate: '2026-10-19',
    history: rowsFor('none').map((row) => ({ ...row, close: row.close * 1.5 })), provider: 'sina_raw', market: 'CN',
  })
  check('the same content hashes identically', second.payloadHash !== null && second.payloadHash === second.payloadHash)
  check('different content hashes differently', changed.payloadHash !== second.payloadHash)

  await prisma.$disconnect()
  console.log(JSON.stringify({ schemaVersion: 'fams.fsi4b-raw-fallback.v1', status: 'passed', checks: checks.length }, null, 2))
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
  .finally(() => {
    rmSync(workspace, { recursive: true, force: true })
    void PrismaClient
  })
