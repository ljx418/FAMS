import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { basename, join, resolve } from 'node:path'
import type { Prisma, PrismaClient } from '@prisma/client'

export const C4_SIGNAL_VERSION = 'arc1-forward.qfq.v1'

type EconomicBar = {
  symbol: string
  tradeDate: string
  open: number
  high: number
  low: number
  close: number
  volume: number
}

type ManifestRow = {
  key: string
  op: 'insert'
  beforeHash: null
  afterHash: string
  sourceEvidence: Record<string, unknown>
}

export type C4SignalBackfillRow = EconomicBar & {
  market: 'CN'
  timeframe: '1d'
  adjustType: 'qfq'
  dataVersion: typeof C4_SIGNAL_VERSION
  validationStatus: 'valid'
  primaryProvider: string
  sourceRefsJson: string
}

export type C4SignalBackfillPlan = {
  rows: C4SignalBackfillRow[]
  manifestFileSha256: string
  manifestAggregateSha256: string
  rowCount: number
  snapshotId: string
}

export type C4SignalBackfillApplyResult = {
  status: 'applied' | 'already_applied'
  rowCount: number
  manifestAggregateSha256: string
}

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')
const sha256File = (path: string) => execFileSync('/usr/bin/sha256sum', [path], { encoding: 'utf8' }).split(/\s+/)[0]!
const economicRowHash = (row: EconomicBar) => sha256(JSON.stringify([
  row.symbol, row.tradeDate, row.open, row.high, row.low, row.close, row.volume,
]))

function parseKey(key: string) {
  const [symbol, tradeDate, adjustType, dataVersion, ...rest] = key.split('|')
  if (rest.length || !symbol || !/^\d{4}-\d{2}-\d{2}$/.test(tradeDate ?? '')) throw new Error(`invalid manifest key: ${key}`)
  if (adjustType !== 'qfq' || dataVersion !== C4_SIGNAL_VERSION) throw new Error(`out-of-scope manifest key: ${key}`)
  return { symbol, tradeDate }
}

function assertEconomicBar(row: EconomicBar, label: string) {
  const values = [row.open, row.high, row.low, row.close, row.volume]
  if (!values.every(Number.isFinite) || row.open <= 0 || row.high <= 0 || row.low <= 0 || row.close <= 0 || row.volume < 0) {
    throw new Error(`${label}: incomplete or non-positive OHLCV`)
  }
  if (row.low > Math.min(row.open, row.close) || row.high < Math.max(row.open, row.close) || row.low > row.high) {
    throw new Error(`${label}: internally inconsistent OHLC`)
  }
}

function convertedTargetBar(symbol: string, tradeDate: string, evidence: any, sourceEvidence: Record<string, unknown>): EconomicBar {
  const raw = (evidence.normalizedCompleteOhlcvRows as any[] | undefined)?.find((row) => String(row.date).slice(0, 10) === tradeDate)
  if (!raw) throw new Error(`${symbol}|${tradeDate}: target row missing from retained evidence`)
  const model = sourceEvidence.model
  const factor = Number(sourceEvidence.factor ?? 1)
  const offset = Number(sourceEvidence.offset ?? 0)
  const convert = (value: unknown) => {
    const numeric = Number(value)
    if (model === 'identity') return numeric
    if (model === 'additive') return numeric + offset
    if (model === 'multiplicative') return numeric * factor
    throw new Error(`${symbol}|${tradeDate}: unsupported continuity model ${String(model)}`)
  }
  return {
    symbol,
    tradeDate,
    open: convert(raw.open),
    high: convert(raw.high),
    low: convert(raw.low),
    close: convert(raw.close),
    volume: Number(raw.volume),
  }
}

/**
 * Turns the audit-only manifest into executable rows. Every value is independently rebuilt
 * from the accepted ARC-1 package or the retained post-freeze evidence, then matched to the
 * manifest's economic hash. The manifest itself is never trusted as a value source.
 */
export function loadC4SignalBackfillPlan(input: {
  artifactDir: string
  acceptedPackageDir: string
  expectedManifestFileSha256: string
  expectedManifestAggregateSha256: string
  expectedRowCount: number
  expectedSnapshotId: string
}): C4SignalBackfillPlan {
  const artifactDir = resolve(input.artifactDir)
  const packageDir = resolve(input.acceptedPackageDir)
  const manifestPath = join(artifactDir, 'production-backfill-manifest.jsonl')
  const manifestFileSha256 = sha256File(manifestPath)
  if (manifestFileSha256 !== input.expectedManifestFileSha256) throw new Error('manifest file SHA256 mismatch')

  const manifest = readFileSync(manifestPath, 'utf8').trim().split('\n').map((line, index) => {
    try { return JSON.parse(line) as ManifestRow } catch { throw new Error(`invalid manifest JSON at line ${index + 1}`) }
  })
  if (manifest.length !== input.expectedRowCount) throw new Error(`manifest row count mismatch: ${manifest.length}`)

  const keys = new Set<string>()
  let priorKey = ''
  for (const row of manifest) {
    if (row.op !== 'insert' || row.beforeHash !== null) throw new Error(`manifest is not insert-only: ${row.key}`)
    parseKey(row.key)
    if (keys.has(row.key)) throw new Error(`duplicate manifest key: ${row.key}`)
    if (priorKey && priorKey.localeCompare(row.key) >= 0) throw new Error(`manifest is not strictly sorted at ${row.key}`)
    if (!/^[0-9a-f]{64}$/.test(row.afterHash)) throw new Error(`invalid afterHash: ${row.key}`)
    keys.add(row.key)
    priorKey = row.key
  }
  const manifestAggregateSha256 = sha256(manifest.map((row) => `${row.key}|${row.afterHash}`).join('\n'))
  if (manifestAggregateSha256 !== input.expectedManifestAggregateSha256) throw new Error('manifest aggregate SHA256 mismatch')

  const sums = new Map<string, string>()
  for (const line of readFileSync(join(packageDir, 'SHA256SUMS'), 'utf8').split('\n')) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\.\/(.+)$/)
    if (match) sums.set(match[2]!, match[1]!)
  }
  const replayLockPath = join(packageDir, 'REPLAY_LOCK.json')
  if (sha256File(replayLockPath) !== sums.get('REPLAY_LOCK.json')) throw new Error('REPLAY_LOCK is not covered by SHA256SUMS')
  const replayLock = JSON.parse(readFileSync(replayLockPath, 'utf8'))
  if (replayLock.snapshotId !== input.expectedSnapshotId) throw new Error('snapshot identity mismatch')

  const seriesIndex = JSON.parse(readFileSync(join(packageDir, 'data/evidence-dataset/series-index.json'), 'utf8'))
  const seriesByFile = new Map<string, string>()
  for (const entry of seriesIndex.series as any[]) {
    if (entry.adjustType === 'qfq') seriesByFile.set(basename(entry.path), entry.path.replace(/^\.\//, ''))
  }
  const frozenCache = new Map<string, Map<string, EconomicBar>>()
  const targetEvidenceCache = new Map<string, any>()
  const rows: C4SignalBackfillRow[] = []

  for (const item of manifest) {
    const { symbol, tradeDate } = parseKey(item.key)
    const origin = item.sourceEvidence.origin
    let bar: EconomicBar
    let primaryProvider: string
    if (origin === 'accepted_frozen_snapshot') {
      const sourceFile = String(item.sourceEvidence.sourcePath ?? '')
      const relativePath = seriesByFile.get(basename(sourceFile))
      if (!relativePath) throw new Error(`${item.key}: frozen source is absent from series-index`)
      const declaredHash = sums.get(relativePath)
      if (!declaredHash || declaredHash !== item.sourceEvidence.sourceFileSha256) throw new Error(`${item.key}: source checksum binding mismatch`)
      if (!frozenCache.has(symbol)) {
        const fullPath = join(packageDir, relativePath)
        if (sha256File(fullPath) !== declaredHash) throw new Error(`${item.key}: accepted series checksum mismatch`)
        const document = JSON.parse(readFileSync(fullPath, 'utf8'))
        const byDate = new Map<string, EconomicBar>()
        for (const row of document.rows as any[]) byDate.set(String(row.date).slice(0, 10), {
          symbol,
          tradeDate: String(row.date).slice(0, 10),
          open: Number(row.open), high: Number(row.high), low: Number(row.low), close: Number(row.close), volume: Number(row.volume),
        })
        frozenCache.set(symbol, byDate)
      }
      const found = frozenCache.get(symbol)!.get(tradeDate)
      if (!found) throw new Error(`${item.key}: row missing from accepted series`)
      bar = found
      primaryProvider = 'arc1-frozen-snapshot'
    } else if (origin === 'post_freeze_continuity_proved') {
      const relativePath = String(item.sourceEvidence.rawResponseFile ?? '')
      if (!relativePath.startsWith('evidence/')) throw new Error(`${item.key}: target evidence path escapes evidence directory`)
      if (!targetEvidenceCache.has(symbol)) {
        const evidencePath = join(artifactDir, relativePath)
        if (sha256File(evidencePath) !== item.sourceEvidence.rawResponseSha256) throw new Error(`${item.key}: retained evidence checksum mismatch`)
        targetEvidenceCache.set(symbol, JSON.parse(readFileSync(evidencePath, 'utf8')))
      }
      bar = convertedTargetBar(symbol, tradeDate, targetEvidenceCache.get(symbol), item.sourceEvidence)
      primaryProvider = `${String(item.sourceEvidence.provider)}:${String(item.sourceEvidence.model)}`
    } else {
      throw new Error(`${item.key}: unknown evidence origin`)
    }
    assertEconomicBar(bar, item.key)
    if (economicRowHash(bar) !== item.afterHash) throw new Error(`${item.key}: reconstructed economic hash mismatch`)
    rows.push({
      ...bar,
      market: 'CN', timeframe: '1d', adjustType: 'qfq', dataVersion: C4_SIGNAL_VERSION,
      validationStatus: 'valid', primaryProvider,
      sourceRefsJson: JSON.stringify([{ ...item.sourceEvidence, manifestAfterHash: item.afterHash }]),
    })
  }

  return {
    rows,
    manifestFileSha256,
    manifestAggregateSha256,
    rowCount: rows.length,
    snapshotId: input.expectedSnapshotId,
  }
}

async function readExisting(client: PrismaClient | Prisma.TransactionClient) {
  return client.marketBarCanonical.findMany({
    where: { market: 'CN', timeframe: '1d', adjustType: 'qfq', dataVersion: C4_SIGNAL_VERSION },
    orderBy: [{ symbol: 'asc' }, { tradeDate: 'asc' }],
    select: { symbol: true, tradeDate: true, openPrice: true, highPrice: true, lowPrice: true, closePrice: true, volume: true },
  })
}

function databaseRowsMatchPlan(existing: Awaited<ReturnType<typeof readExisting>>, plan: C4SignalBackfillPlan) {
  if (existing.length !== plan.rowCount) return false
  const expected = new Map(plan.rows.map((row) => [`${row.symbol}|${row.tradeDate}`, economicRowHash(row)]))
  for (const row of existing) {
    const tradeDate = row.tradeDate.toISOString().slice(0, 10)
    const hash = economicRowHash({
      symbol: row.symbol, tradeDate,
      open: Number(row.openPrice), high: Number(row.highPrice), low: Number(row.lowPrice), close: Number(row.closePrice), volume: Number(row.volume),
    })
    if (expected.get(`${row.symbol}|${tradeDate}`) !== hash) return false
  }
  return true
}

export async function inspectC4SignalBackfillState(client: PrismaClient, plan: C4SignalBackfillPlan) {
  const existing = await readExisting(client)
  if (existing.length === 0) return { status: 'empty' as const, rowCount: 0 }
  if (databaseRowsMatchPlan(existing, plan)) return { status: 'exact' as const, rowCount: existing.length }
  return { status: 'partial_or_drifted' as const, rowCount: existing.length }
}

/** Applies an already verified plan atomically. Partial or drifted target versions are never repaired in place. */
export async function applyC4SignalBackfill(client: PrismaClient, plan: C4SignalBackfillPlan): Promise<C4SignalBackfillApplyResult> {
  const existing = await readExisting(client)
  if (existing.length > 0) {
    if (!databaseRowsMatchPlan(existing, plan)) throw new Error('target_version_partial_or_drifted')
    return { status: 'already_applied', rowCount: existing.length, manifestAggregateSha256: plan.manifestAggregateSha256 }
  }

  await client.$transaction(async (tx) => {
    const appeared = await tx.marketBarCanonical.count({
      where: { market: 'CN', timeframe: '1d', adjustType: 'qfq', dataVersion: C4_SIGNAL_VERSION },
    })
    if (appeared !== 0) throw new Error('target_version_changed_during_apply')
    for (let index = 0; index < plan.rows.length; index += 1_000) {
      await tx.marketBarCanonical.createMany({ data: plan.rows.slice(index, index + 1_000).map((row) => ({
        symbol: row.symbol, market: row.market, timeframe: row.timeframe,
        tradeDate: new Date(`${row.tradeDate}T00:00:00.000Z`), adjustType: row.adjustType,
        openPrice: row.open, highPrice: row.high, lowPrice: row.low, closePrice: row.close, volume: row.volume,
        dataVersion: row.dataVersion, validationStatus: row.validationStatus,
        primaryProvider: row.primaryProvider, sourceRefsJson: row.sourceRefsJson,
      })) })
    }
    const inserted = await tx.marketBarCanonical.count({
      where: { market: 'CN', timeframe: '1d', adjustType: 'qfq', dataVersion: C4_SIGNAL_VERSION },
    })
    if (inserted !== plan.rowCount) throw new Error(`atomic backfill count mismatch: ${inserted}`)
    const insertedRows = await readExisting(tx)
    if (!databaseRowsMatchPlan(insertedRows, plan)) throw new Error('atomic backfill economic verification failed')
  }, { maxWait: 30_000, timeout: 600_000 })

  const after = await readExisting(client)
  if (!databaseRowsMatchPlan(after, plan)) throw new Error('post_apply_economic_verification_failed')
  return { status: 'applied', rowCount: after.length, manifestAggregateSha256: plan.manifestAggregateSha256 }
}
