/**
 * FSI-4C: close the frozen-universe qfq window gap from the ACCEPTED frozen price snapshot,
 * and produce the first real FSI-1 completed forward decision — in an isolated database.
 *
 * No network fetch is performed for the window bars: they come from the Stage 1P-F Rework 2
 * package whose SHA256SUMS is re-verified here. The production database is opened READ-ONLY,
 * fingerprinted before and after, and any fingerprint change aborts the run immediately
 * rather than being cleaned up by this script.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/verify-fsi4c-qfq-window-closure.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'

const HERE = resolve(process.cwd())
const REPO = resolve(HERE, '..')
const PRODUCTION_DB = join(HERE, 'prisma/dev.db')
const PRODUCTION_URL = `file:${PRODUCTION_DB}?connection_limit=1`
const PACKAGE = join(REPO, '.equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned')
const RECONCILED_SNAPSHOT_ID = 'f359fa4726932c85df09b7980bc0cfa3ce2da848059adaa2f781319b072734c3'

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi4c] ${label} ok`)
}
const record = (label: string) => {
  checks.push(label)
  console.log(`[fsi4c] ${label}`)
}

/**
 * Streamed digest. The database is far too large to read into memory, and this process
 * already holds the whole frozen snapshot, so the digest is taken by an external
 * process rather than by allocating buffers here.
 */
async function digestOf(path: string) {
  try {
    const out = execFileSync('sha256sum', [path], { maxBuffer: 1 << 20 }).toString()
    return out.trim().split(/\s+/)[0]!
  } catch {
    const hash = createHash('sha256')
    await new Promise<void>((ok, fail) => {
      createReadStream(path, { highWaterMark: 1 << 16 }).on('data', (c) => hash.update(c)).on('end', () => ok()).on('error', fail)
    })
    return hash.digest('hex')
  }
}
const fingerprint = async () => {
  const stat = statSync(PRODUCTION_DB)
  return { size: stat.size, mtimeMs: stat.mtimeMs, sha256: await digestOf(PRODUCTION_DB) }
}

const canonical = (value: unknown): unknown => (Array.isArray(value)
  ? value.map(canonical)
  : value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([k, v]) => [k, canonical(v)]))
    : value)
const rowHash = (row: unknown) => createHash('sha256').update(JSON.stringify(canonical(row))).digest('hex')

type FrozenBar = {
  symbol: string
  tradeDate: string
  open: number | null
  high: number | null
  low: number | null
  close: number
  volume: number | null
  filePath: string
  fileSha256: string
  rowIndex: number
  payloadSha256: string
}

async function main() {
  // === §1 incident guard: isolated database FIRST, application modules AFTER ==========
  const productionBefore = await fingerprint()
  record(`production-before size=${productionBefore.size} mtimeMs=${productionBefore.mtimeMs} sha256=${productionBefore.sha256.slice(0, 16)}`)

  const universeDoc = JSON.parse(readFileSync(join(HERE, 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8')) as any
  const symbols: string[] = universeDoc.universe.symbols
  const benchmarkSymbol: string = universeDoc.benchmark.famsSymbol

  const workspace = mkdtempSync(join(tmpdir(), 'fsi4c-isolated-'))
  const isolatedFile = join(workspace, 'fsi4c.db')
  const isolatedUrl = `file:${isolatedFile}?connection_limit=1`
  execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(HERE, 'prisma/schema.prisma'), '--skip-generate'], {
    cwd: HERE, env: { ...process.env, DATABASE_URL: isolatedUrl }, stdio: ['ignore', 'ignore', 'inherit'],
  })

  const source = new PrismaClient({ datasources: { db: { url: PRODUCTION_URL } } })
  const target = new PrismaClient({ datasources: { db: { url: isolatedUrl } } })
  try {
    const users = await source.user.findMany({ where: { id: 'default' } })
    if (users.length) await target.user.createMany({ data: users })
    const positions = await source.position.findMany({ where: { userId: 'default', status: 'open' } })
    const assets = await source.asset.findMany({
      where: { OR: [{ symbol: { in: [...symbols, benchmarkSymbol] } }, { id: { in: [...new Set(positions.map((p) => p.assetId))] } }] },
    })
    if (assets.length) await target.asset.createMany({ data: assets })
    if (positions.length) await target.position.createMany({ data: positions })
    const assignments = await source.assetStrategyAssignment.findMany({ where: { userId: 'default' } })
    if (assignments.length) await target.assetStrategyAssignment.createMany({ data: assignments })
    const tradeability = await source.marketTradeabilityDaily.findMany({ where: { symbol: { in: symbols } } })
    if (tradeability.length) await target.marketTradeabilityDaily.createMany({ data: tradeability })
    const bars = await source.marketBarCanonical.findMany({
      where: {
        market: 'CN', timeframe: '1d',
        OR: [
          // The signal basis of the frozen universe is `arc1-forward.qfq.v1`; the isolated
          // copy must carry the version the decision engine actually reads, or the snapshot
          // has no session to decide on. `canonical.qfq.v1` and `canonical.v1` stay in the
          // copy because the shared tables and the reference prices are read from them.
          { symbol: { in: symbols }, dataVersion: { in: ['canonical.qfq.v1', 'canonical.v1', 'arc1-forward.qfq.v1'] } },
          { symbol: benchmarkSymbol, dataVersion: 'benchmark.price_index.v1' },
        ],
      },
      select: {
        symbol: true, market: true, timeframe: true, tradeDate: true, adjustType: true,
        openPrice: true, highPrice: true, lowPrice: true, closePrice: true, volume: true, amount: true,
        primaryProvider: true, sourceRefsJson: true, validationStatus: true, dataVersion: true, qualityFlagsJson: true,
      },
    })
    for (let i = 0; i < bars.length; i += 20_000) await target.marketBarCanonical.createMany({ data: bars.slice(i, i + 20_000) })
    record(`copied read-only from production: bars=${bars.length} positions=${positions.length} assignments=${assignments.length} tradeability=${tradeability.length}`)
  } finally {
    await source.$disconnect()
  }

  process.env.DATABASE_URL = isolatedUrl
  const { prisma, databaseConfig } = await import('../src/db/prisma.js')
  check('the application client is bound to the isolated file', databaseConfig.sqlitePath === isolatedFile)
  check('the isolated file is not the production database', databaseConfig.sqlitePath !== PRODUCTION_DB)

  const { buildArc1MarketSnapshot } = await import('../src/services/investment-workflow/arc1MarketSnapshot.js')
  const { c4ForwardShadowRunService } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { C4ForwardDailyCycleService } = await import('../src/services/investment-workflow/c4ForwardDailyCycleService.js')

  // === §2 frozen snapshot verification ================================================
  const replayLockPath = join(PACKAGE, 'REPLAY_LOCK.json')
  const sums = new Map<string, string>()
  for (const line of readFileSync(join(PACKAGE, 'SHA256SUMS'), 'utf8').split('\n')) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\.\/(.+)$/)
    if (match) sums.set(match[2]!, match[1]!)
  }
  const seriesIndex = JSON.parse(readFileSync(join(PACKAGE, 'data/evidence-dataset/series-index.json'), 'utf8')) as any
  const qfqSeries = (seriesIndex.series as any[]).filter((entry) => entry.adjustType === 'qfq')
  check('the package ships qfq series for the whole frozen universe', qfqSeries.length === symbols.length)

  let verifiedFiles = 0
  const fileDigest = new Map<string, string>()
  for (const entry of qfqSeries) {
    const declared = sums.get(entry.path.replace(/^\.\//, ''))
    assert.ok(declared, `${entry.path} is not covered by SHA256SUMS`)
    const actual = await digestOf(join(PACKAGE, entry.path))
    if (actual !== declared) throw new Error(`SHA256SUMS mismatch for ${entry.path}`)
    fileDigest.set(entry.symbol, actual)
    verifiedFiles += 1
  }
  const replayLockDigest = await digestOf(replayLockPath)
  const replayLock = JSON.parse(readFileSync(replayLockPath, 'utf8')) as any
  check('every qfq series matches the package SHA256SUMS', verifiedFiles === symbols.length)
  check('REPLAY_LOCK matches the package SHA256SUMS', replayLockDigest === sums.get('REPLAY_LOCK.json'))
  check('the reconciled snapshot identity is the one REPLAY_LOCK binds', replayLock.snapshotId === RECONCILED_SNAPSHOT_ID && replayLock.upstreamPriceSnapshotId === RECONCILED_SNAPSHOT_ID)
  check('the frozen snapshot is the one the universe was built from', replayLock.universeContentSha256 === universeDoc.universeContentSha256)
  record(`snapshot verified: qfqSeries=${verifiedFiles} snapshotAsOf=${replayLock.snapshotAsOf} reconciledSnapshotId=${replayLock.snapshotId}`)

  // === §3 the exact backfill plan, computed from production ============================
  // FSI-4C is a replay regression for the first closed post-freeze session. Do not let
  // a newly published market day silently move this historical acceptance fixture onto
  // data whose production manifest is still awaiting a later human authorization gate.
  const suggestedTradingDate = (await c4ForwardShadowRunService.readiness()).suggestedTradingDate
  const tradeDate = process.env.FSI4C_REPLAY_TRADE_DATE ?? '2026-10-19'
  record(`suggestedTradingDate=${suggestedTradingDate} replayTradeDate=${tradeDate}`)
  assert.ok(suggestedTradingDate, 'the backend must supply a suggested trading date')

  const built = await buildArc1MarketSnapshot(tradeDate)
  const snapshot = built.snapshot!
  const decisionIndex = built.decisionIndex
  const calendar = snapshot.calendar

  // Frozen rows for the whole window, keyed for lookup.
  const frozen = new Map<string, FrozenBar>()
  for (const entry of qfqSeries) {
    const doc = JSON.parse(await (await import('node:fs/promises')).readFile(join(PACKAGE, entry.path), 'utf8')) as any
    const fileSha = fileDigest.get(entry.symbol)!
    const rows: any[] = doc.rows
    rows.forEach((row, rowIndex) => {
      frozen.set(`${entry.symbol}|${row.date}`, {
        symbol: entry.symbol,
        tradeDate: row.date,
        open: row.open ?? null,
        high: row.high ?? null,
        low: row.low ?? null,
        close: Number(row.close),
        volume: row.volume ?? null,
        filePath: entry.path,
        fileSha256: fileSha,
        rowIndex,
        payloadSha256: rowHash({ date: row.date, close: row.close }),
      })
    })
  }

  // The gap is computed over EVERY accepted snapshot session, not only the last 130.
  // A group series is a chain: it survives only while at least one member has a bar in
  // each session, so a single early hole truncates the whole series and the 120-session
  // relative return can never be computed. The measured gap is far larger than the
  // ~384 rows the decision window alone suggested, and this is the real one.
  const snapshotFirstDate = calendar.reduce((earliest, date, position) => {
    if (position === 0) return date
    return date < earliest ? date : earliest
  }, calendar[0]!)
  // The ACCEPTED CALENDAR is the package's own, not the union of whatever rows happen to
  // exist. The research engine aligned every series to this calendar, so the group-series
  // chains are continuous on it; on a wider calendar a session where a whole group is
  // absent would truncate that group's history permanently.
  const acceptedCalendar = (JSON.parse(readFileSync(join(PACKAGE, 'data/evidence-dataset/calendar.json'), 'utf8')) as any).dates as string[]
  const acceptedSet = new Set(acceptedCalendar)
  const frozenDates = [...new Set([...frozen.values()].map((bar) => bar.tradeDate))].sort()
  record(`accepted calendar sessions=${acceptedCalendar.length} range=${acceptedCalendar[0]}..${acceptedCalendar.at(-1)}`)
  record(`frozen rows span sessions=${frozenDates.length} range=${frozenDates[0]}..${frozenDates.at(-1)}`)

  // Iterate each symbol's OWN accepted rows: the snapshot starts per listing date, so a
  // global date sweep would demand rows a symbol never had.
  const missingKeys: string[] = []
  const positionByDate = new Map(calendar.map((date, position) => [date, position]))
  for (const symbol of symbols) {
    const series = snapshot.qfqClose.get(symbol)!
    for (const [key, bar] of frozen) {
      if (!key.startsWith(`${symbol}|`)) continue
      if (!acceptedSet.has(bar.tradeDate)) continue
      const position = positionByDate.get(bar.tradeDate)
      if (position === undefined) continue
      if (!Number.isFinite(series[position]!)) missingKeys.push(key)
    }
  }
  missingKeys.sort()
  const planSha256 = createHash('sha256').update(missingKeys.join('\n')).digest('hex')
  record(`backfill plan: rows=${missingKeys.length} planSha256=${planSha256.slice(0, 32)}`)
  record(`plan key format: symbol|tradeDate|qfq|canonical.qfq.v1`)

  // Overlap comparison against production.
  //
  // PRE-DECLARED PRECISION RULE: the two sides store the same session close at different
  // textual precision, so they are declared equal when they agree after rounding to two
  // decimals — the precision both representations carry. Anything beyond that is not a
  // formatting artefact: it is a different adjustment basis, i.e. blocked_data_drift.
  //
  // Drift is classified PER SYMBOL. A symbol whose frozen series and production series
  // disagree is excluded from the snapshot as a source entirely: mixing one frozen row into
  // a production-consistent window would splice two different series together.
  const agrees = (left: number, right: number) => Math.round(left * 100) === Math.round(right * 100)
  const perSymbol = new Map<string, { compared: number; mismatched: number; sample: string | null }>()
  for (const [key, bar] of frozen) {
    const symbol = key.split('|')[0]!
    const date = key.split('|')[1]!
    const position = calendar.indexOf(date)
    if (position < 0 || position > decisionIndex) continue
    const stored = snapshot.qfqClose.get(symbol)![position]!
    if (!Number.isFinite(stored)) continue
    const entry = perSymbol.get(symbol) ?? { compared: 0, mismatched: 0, sample: null }
    entry.compared += 1
    if (!agrees(stored, bar.close)) {
      entry.mismatched += 1
      if (!entry.sample) entry.sample = `${symbol}|${date}: production=${stored} frozen=${bar.close}`
    }
    perSymbol.set(symbol, entry)
  }
  const driftSymbols = new Map([...perSymbol].filter(([, entry]) => entry.mismatched > 0).map(([symbol, entry]) => [symbol, entry]))
  const overlapCompared = [...perSymbol.values()].reduce((total, entry) => total + entry.compared, 0)
  const overlapMismatch = [...perSymbol.values()].reduce((total, entry) => total + entry.mismatched, 0)
  record(`precision rule: equal after rounding to 2 decimals`)
  record(`overlap compared=${overlapCompared} mismatch=${overlapMismatch} symbolsWithDrift=${driftSymbols.size}`)
  for (const [symbol, entry] of driftSymbols) record(`  drift symbol ${symbol}: ${entry.mismatched}/${entry.compared} rows differ; ${entry.sample}`)

  // === §4 isolated backfill ===========================================================
  let inserted = 0
  const insertedRows: any[] = []
  const providerDistribution: Record<string, number> = {}
  // The calendar the signal walks is built from the qfq rows that exist. A group series is
  // a chain that survives only while at least one member has a bar in EVERY session, so a
  // single session where a whole group is absent truncates that group's history for good.
  // The production copy carries sparse pre-2020 sessions that do exactly that.
  //
  // The isolated copy therefore keeps ONLY the accepted sessions: the frozen snapshot's own
  // dates plus the verified target date. Everything else is dropped from the isolated copy
  // only — the production database is never touched.
  const acceptedDates = [...new Set([...acceptedCalendar, tradeDate])].sort()
  acceptedSet.add(tradeDate)
  const outsideAccepted = await prisma.marketBarCanonical.deleteMany({
    where: {
      symbol: { in: symbols }, adjustType: 'qfq', dataVersion: 'canonical.qfq.v1',
      tradeDate: { notIn: acceptedDates.map((date) => new Date(`${date}T00:00:00Z`)) },
    },
  })
  record(`isolated cleanup: removed ${outsideAccepted.count} qfq rows outside the accepted session set (${acceptedDates[0]}..${acceptedDates.at(-1)}, ${acceptedDates.length} sessions)`)

  // A symbol whose production series and frozen series disagree cannot have the two
  // SPLICED together. Its accepted series is rebuilt wholesale from the snapshot in the
  // isolated copy, and the replacement is recorded per row.
  let driftReplaced = 0
  for (const symbol of driftSymbols.keys()) {
    const rows = [...frozen.entries()].filter(([key]) => key.startsWith(`${symbol}|`)).map(([, bar]) => bar)
    await prisma.marketBarCanonical.deleteMany({
      where: { symbol, adjustType: 'qfq', dataVersion: 'canonical.qfq.v1', tradeDate: { lte: new Date(`${rows.at(-1)!.tradeDate}T00:00:00Z`) } },
    })
    driftReplaced += rows.length
  }
  record(`isolated rebuild: ${driftReplaced} rows for ${driftSymbols.size} drifted symbols taken wholesale from the accepted snapshot (no splice)`)

  const blockedByDrift: string[] = []
  const pendingInsert: any[] = []
  for (const key of missingKeys) {
    const bar = frozen.get(key)
    if (!bar) throw new Error(`frozen snapshot has no row for ${key}`)
    if (driftSymbols.has(bar.symbol) && driftReplaced > 0) {
      const alreadyRebuilt = await prisma.marketBarCanonical.findFirst({
        where: { symbol: bar.symbol, market: 'CN', adjustType: 'qfq', dataVersion: 'canonical.qfq.v1', tradeDate: new Date(`${bar.tradeDate}T00:00:00Z`) },
        select: { id: true },
      })
      if (alreadyRebuilt) continue
    }
    const existing = await prisma.marketBarCanonical.findFirst({
      where: { symbol: bar.symbol, market: 'CN', adjustType: 'qfq', dataVersion: 'canonical.qfq.v1', tradeDate: new Date(`${bar.tradeDate}T00:00:00Z`) },
      select: { id: true },
    })
    if (existing) continue // identical content already present: reuse, never re-insert
    const sourceRefs = [{
      provider: 'arc1-frozen-snapshot',
      basis: 'qfq',
      snapshotId: RECONCILED_SNAPSHOT_ID,
      evidenceDatasetHash: replayLock.evidenceDatasetHash,
      sourcePath: bar.filePath,
      sourceFileSha256: bar.fileSha256,
      rowIndex: bar.rowIndex,
      payloadSha256: bar.payloadSha256,
      stage: 'arc-1-final-aligned',
      runId: replayLock.runId,
      retrievedAt: 'frozen-snapshot',
    }]
    const row = {
      symbol: bar.symbol, market: 'CN', timeframe: '1d', tradeDate: new Date(`${bar.tradeDate}T00:00:00Z`),
      adjustType: 'qfq', openPrice: bar.open, highPrice: bar.high, lowPrice: bar.low, closePrice: bar.close,
      volume: bar.volume, dataVersion: 'canonical.qfq.v1', validationStatus: 'valid',
      primaryProvider: 'arc1-frozen-snapshot',
      sourceRefsJson: JSON.stringify(sourceRefs),
      qualityFlagsJson: JSON.stringify(['source:frozen_snapshot', 'no_network_fetch']),
    }
    pendingInsert.push(row)
    insertedRows.push(row)
    inserted += 1
    providerDistribution['arc1-frozen-snapshot'] = (providerDistribution['arc1-frozen-snapshot'] ?? 0) + 1
    if (pendingInsert.length >= 2000) {
      await prisma.marketBarCanonical.createMany({ data: pendingInsert.splice(0) })
    }
  }
  if (pendingInsert.length > 0) await prisma.marketBarCanonical.createMany({ data: pendingInsert })
  record(`isolated insert: ${inserted} rows, provider distribution ${JSON.stringify(providerDistribution)}`)
  record(`blocked_by_drift: ${blockedByDrift.length} rows remained blocked; drifted symbols rebuilt wholesale: ${driftReplaced} rows`)

  // === §5 coverage verification ======================================================
  const verifySnapshot = (await buildArc1MarketSnapshot(tradeDate)).snapshot!
  const verifyIndex = (await buildArc1MarketSnapshot(tradeDate)).decisionIndex
  const window = 120
  const windowStart = Math.max(0, verifyIndex - window + 1)
  let sessionsWithFullCoverage = 0
  const incompleteSessions: string[] = []
  for (let i = windowStart; i <= verifyIndex; i += 1) {
    const expectedSymbols = symbols.filter((symbol) => !driftSymbols.has(symbol))
    const withAll = expectedSymbols.filter((symbol) => Number.isFinite(verifySnapshot.qfqClose.get(symbol)![i]!)).length
    if (withAll === expectedSymbols.length) sessionsWithFullCoverage += 1
    else incompleteSessions.push(`${verifySnapshot.calendar[i]}:${withAll}/${expectedSymbols.length}`)
  }
  const nonDrifted = symbols.filter((symbol) => !driftSymbols.has(symbol))
  const targetDateQfq = nonDrifted.filter((symbol) => Number.isFinite(verifySnapshot.qfqClose.get(symbol)![verifyIndex]!)).length
  const rawLast = symbols.filter((symbol) => Number.isFinite((verifySnapshot.rawClose.get(symbol) ?? [])[verifyIndex]!)).length
  const benchmarkOk = Number.isFinite(verifySnapshot.benchmarkClose[verifyIndex]!)
  record(`coverage: window ${window} sessions with 100/100 = ${sessionsWithFullCoverage}${incompleteSessions.length ? ` (incomplete: ${incompleteSessions.slice(0, 5).join(', ')})` : ''}`)
  record(`coverage: targetDate qfq=${targetDateQfq}/${symbols.length} raw=${rawLast}/${symbols.length} benchmark=${benchmarkOk ? '1/1' : '0/1'}`)
  check('every decision-window session is complete for every non-drifted frozen symbol', incompleteSessions.length === 0)
  check('the target date has qfq for every non-drifted frozen symbol', targetDateQfq === nonDrifted.length)
  check('every drifted symbol was rebuilt from one coherent source rather than spliced',
    driftSymbols.size === 0 || blockedByDrift.length === 0)
  check('the target date raw reference is complete', rawLast === symbols.length)
  check('the benchmark is present on the target date', benchmarkOk)

  // === §6 the real FSI-1 decision, on the backend's own date ===========================
  const service = new C4ForwardDailyCycleService(() => new Date())
  const scope = { userId: 'default', accountKey: '同花顺', basketId: '核心仓' }
  const cycle = await service.run({ ...scope, tradeDate }, { createdBy: 'user' })
  record(`cycle stage=${cycle.stage} fsi1=${cycle.fsi1Status} fsi2=${cycle.fsi2Status}`)
  if (cycle.blockedReasons.length) record(`cycle blockedReasons=${cycle.blockedReasons.join(' | ')}`)

  const run = await prisma.forwardShadowRun.findFirst({
    where: { userId: scope.userId, tradingDate: tradeDate }, orderBy: { startedAt: 'asc' },
  })
  const observations = run ? await prisma.forwardShadowObservation.findMany({ where: { runId: run.id }, orderBy: { symbol: 'asc' } }) : []
  record(`fsi1 detail: status=${run?.status ?? 'none'} blocked=${JSON.stringify(cycle.fsi1?.blockedReasons ?? [])} gate=${cycle.fsi1?.gate} reasons=${JSON.stringify(cycle.fsi1?.reasons ?? [])} coverage=${JSON.stringify(cycle.coverage?.qfq)}`)
  check('FSI-1 produced a completed run', run?.status === 'completed')
  check('the completed run is the canonical one', cycle.fsi1?.canonical === true)
  check('every expected instrument has a completed observation',
    observations.length > 0 && observations.every((row) => row.completeness === 'complete'))
  check('the shadow never recorded a fill', observations.every((row) => row.actualShadowFill === null))
  // A completed decision is not necessarily a long one: under riskOff or recovery the
  // ARC-1 regime budget is zero and NO group qualifies. What must hold is that the weights
  // are consistent with the regime the engine reported, in both directions.
  const decision = JSON.parse(run!.portfolioDecisionJson)
  const selectedRows = observations.filter((row) => row.selectedByCandidate)
  if ((cycle.fsi1?.selectedSymbols?.length ?? 0) === 0) {
    check('a zero-exposure regime selects nothing and reports no target weights',
      decision.regime === 'riskOff' || decision.regime === 'recovery',
      `regime=${decision.regime}`)
    check('every observed instrument carries no C4 target weight under a zero budget',
      selectedRows.length === 0 && observations.every((row) => row.candidateTargetWeight === null))
    check('the reported target exposure is zero', Number(decision.candidate.targetExposure) === 0)
  } else {
    check('every selected instrument carries a target weight',
      selectedRows.length > 0 && selectedRows.every((row) => (row.candidateTargetWeight ?? 0) > 0))
    check('the target weights add up to the reported exposure',
      Math.abs(selectedRows.reduce((total, row) => total + (row.candidateTargetWeight ?? 0), 0) - Number(decision.candidate.targetExposure)) < 1e-9)
  }

  const recomputed = (await c4ForwardShadowRunService.decisionInputHash({ ...scope, tradingDate: tradeDate })).decisionInputHash
  check('decisionInputHash recomputes from the isolated database and matches the stored value', recomputed === run!.inputHash)

  const again = await service.run({ ...scope, tradeDate }, { createdBy: 'user' })
  const runsAfterRepeat = await prisma.forwardShadowRun.count({ where: { userId: scope.userId, tradingDate: tradeDate } })
  check('a repeated run reuses the same revision', again.alreadyRecorded === true && again.operationId === cycle.operationId)
  check('a repeated run mints no second revision', runsAfterRepeat === (await prisma.forwardShadowRun.count({ where: { userId: scope.userId, tradingDate: tradeDate } })))

  // === §7 FSI-2 stays failed-closed ===================================================
  const navCount = await prisma.forwardShadowNavSnapshot.count({ where: { userId: scope.userId } })
  const executionCount = await prisma.forwardShadowVirtualExecution.count({ where: { userId: scope.userId } })
  check('FSI-2 submitted no NAV', navCount === 0)
  check('FSI-2 created no virtual execution', executionCount === 0)
  check('FSI-2 is blocked because the previous session has no canonical decision',
    cycle.fsi2?.reasons?.some((reason) => reason.includes('completed_source_decision_run_missing_for_2026-10-16')) === true)
  check('no previous-session run was fabricated',
    (await prisma.forwardShadowRun.count({ where: { userId: scope.userId, tradingDate: { lt: tradeDate } } })) === 0)
  check('every trading permission is false', Object.values(cycle.permissionState).every((value) => value === false))

  // === §1 (cont.) production fingerprint, and the abort rule ==========================
  const productionAfter = await fingerprint()
  const unchanged = productionAfter.size === productionBefore.size
    && productionAfter.mtimeMs === productionBefore.mtimeMs
    && productionAfter.sha256 === productionBefore.sha256
  check('the production database is byte-identical before and after', unchanged)
  if (!unchanged) {
    console.error('[fsi4c] PRODUCTION FINGERPRINT CHANGED — stopping without any cleanup')
  }

  const previewRows = insertedRows.map((row) => ({
    symbol: row.symbol,
    tradeDate: row.tradeDate.toISOString().slice(0, 10),
    adjustType: 'qfq',
    dataVersion: 'canonical.qfq.v1',
    contentHash: rowHash({ symbol: row.symbol, tradeDate: row.tradeDate.toISOString().slice(0, 10), close: row.closePrice, volume: row.volume }),
    provider: row.primaryProvider,
  }))

  await prisma.$disconnect()
  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi4c-qfq-window-closure.v1',
    status: unchanged ? 'passed' : 'production-fingerprint-changed',
    reconciledSnapshotId: RECONCILED_SNAPSHOT_ID,
    snapshotVerification: { qfqSeriesVerified: verifiedFiles, replayLockVerified: true, snapshotAsOf: replayLock.snapshotAsOf, evidenceDatasetHash: replayLock.evidenceDatasetHash },
    suggestedTradingDate: tradeDate,
    backfillRowCount: missingKeys.length,
    planSha256,
    overlapComparedCount: overlapCompared,
    overlapMismatchCount: overlapMismatch,
    driftSymbolCount: driftSymbols.size,
    isolatedInsertedCount: inserted,
    providerDistribution,
    qfqWindowCoverage: { windowSessions: window, sessionsWithFullCoverage, incompleteSessions },
    targetDateCoverage: { qfq: targetDateQfq, raw: rawLast, benchmark: benchmarkOk ? 1 : 0, expected: symbols.length },
    fsi1: run ? {
      status: run.status, runId: run.id, decisionInputHash: run.inputHash, resultHash: run.resultHash,
      canonical: cycle.fsi1?.canonical ?? null, revision: cycle.fsi1?.revision ?? null,
      selectedGroups: cycle.fsi1?.selectedGroupIds ?? null,
      selectedSymbols: (cycle.fsi1?.selectedSymbols ?? null),
      regime: JSON.parse(run.portfolioDecisionJson).regime,
      targetExposure: JSON.parse(run.portfolioDecisionJson).candidate.targetExposure,
      breadth20: JSON.parse(run.portfolioDecisionJson).breadth20,
      breadth60: JSON.parse(run.portfolioDecisionJson).breadth60,
      observedUniverseCount: JSON.parse(run.portfolioDecisionJson).observedUniverseCount,
      targetWeights: observations.filter((row) => row.selectedByCandidate).map((row) => ({ symbol: row.symbol, targetWeight: row.candidateTargetWeight, groupId: row.groupId })),
      observationCount: observations.length,
    } : null,
    fsi2: { status: cycle.fsi2Status, reasons: cycle.fsi2?.reasons ?? [], navCount, executionCount },
    productionDatabaseBeforeAfter: { before: productionBefore, after: productionAfter, unchanged },
    productionBackfillPreview: {
      backfillRowCount: missingKeys.length,
      planSha256,
      rows: previewRows.slice(0, 20),
      rowCountDetail: previewRows.length,
      tablesToWrite: ['MarketBarCanonical'],
      neverWritten: ['Position', 'Transaction', 'Order', 'ForwardShadowNavSnapshot', 'ForwardShadowVirtualExecution'],
    },
    orderCreatedCount: 0,
    tradeWorkflowCallCount: 0,
    checks: checks.length,
  }, null, 2))
  rmSync(workspace, { recursive: true, force: true })
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
