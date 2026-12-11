/**
 * Build an INSERT-only qfq bridge plan for one post-freeze session. This script is read-only:
 * it retains the bounded provider envelope and emits a manifest, but never applies it.
 */
import { execFileSync } from 'node:child_process'
import { createHash, randomUUID } from 'node:crypto'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { convertTargetBar, economicRowHash, resolveContinuity, type OhlcvBar } from './fsi4c/c4ForwardContinuity.js'

const backend = resolve(process.cwd())
const databasePath = join(backend, 'prisma/dev.db')
const config = JSON.parse(readFileSync(join(backend, 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8'))
const calendar = JSON.parse(readFileSync(join(backend, 'config/asset-strategies/arc1-frozen-calendar.json'), 'utf8'))
const symbols: string[] = config.universe.symbols
const signalVersion: string = config.signalBasis.dataVersion
// The target date is MANDATORY. A bridge that silently defaults to a past session is how a
// delayed reconstruction becomes indistinguishable from a fresh catch-up, so there is no
// default date at all: the caller states which session this bridge is for.
const targetArgument = process.argv.find((value) => value.startsWith('--target='))?.slice(9)
if (!targetArgument || !/^\d{4}-\d{2}-\d{2}$/.test(targetArgument)) {
  console.error('usage: verify-fsi5c-qfq-bridge.ts --target=YYYY-MM-DD [--provider-envelope=<file>] [--output-dir=<dir>] [--replay]')
  console.error('--target is mandatory: this bridge has no default date.')
  process.exit(2)
}
const targetDate = targetArgument
const replayRequested = process.argv.includes('--replay')
const providerEnvelopePath = process.argv.find((value) => value.startsWith('--provider-envelope='))?.slice(20)
const outputDir = process.argv.find((value) => value.startsWith('--output-dir='))?.slice(13)
  || mkdtempSync(join(tmpdir(), 'fsi5c-qfq-bridge-'))
mkdirSync(outputDir, { recursive: true })

const db = new DatabaseSync(databasePath, { readOnly: true })
const dateMs = (value: string) => new Date(`${value}T00:00:00.000Z`).getTime()
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex')
const complete = (bar: OhlcvBar | undefined) => Boolean(bar
  && [bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)
  && bar.open > 0 && bar.high > 0 && bar.low > 0 && bar.close > 0 && bar.volume >= 0
  && bar.low <= Math.min(bar.open, bar.close) && bar.high >= Math.max(bar.open, bar.close))
const samePrices = (left: OhlcvBar, right: OhlcvBar) =>
  [left.open - right.open, left.high - right.high, left.low - right.low, left.close - right.close]
    .every((value) => Math.abs(value) <= 0.005000001)
const sameBar = (left: OhlcvBar, right: OhlcvBar) => samePrices(left, right) && left.volume === right.volume

const previous = db.prepare(`
  SELECT MAX(tradeDate) AS tradeDate
  FROM MarketBarCanonical
  WHERE symbol = '000300.SH' AND dataVersion = 'benchmark.price_index.v1' AND tradeDate < ?
`).get(dateMs(targetDate)) as { tradeDate: number | null }
if (!previous.tradeDate) throw new Error(`no_previous_benchmark_session_before:${targetDate}`)
const previousDate = new Date(previous.tradeDate).toISOString().slice(0, 10)
const startDate = new Date(dateMs(targetDate) - 220 * 86400_000).toISOString().slice(0, 10)

const providerLine = providerEnvelopePath
  ? readFileSync(resolve(providerEnvelopePath), 'utf8')
  : (execFileSync('python3', [
      join(backend, 'scripts/providers/baostock_qfq_bridge.py'),
      '--symbols', symbols.join(','), '--start', startDate, '--previous', previousDate, '--target', targetDate,
    ], { cwd: backend, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }).trim().split('\n').at(-1) || '{}')
const provider = JSON.parse(providerLine) as { provider: string; retrievedAt?: string; symbols: Record<string, { raw?: OhlcvBar[]; qfq?: OhlcvBar[]; adjustmentEvents?: unknown[]; error?: string }> }
writeFileSync(join(outputDir, 'baostock-envelope.json'), `${JSON.stringify(provider, null, 1)}\n`)

const readBar = (symbol: string, date: string, basis: 'none' | 'qfq', dataVersion: string): OhlcvBar | undefined => {
  const row = db.prepare(`
    SELECT openPrice AS open, highPrice AS high, lowPrice AS low, closePrice AS close, volume
    FROM MarketBarCanonical
    WHERE symbol = ? AND market = 'CN' AND adjustType = ? AND dataVersion = ? AND tradeDate = ?
  `).get(symbol, basis, dataVersion, dateMs(date)) as Omit<OhlcvBar, 'date'> | undefined
  return row ? { date, ...row } : undefined
}

const manifest: Array<Record<string, unknown>> = []
const blocked: Array<{ symbol: string; reason: string }> = []
const reused: string[] = []
const reusedRows: Array<{ symbol: string; tradeDate: string; afterHash: string; providerEnvelopeSha256: string }> = []
const methods: Record<string, number> = {}

for (const symbol of symbols) {
  const envelope = provider.symbols[symbol]
  if (!envelope || envelope.error) {
    blocked.push({ symbol, reason: envelope?.error || 'provider_symbol_missing' })
    continue
  }
  const providerRaw = envelope.raw?.find((bar) => bar.date === targetDate)
  const providerQfq = envelope.qfq?.find((bar) => bar.date === targetDate)
  const previousRaw = readBar(symbol, previousDate, 'none', 'canonical.v1')
  const previousQfq = readBar(symbol, previousDate, 'qfq', signalVersion)
  const targetRaw = readBar(symbol, targetDate, 'none', 'canonical.v1')
  if (![providerRaw, providerQfq, previousRaw, previousQfq, targetRaw].every(complete)) {
    blocked.push({ symbol, reason: 'required_ohlcv_missing' })
    continue
  }
  if (!sameBar(providerRaw!, providerQfq!) || !sameBar(providerRaw!, targetRaw!)) {
    blocked.push({ symbol, reason: 'target_raw_qfq_or_cross_provider_mismatch' })
    continue
  }

  const volumeAnchors = db.prepare(`
    SELECT tradeDate, volume FROM MarketBarCanonical
    WHERE symbol = ? AND market = 'CN' AND adjustType = 'qfq' AND dataVersion = ? AND tradeDate <= ?
    ORDER BY tradeDate DESC LIMIT 60
  `).all(symbol, signalVersion, dateMs(calendar.researchFreezeDate)) as Array<{ tradeDate: number; volume: number }>
  const providerQfqByDate = new Map(envelope.qfq!.map((bar) => [bar.date, bar]))
  const volumeScales = [1, 100].filter((scale) => volumeAnchors.length === 60 && volumeAnchors.every((anchor) => {
    const providerBar = providerQfqByDate.get(new Date(anchor.tradeDate).toISOString().slice(0, 10))
    return providerBar && Math.abs(Math.round(providerBar.volume / scale) - anchor.volume) <= 1
  }))
  if (volumeScales.length !== 1) {
    blocked.push({ symbol, reason: 'volume_unit_mapping_unproved_on_60_anchors' })
    continue
  }
  const volumeScale = volumeScales[0]!
  const normalizedVolume = Math.round(providerQfq!.volume / volumeScale)

  let target: OhlcvBar
  let method: string
  let continuity: unknown = null
  if ((envelope.adjustmentEvents || []).length === 0) {
    if (!sameBar(previousRaw!, previousQfq!)) {
      blocked.push({ symbol, reason: 'previous_session_raw_qfq_mismatch_without_adjustment_event' })
      continue
    }
    target = { ...targetRaw!, volume: normalizedVolume }
    method = 'no_adjustment_event_raw_bridge'
  } else {
    const frozenRows = db.prepare(`
      SELECT tradeDate, closePrice FROM MarketBarCanonical
      WHERE symbol = ? AND market = 'CN' AND adjustType = 'qfq' AND dataVersion = ? AND tradeDate <= ?
      ORDER BY tradeDate
    `).all(symbol, signalVersion, dateMs(calendar.researchFreezeDate)) as Array<{ tradeDate: number; closePrice: number }>
    const verdict = resolveContinuity({
      symbol,
      evidence: {
        provider: provider.provider,
        adapter: 'baostock_qfq_bridge.py',
        request: { symbol, days: envelope.qfq!.length },
        retrievedAt: provider.retrievedAt || 'legacy-envelope-without-retrieved-at',
        rawResponseSha256: sha256(JSON.stringify(envelope)),
        rawResponseFile: 'baostock-envelope.json',
        bars: envelope.qfq!,
      },
      frozenByDate: new Map(frozenRows.map((row) => [new Date(row.tradeDate).toISOString().slice(0, 10), row.closePrice])),
      freezeDate: calendar.researchFreezeDate,
      targetDate,
    })
    if (!verdict.passed) {
      blocked.push({ symbol, reason: verdict.reason || 'continuity_unproved' })
      continue
    }
    target = { ...convertTargetBar(verdict, providerQfq!), volume: normalizedVolume }
    method = `adjustment_event_${verdict.model}`
    continuity = verdict
  }

  methods[method] = (methods[method] || 0) + 1
  const existing = readBar(symbol, targetDate, 'qfq', signalVersion)
  if (existing) {
    if (!sameBar(existing, target)) blocked.push({ symbol, reason: 'existing_target_qfq_drift' })
    else {
      reused.push(symbol)
      reusedRows.push({
        symbol,
        tradeDate: targetDate,
        afterHash: economicRowHash({ symbol, tradeDate: targetDate, ...target }),
        providerEnvelopeSha256: sha256(JSON.stringify(envelope)),
      })
    }
    continue
  }
  const economic = { symbol, tradeDate: targetDate, ...target }
  manifest.push({
    key: `${symbol}|${targetDate}|qfq|${signalVersion}`,
    op: 'insert',
    beforeHash: null,
    afterHash: economicRowHash(economic),
    row: economic,
    sourceEvidence: {
      provider: provider.provider,
      method,
      previousDate,
      providerEnvelopeSha256: sha256(JSON.stringify(envelope)),
      adjustmentEvents: envelope.adjustmentEvents,
      volumeScale,
      volumeAnchorCount: volumeAnchors.length,
      continuity,
    },
  })
}
db.close()

manifest.sort((left, right) => String(left.key).localeCompare(String(right.key)))
const manifestAggregateSha256 = sha256(JSON.stringify(manifest))
const report: Record<string, unknown> = {
  status: blocked.length === 0 && manifest.length + reused.length === symbols.length ? 'ready_for_isolated_replay' : 'blocked_external_data',
  targetDate,
  previousDate,
  signalVersion,
  expectedSymbols: symbols.length,
  insertCount: manifest.length,
  reusedCount: reused.length,
  reusedSymbols: [...reused].sort(),
  reusedRows: reusedRows.sort((left, right) => left.symbol.localeCompare(right.symbol)),
  verifiedCount: manifest.length + reused.length,
  blocked,
  methods,
  providerEnvelopeSha256: sha256(JSON.stringify(provider)),
  manifestAggregateSha256,
  outputDir,
  productionWrites: 0,
}

if (replayRequested && blocked.length === 0) {
  const replayDir = mkdtempSync(join(tmpdir(), 'fsi5c-qfq-replay-'))
  const baseline = join(replayDir, 'baseline.db')
  const databases = [join(replayDir, 'candidate.db'), join(replayDir, 'replay.db')]
  const outputs: Array<Record<string, any>> = []
  execFileSync('sqlite3', [`file:${databasePath}?mode=ro`, `.backup '${baseline.replaceAll("'", "''")}'`])
  for (const isolated of databases) {
    copyFileSync(baseline, isolated)
    const target = new DatabaseSync(isolated)
    const insert = target.prepare(`
      INSERT INTO MarketBarCanonical (
        id, symbol, market, timeframe, tradeDate, adjustType,
        openPrice, highPrice, lowPrice, closePrice, volume,
        primaryProvider, sourceRefsJson, consensusScore, confidence,
        validationStatus, dataVersion, qualityFlagsJson, updatedAt, createdAt
      ) VALUES (?, ?, 'CN', '1d', ?, 'qfq', ?, ?, ?, ?, ?, ?, ?, 1, 1, 'valid', ?, ?, ?, ?)
    `)
    target.exec('BEGIN IMMEDIATE')
    try {
      for (const item of manifest as Array<any>) {
        const row = item.row
        const now = Date.now()
        insert.run(
          randomUUID(), row.symbol, dateMs(row.tradeDate), row.open, row.high, row.low, row.close, row.volume,
          `fsi5c_${item.sourceEvidence.method}`, JSON.stringify([item.sourceEvidence]), signalVersion,
          JSON.stringify(['fsi5c_qfq_bridge', item.sourceEvidence.method]), now, now,
        )
      }
      target.exec('COMMIT')
    } catch (error) {
      target.exec('ROLLBACK')
      throw error
    } finally {
      target.close()
    }

    const stdout = execFileSync(process.execPath, [
      '--max-old-space-size=6144', join(backend, 'node_modules/tsx/dist/cli.mjs'),
      join(backend, 'scripts/fsi4c/runInOwnDatabase.ts'), isolated, targetDate,
      JSON.stringify({ userId: 'default', accountKey: '同花顺', basketId: '核心仓' }),
    ], { cwd: backend, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
    const marker = stdout.split('\n').find((line) => line.startsWith('__FSI4C_CHILD__'))
    if (!marker) throw new Error(`isolated_replay_child_output_missing:${isolated}`)
    outputs.push(JSON.parse(marker.slice('__FSI4C_CHILD__'.length)))
  }
  const [candidate, replay] = outputs
  const permissionKeys = [
    'liveStrategyActivated', 'formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder',
    'orderCreateAllowed', 'createsOrder', 'createsTrade', 'tradeWorkflowCalled',
  ]
  const permissionsFalse = (value: Record<string, boolean>) => permissionKeys.every((key) => value?.[key] === false)
  const expectedFsi2Block = (value: Record<string, any>) => value.stage === 'partial'
    && value.fsi2Status === null
    && value.cycleBlockedReasons?.includes('fsi2_blocked')
    && value.cycleBlockedReasons?.includes('formal_tradeability_missing_on_order_path_3')
  const passed = statSync(databases[0]).ino !== statSync(databases[1]).ino
    && expectedFsi2Block(candidate) && expectedFsi2Block(replay)
    && candidate.fsi1Status === 'completed' && replay.fsi1Status === 'completed'
    && candidate.fsi1Canonical === true && replay.fsi1Canonical === true
    && candidate.decisionInputHash && candidate.decisionInputHash === replay.decisionInputHash
    && candidate.decisionInputHash === candidate.recomputedDecisionInputHash
    && replay.decisionInputHash === replay.recomputedDecisionInputHash
    && candidate.resultHash && candidate.resultHash === replay.resultHash
    && candidate.observedUniverseCount === 100 && replay.observedUniverseCount === 100
    && candidate.unavailableSymbolCount === 0 && replay.unavailableSymbolCount === 0
    && candidate.navCount === 0 && replay.navCount === 0
    && candidate.executionCount === 0 && replay.executionCount === 0
    && candidate.portfolioCount === 0 && replay.portfolioCount === 0
    && candidate.protectedStateUnchanged === true && replay.protectedStateUnchanged === true
    && permissionsFalse(candidate.permissionState) && permissionsFalse(replay.permissionState)
  report.productionEquivalentReplay = { passed, databases, candidate, replay }
  report.status = passed ? 'ready_for_production_authorization' : 'replay_failed'
  if (!passed) process.exitCode = 3
}
writeFileSync(join(outputDir, 'manifest.json'), `${JSON.stringify(manifest, null, 1)}\n`)
writeFileSync(join(outputDir, 'report.json'), `${JSON.stringify(report, null, 1)}\n`)
console.log(JSON.stringify(report, null, 2))
if (blocked.length > 0) process.exitCode = 2
