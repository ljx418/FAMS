/** Apply one verified FSI-5C INSERT-only manifest. Never updates or deletes a market row. */
import { createHash, randomUUID } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DatabaseSync } from 'node:sqlite'
import { acquireSqliteWriterLock } from '../src/db/sqliteWriterLock.js'
import { economicRowHash } from './fsi4c/c4ForwardContinuity.js'

type ManifestItem = {
  key: string
  op: string
  beforeHash: null
  afterHash: string
  row: { symbol: string; tradeDate: string; open: number; high: number; low: number; close: number; volume: number }
  sourceEvidence: {
    provider: string
    method: string
    providerEnvelopeSha256: string
    adjustmentEvents: unknown[]
    volumeScale: number
    volumeAnchorCount: number
    continuity: any
  }
}

const valueAfter = (name: string) => {
  const index = process.argv.indexOf(name)
  return index >= 0 ? process.argv[index + 1] : undefined
}
const databaseArgument = valueAfter('--database')
const manifestPath = valueAfter('--manifest')
const reportPath = valueAfter('--report')
const providerEnvelopePath = valueAfter('--provider-envelope')
if (!databaseArgument || !manifestPath || !reportPath || !providerEnvelopePath) {
  console.error('usage: fsi5c-apply-qfq-bridge.ts --database <db> --manifest <manifest.json> --report <report.json> --provider-envelope <baostock-envelope.json> [--production] [--validate-only]')
  process.exit(2)
}

const databasePath = realpathSync(resolve(databaseArgument))
const productionPath = realpathSync(resolve(dirname(fileURLToPath(import.meta.url)), '../prisma/dev.db'))
const productionFlag = process.argv.includes('--production')
const validateOnly = process.argv.includes('--validate-only')
const isProduction = databasePath === productionPath
if (productionFlag !== isProduction) throw new Error('fsi5c_production_flag_path_mismatch')
const manifest = JSON.parse(readFileSync(resolve(manifestPath), 'utf8')) as ManifestItem[]
const report = JSON.parse(readFileSync(resolve(reportPath), 'utf8')) as any
const providerEnvelope = JSON.parse(readFileSync(resolve(providerEnvelopePath), 'utf8')) as any
const aggregate = createHash('sha256').update(JSON.stringify(manifest)).digest('hex')
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const universe = JSON.parse(readFileSync(resolve(dirname(fileURLToPath(import.meta.url)), '../config/asset-strategies/arc1-frozen-universe.json'), 'utf8')) as any

if (report.status !== 'ready_for_production_authorization'
  || report.productionEquivalentReplay?.passed !== true
  || aggregate !== report.manifestAggregateSha256
  || providerEnvelope.provider !== 'baostock'
  || sha256(JSON.stringify(providerEnvelope)) !== report.providerEnvelopeSha256) {
  throw new Error('fsi5c_manifest_or_replay_evidence_invalid')
}
if (manifest.some((item) => item.op !== 'insert' || item.beforeHash !== null)) {
  throw new Error('fsi5c_manifest_is_not_insert_only')
}
const reusedSymbols = Array.isArray(report.reusedSymbols) ? report.reusedSymbols : []
const reusedRows = Array.isArray(report.reusedRows) ? report.reusedRows : []
const manifestSymbols = manifest.map((item) => item.row?.symbol)
const complete = (row: ManifestItem['row']) => row
  && [row.open, row.high, row.low, row.close, row.volume].every(Number.isFinite)
  && row.open > 0 && row.high > 0 && row.low > 0 && row.close > 0 && row.volume >= 0
  && row.low <= Math.min(row.open, row.close) && row.high >= Math.max(row.open, row.close)
const uniqueKeys = new Set(manifest.map((item) => item.key))
const verifiedSymbols = [...manifestSymbols, ...reusedSymbols].sort()
const expectedSymbols = [...universe.universe.symbols].sort()
const replay = report.productionEquivalentReplay
const permissionKeys = [
  'liveStrategyActivated', 'formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder',
  'orderCreateAllowed', 'createsOrder', 'createsTrade', 'tradeWorkflowCalled',
]
const replaySideValid = (side: any) => side
  && side.stage === 'partial' && side.fsi1Status === 'completed' && side.fsi1Canonical === true
  && side.fsi2Status === null
  && side.cycleBlockedReasons?.includes('fsi2_blocked')
  && side.cycleBlockedReasons?.includes('formal_tradeability_missing_on_order_path_3')
  && side.decisionInputHash && side.decisionInputHash === side.recomputedDecisionInputHash
  && side.resultHash && side.observedUniverseCount === expectedSymbols.length
  && side.unavailableSymbolCount === 0 && side.navCount === 0
  && side.executionCount === 0 && side.portfolioCount === 0
  && side.protectedStateUnchanged === true
  && permissionKeys.every((key) => side.permissionState?.[key] === false)
if (report.targetDate !== manifest[0]?.row.tradeDate
  || report.signalVersion !== universe.signalBasis.dataVersion
  || report.expectedSymbols !== expectedSymbols.length
  || report.insertCount !== manifest.length
  || report.reusedCount !== reusedSymbols.length
  || reusedRows.length !== reusedSymbols.length
  || reusedRows.some((row: any, index: number) => row.symbol !== [...reusedSymbols].sort()[index]
    || row.tradeDate !== report.targetDate || !/^[a-f0-9]{64}$/.test(row.afterHash)
    || row.providerEnvelopeSha256 !== sha256(JSON.stringify(providerEnvelope.symbols?.[row.symbol])))
  || report.verifiedCount !== expectedSymbols.length
  || !Array.isArray(report.blocked) || report.blocked.length !== 0
  || uniqueKeys.size !== manifest.length
  || JSON.stringify(verifiedSymbols) !== JSON.stringify(expectedSymbols)
  || !replaySideValid(replay?.candidate) || !replaySideValid(replay?.replay)
  || replay.candidate.pid === replay.replay.pid
  || replay.candidate.dbIno === replay.replay.dbIno
  || replay.candidate.decisionInputHash !== replay.replay.decisionInputHash
  || replay.candidate.resultHash !== replay.replay.resultHash) {
  throw new Error('fsi5c_manifest_or_replay_contract_invalid')
}
for (const item of manifest) {
  const { row, sourceEvidence } = item
  const expectedKey = `${row.symbol}|${row.tradeDate}|qfq|${report.signalVersion}`
  const sourceValid = sourceEvidence?.provider === 'baostock'
    && ['no_adjustment_event_raw_bridge', 'adjustment_event_identity', 'adjustment_event_additive', 'adjustment_event_multiplicative'].includes(sourceEvidence.method)
    && /^[a-f0-9]{64}$/.test(sourceEvidence.providerEnvelopeSha256)
    && [1, 100].includes(sourceEvidence.volumeScale)
    && sourceEvidence.volumeAnchorCount === 60
    && Array.isArray(sourceEvidence.adjustmentEvents)
    && sourceEvidence.providerEnvelopeSha256 === sha256(JSON.stringify(providerEnvelope.symbols?.[row.symbol]))
    && JSON.stringify(sourceEvidence.adjustmentEvents) === JSON.stringify(providerEnvelope.symbols?.[row.symbol]?.adjustmentEvents)
    && (sourceEvidence.method !== 'no_adjustment_event_raw_bridge' || sourceEvidence.adjustmentEvents.length === 0)
    && (sourceEvidence.method === 'no_adjustment_event_raw_bridge'
      ? sourceEvidence.continuity === null
      : sourceEvidence.continuity?.passed === true && `adjustment_event_${sourceEvidence.continuity.model}` === sourceEvidence.method)
  if (item.key !== expectedKey || !complete(row) || economicRowHash({ symbol: row.symbol, tradeDate: row.tradeDate, ...row }) !== item.afterHash || !sourceValid) {
    throw new Error(`fsi5c_manifest_row_invalid:${row?.symbol || 'unknown'}`)
  }
}

let lock: Awaited<ReturnType<typeof acquireSqliteWriterLock>> | null = null
const db = validateOnly ? new DatabaseSync(databasePath, { readOnly: true }) : new DatabaseSync(databasePath)
try {
  if (!validateOnly) lock = await acquireSqliteWriterLock(databasePath)
  if (validateOnly) {
    const existingStatement = db.prepare(`
      SELECT openPrice AS open, highPrice AS high, lowPrice AS low, closePrice AS close, volume
      FROM MarketBarCanonical
      WHERE symbol = ? AND market = 'CN' AND tradeDate = ? AND adjustType = 'qfq' AND dataVersion = ?
    `)
    let missing = 0
    let matching = 0
    const drift: string[] = []
    for (const item of manifest) {
      const row = item.row
      const tradeDate = new Date(`${row.tradeDate}T00:00:00.000Z`).getTime()
      const existing = existingStatement.get(row.symbol, tradeDate, report.signalVersion) as any
      if (!existing) missing += 1
      else if (economicRowHash({ symbol: row.symbol, tradeDate: row.tradeDate, ...existing }) === item.afterHash) matching += 1
      else drift.push(row.symbol)
    }
    for (const reusedRow of reusedRows) {
      const existing = existingStatement.get(reusedRow.symbol, new Date(`${reusedRow.tradeDate}T00:00:00.000Z`).getTime(), report.signalVersion) as any
      if (!existing || economicRowHash({ symbol: reusedRow.symbol, tradeDate: reusedRow.tradeDate, ...existing }) !== reusedRow.afterHash) {
        drift.push(reusedRow.symbol)
      } else {
        matching += 1
      }
    }
    console.log(JSON.stringify({
      status: drift.length === 0 ? 'ready_to_apply' : 'blocked_existing_row_drift',
      databasePath, isProduction, missing, matching, drift,
      manifestAggregateSha256: aggregate,
    }))
    if (drift.length > 0) process.exitCode = 3
  } else {
    db.exec('BEGIN IMMEDIATE')
    let inserted = 0
    let reused = 0
    try {
    const existingStatement = db.prepare(`
      SELECT openPrice AS open, highPrice AS high, lowPrice AS low, closePrice AS close, volume
      FROM MarketBarCanonical
      WHERE symbol = ? AND market = 'CN' AND tradeDate = ? AND adjustType = 'qfq' AND dataVersion = ?
    `)
    const insert = db.prepare(`
      INSERT INTO MarketBarCanonical (
        id, symbol, market, timeframe, tradeDate, adjustType,
        openPrice, highPrice, lowPrice, closePrice, volume,
        primaryProvider, sourceRefsJson, consensusScore, confidence,
        validationStatus, dataVersion, qualityFlagsJson, updatedAt, createdAt
      ) VALUES (?, ?, 'CN', '1d', ?, 'qfq', ?, ?, ?, ?, ?, ?, ?, 1, 1, 'valid', ?, ?, ?, ?)
    `)
    for (const reusedRow of reusedRows) {
      const existing = existingStatement.get(reusedRow.symbol, new Date(`${reusedRow.tradeDate}T00:00:00.000Z`).getTime(), report.signalVersion) as any
      if (!existing || economicRowHash({ symbol: reusedRow.symbol, tradeDate: reusedRow.tradeDate, ...existing }) !== reusedRow.afterHash) {
        throw new Error(`fsi5c_existing_row_drift:${reusedRow.symbol}`)
      }
      reused += 1
    }
    for (const item of manifest) {
      const row = item.row
      const tradeDate = new Date(`${row.tradeDate}T00:00:00.000Z`).getTime()
      const existing = existingStatement.get(row.symbol, tradeDate, report.signalVersion) as any
      if (existing) {
        const observed = economicRowHash({ symbol: row.symbol, tradeDate: row.tradeDate, ...existing })
        if (observed !== item.afterHash) throw new Error(`fsi5c_existing_row_drift:${row.symbol}`)
        reused += 1
        continue
      }
      const now = Date.now()
      insert.run(
        randomUUID(), row.symbol, tradeDate, row.open, row.high, row.low, row.close, row.volume,
        `fsi5c_${item.sourceEvidence.method}`, JSON.stringify([item.sourceEvidence]), report.signalVersion,
        JSON.stringify(['fsi5c_qfq_bridge', item.sourceEvidence.method]), now, now,
      )
      inserted += 1
    }
      db.exec('COMMIT')
      console.log(JSON.stringify({ status: inserted === 0 ? 'already_applied' : 'applied', databasePath, isProduction, inserted, reused, manifestAggregateSha256: aggregate }))
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }
} finally {
  db.close()
  await lock?.release()
}
