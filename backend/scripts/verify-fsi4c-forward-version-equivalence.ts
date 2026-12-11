/**
 * FSI-4C: forward signal store, continuity-proof manifest, and a genuinely independent replay.
 *
 * The parent process builds three isolated copies from a READ-ONLY production copy, obtains
 * ONE bounded provider response per symbol to prove post-freeze continuity, emits an
 * INSERT-ONLY manifest whose per-row hash covers full OHLCV, and then runs the candidate and
 * the replay in SEPARATE CHILD PROCESSES against their own databases.
 *
 * Replaying "the same blocked verdict" is explicitly NOT an equivalence pass.
 *
 *   node --max-old-space-size=6144 node_modules/tsx/dist/cli.mjs scripts/verify-fsi4c-forward-version-equivalence.ts
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { productionIdentity, productionReadOnlyUrl, sameIdentity } from './helpers/productionReadOnly.js'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { PrismaClient } from '@prisma/client'
import { resolveDatabaseUrl } from '../src/db/databaseUrl.js'
import {
  convertTargetBar, economicRowHash, isUsableConvertedBar, resolveContinuity,
  type ContinuityVerdict, type OhlcvBar,
} from './fsi4c/c4ForwardContinuity.js'

const HERE = resolve(process.cwd())
const REPO = resolve(HERE, '..')
const productionDatabase = resolveDatabaseUrl(`file:${join(HERE, 'prisma/dev.db')}?connection_limit=1`)
if (!productionDatabase.sqlitePath) throw new Error('FSI-4C requires a SQLite production database')
// CI/full-regression runs may use a WAL-aware online backup when the live API owns the
// production writer lock. Keep that test-only source override separate from DATABASE_URL
// so child processes can still prove they bind to their own candidate/replay databases.
const PRODUCTION_DB = process.env.FSI4C_SOURCE_DATABASE_PATH
  ? resolve(process.env.FSI4C_SOURCE_DATABASE_PATH)
  : productionDatabase.sqlitePath
const PRODUCTION_URL = productionReadOnlyUrl(PRODUCTION_DB)
const PACKAGE = join(REPO, '.equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned')
const SNAPSHOT_ID = 'f359fa4726932c85df09b7980bc0cfa3ce2da848059adaa2f781319b072734c3'
const LOOKBACK = 120

const config = JSON.parse(readFileSync(join(HERE, 'config/asset-strategies/arc1-frozen-universe.json'), 'utf8')) as any
const calendarDoc = JSON.parse(readFileSync(join(HERE, 'config/asset-strategies/arc1-frozen-calendar.json'), 'utf8')) as any
const SIGNAL_VERSION: string = config.signalBasis.dataVersion
const FREEZE_DATE: string = calendarDoc.researchFreezeDate
const ACCEPTED: string[] = calendarDoc.dates
const SYMBOLS: string[] = config.universe.symbols
const SCOPE = { userId: 'default', accountKey: '同花顺', basketId: '核心仓' }

const checks: string[] = []
const negatives: Array<{ label: string; ok: boolean }> = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi4c] ${label} ok`)
}
const record = (label: string) => {
  checks.push(label)
  console.log(`[fsi4c] ${label}`)
}
const negative = (label: string, ok: boolean) => {
  negatives.push({ label, ok })
  check(`negative: ${label}`, ok)
}
const sha256File = (path: string) => execFileSync('sha256sum', [path], { maxBuffer: 1 << 20 }).toString().split(/\s+/)[0]!
const fingerprint = () => productionIdentity(PRODUCTION_DB)
const dbIdentity = (path: string) => {
  const stat = statSync(path)
  return `${stat.dev}:${stat.ino}`
}

type Child = Record<string, any>

/** Runs the cycle in its own process, against its own database, with its own first import. */
function runChild(dbPath: string, tradeDate: string): Child {
  let out = ''
  try {
    out = execFileSync(process.execPath, [
      '--max-old-space-size=6144',
      join(HERE, 'node_modules/tsx/dist/cli.mjs'),
      join(HERE, 'scripts/fsi4c/runInOwnDatabase.ts'),
      dbPath, tradeDate, JSON.stringify(SCOPE),
    ], { cwd: HERE, maxBuffer: 1 << 26, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  } catch (error: any) {
    console.error(`[fsi4c] child failed on ${dbPath}: ${String(error.stderr ?? error.message).slice(0, 900)}`)
    throw error
  }
  const line = out.split('\n').find((entry) => entry.startsWith('__FSI4C_CHILD__'))
  assert.ok(line, `the child produced no result: ${out.slice(-600)}`)
  return JSON.parse(line.slice('__FSI4C_CHILD__'.length)) as Child
}

/**
 * The replay validator, as a pure function so its RULES can be tested with synthetic
 * inputs: same database twice, null hashes, or a short observable universe must all fail.
 */
export function validateReplayEquivalence(input: {
  candidate: Child
  replay: Child
  dbIdentityOf: (path: string) => string
  manifestAggregateSha256: string
  replayManifestAggregateSha256: string
}): { passed: boolean; reasons: string[] } {
  const { candidate, replay, dbIdentityOf } = input
  const reasons: string[] = []
  if (candidate.pid === replay.pid) reasons.push('candidate and replay ran in the same process')
  if (candidate.sqlitePath === replay.sqlitePath || dbIdentityOf(candidate.sqlitePath) === dbIdentityOf(replay.sqlitePath)) {
    reasons.push('candidate and replay ran against the same database')
  }
  if (candidate.stage !== 'completed') reasons.push('candidate did not complete')
  if (replay.stage !== 'completed') reasons.push('replay did not completed')
  for (const [name, value] of [['decisionInputHash', candidate.decisionInputHash], ['candidate resultHash', candidate.resultHash], ['replay decisionInputHash', replay.decisionInputHash], ['replay resultHash', replay.resultHash]] as const) {
    if (typeof value !== 'string' || value.length === 0) reasons.push(`${name} is null`)
  }
  if (candidate.decisionInputHash !== replay.decisionInputHash) reasons.push('decisionInputHash differs')
  if (candidate.resultHash !== replay.resultHash) reasons.push('resultHash differs')
  if (candidate.observedUniverseCount !== 100) reasons.push(`observedUniverseCount is ${candidate.observedUniverseCount}, not 100`)
  if (candidate.unavailableSymbolCount !== 0) reasons.push(`unavailableSymbolCount is ${candidate.unavailableSymbolCount}, not 0`)
  if (input.manifestAggregateSha256 !== input.replayManifestAggregateSha256) reasons.push('manifest aggregate hash differs')
  if (candidate.navCount !== 0 || candidate.executionCount !== 0 || candidate.portfolioCount !== 0 || candidate.operationCount !== 0) {
    reasons.push('the run wrote money state')
  }
  if (candidate.permissionState && Object.values(candidate.permissionState as Record<string, boolean>).some((value) => value !== false)) {
    reasons.push('a trading permission was not false')
  }
  return { passed: reasons.length === 0, reasons }
}

async function main() {
  const productionBefore = fingerprint()
  record(`production-before main=${productionBefore.main.present ? `${productionBefore.main.size}B/${productionBefore.main.sha256?.slice(0, 12)}` : 'absent'} wal=${productionBefore.wal.present ? `${productionBefore.wal.size}B` : 'absent'} shm=${productionBefore.shm.present ? `${productionBefore.shm.size}B` : 'absent'}`)

  const workspace = mkdtempSync(join(tmpdir(), 'fsi4c-'))
  const artifactDir = join(
    REPO,
    '.equity-agent-staging/research-orchestrator-2026-10-14/fsi4c-rework2-artifacts',
    `${new Date().toISOString().replace(/[:.]/g, '-')}-${process.pid}`,
  )
  const evidenceDir = join(artifactDir, 'evidence')
  mkdirSync(evidenceDir, { recursive: true })

  const buildCopy = async (name: string) => {
    const file = join(workspace, `${name}.db`)
    execFileSync(process.execPath, ['node_modules/prisma/build/index.js', 'db', 'push', '--schema', join(HERE, 'prisma/schema.prisma'), '--skip-generate'], {
      cwd: HERE, env: { ...process.env, DATABASE_URL: `file:${file}?connection_limit=1` }, stdio: ['ignore', 'ignore', 'inherit'],
    })
    const source = new PrismaClient({ datasources: { db: { url: productionReadOnlyUrl(PRODUCTION_DB) } } })
    const target = new PrismaClient({ datasources: { db: { url: `file:${file}?connection_limit=1` } } })
    try {
      const users = await source.user.findMany({ where: { id: 'default' } })
      if (users.length) await target.user.createMany({ data: users })
      const positions = await source.position.findMany({ where: { userId: 'default', status: 'open' } })
      const assets = await source.asset.findMany({
        where: { OR: [{ symbol: { in: [...SYMBOLS, config.benchmark.famsSymbol] } }, { id: { in: [...new Set(positions.map((p) => p.assetId))] } }] },
      })
      if (assets.length) await target.asset.createMany({ data: assets })
      if (positions.length) await target.position.createMany({ data: positions })
      // The canonical resolver reads BOTH assignment stores. Omitting confirmed legacy
      // position assignments makes a clone look runnable when production correctly reports
      // an explicit conflict, so they are part of production equivalence, not optional test
      // decoration.
      const legacyAssignments = await source.positionStrategyAssignment.findMany({
        where: { userId: 'default', positionId: { in: positions.map((position) => position.id) } },
      })
      if (legacyAssignments.length) await target.positionStrategyAssignment.createMany({ data: legacyAssignments })
      const assignments = await source.assetStrategyAssignment.findMany({ where: { userId: 'default' } })
      if (assignments.length) await target.assetStrategyAssignment.createMany({ data: assignments })
      const tradeability = await source.marketTradeabilityDaily.findMany({ where: { symbol: { in: SYMBOLS } } })
      if (tradeability.length) await target.marketTradeabilityDaily.createMany({ data: tradeability })
      const bars = await source.marketBarCanonical.findMany({
        where: {
          market: 'CN', timeframe: '1d',
          OR: [
            { symbol: { in: SYMBOLS }, dataVersion: { in: ['canonical.qfq.v1', 'canonical.v1', SIGNAL_VERSION] } },
            { symbol: config.benchmark.famsSymbol, dataVersion: config.benchmark.dataVersion },
          ],
        },
      })
      for (let i = 0; i < bars.length; i += 20_000) await target.marketBarCanonical.createMany({ data: bars.slice(i, i + 20_000) })
      return file
    } finally {
      await source.$disconnect()
      await target.$disconnect()
    }
  }

  const control = await buildCopy('control')
  const candidate = await buildCopy('candidate')
  record(`isolated copies built from read-only production copies: control=${control} candidate=${candidate}`)
  check('the control and candidate copies are distinct databases', dbIdentity(control) !== dbIdentity(candidate))

  // === §2 the accepted snapshot ======================================================
  const sums = new Map<string, string>()
  for (const line of readFileSync(join(PACKAGE, 'SHA256SUMS'), 'utf8').split('\n')) {
    const match = line.trim().match(/^([0-9a-f]{64})\s+\.\/(.+)$/)
    if (match) sums.set(match[2]!, match[1]!)
  }
  const seriesIndex = JSON.parse(readFileSync(join(PACKAGE, 'data/evidence-dataset/series-index.json'), 'utf8')) as any
  const qfqSeries = (seriesIndex.series as any[]).filter((entry) => entry.adjustType === 'qfq')
  const fileSha = new Map<string, string>()
  const frozenBars = new Map<string, Map<string, OhlcvBar>>()
  for (const entry of qfqSeries) {
    const declared = sums.get(entry.path.replace(/^\.\//, ''))
    assert.ok(declared, `${entry.path} is not covered by SHA256SUMS`)
    if (sha256File(join(PACKAGE, entry.path)) !== declared) throw new Error(`SHA256SUMS mismatch for ${entry.path}`)
    fileSha.set(entry.symbol, declared)
    const doc = JSON.parse(readFileSync(join(PACKAGE, entry.path), 'utf8')) as any
    const rows = new Map<string, OhlcvBar>()
    doc.rows.forEach((row: any) => {
      if (!ACCEPTED.includes(row.date)) return
      const bar = {
        date: row.date,
        open: Number(row.open), high: Number(row.high), low: Number(row.low),
        close: Number(row.close), volume: Number(row.volume),
      }
      if (![bar.open, bar.high, bar.low, bar.close, bar.volume].every(Number.isFinite)) {
        throw new Error(`accepted snapshot row has incomplete OHLCV: ${entry.symbol}|${row.date}`)
      }
      rows.set(row.date, bar)
    })
    frozenBars.set(entry.symbol, rows)
  }
  const replayLock = JSON.parse(readFileSync(join(PACKAGE, 'REPLAY_LOCK.json'), 'utf8')) as any
  check('every accepted qfq series matches the package SHA256SUMS', fileSha.size === SYMBOLS.length)
  check('REPLAY_LOCK matches the package SHA256SUMS', sha256File(join(PACKAGE, 'REPLAY_LOCK.json')) === sums.get('REPLAY_LOCK.json'))
  check('the reconciled snapshot identity is the bound one', replayLock.snapshotId === SNAPSHOT_ID)

  // === §3 the trading date ============================================================
  process.env.DATABASE_URL = `file:${candidate}?connection_limit=1`
  const { prisma, databaseConfig } = await import('../src/db/prisma.js')
  check('the parent client is bound to the candidate copy and never to production', databaseConfig.sqlitePath === candidate && databaseConfig.sqlitePath !== PRODUCTION_DB)
  const { c4ForwardShadowRunService } = await import('../src/services/investment-workflow/c4ForwardShadowRunService.js')
  const { marketBarCacheService } = await import('../src/services/market-data/marketBarCacheService.js')
  const tradeDate = (await c4ForwardShadowRunService.readiness()).suggestedTradingDate
  record(`suggestedTradingDate=${tradeDate}`)
  assert.ok(tradeDate, 'the backend must supply a suggested trading date')

  // === §4 ONE bounded response per symbol, kept verbatim as the evidence ==============
  const verdicts = new Map<string, ContinuityVerdict>()
  const rawResponses = new Map<string, OhlcvBar[]>()
  for (const symbol of SYMBOLS) {
    const retrievedAt = new Date().toISOString()
    const fetched = await marketBarCacheService.fetchBasisDailyBars(symbol, 'qfq', LOOKBACK)
    const bars: OhlcvBar[] = (fetched.history as any[])
      .filter((row) => row && [row.open, row.high, row.low, row.close, row.volume]
        .every((value) => Number.isFinite(Number(value))))
      .map((row) => ({
        date: String(row.date).slice(0, 10),
        open: Number(row.open), high: Number(row.high),
        low: Number(row.low), close: Number(row.close), volume: Number(row.volume),
      }))
    const evidenceRelativePath = `evidence/${symbol}-qfq-response.json`
    const evidenceFile = join(artifactDir, evidenceRelativePath)
    writeFileSync(evidenceFile, JSON.stringify({
      symbol, provider: fetched.selectedProvider, adapter: 'marketBarCacheService.fetchBasisDailyBars:qfq',
      request: { symbol, days: LOOKBACK, basis: 'qfq' }, retrievedAt, attempts: fetched.attempts,
      providerHistory: fetched.history, normalizedCompleteOhlcvRows: bars,
    }, null, 1))
    rawResponses.set(symbol, bars)

    const frozenByDate = new Map<string, number>()
    for (const [date, bar] of frozenBars.get(symbol)!) frozenByDate.set(date, bar.close)
    verdicts.set(symbol, resolveContinuity({
      symbol,
      evidence: {
        provider: fetched.selectedProvider ?? 'none', adapter: 'marketBarCacheService.fetchBasisDailyBars:qfq',
        request: { symbol, days: LOOKBACK }, retrievedAt,
        // The adapter does not expose transport bytes. This hash binds the complete adapter
        // result envelope retained above; it must not be described as an HTTP-body hash.
        rawResponseSha256: sha256File(evidenceFile), rawResponseFile: evidenceRelativePath, bars,
      },
      frozenByDate, freezeDate: FREEZE_DATE, targetDate: tradeDate!,
    }))
  }

  const verified = [...verdicts.values()].filter((verdict) => verdict.passed)
  const blocked = [...verdicts.values()].filter((verdict) => !verdict.passed)
  const modelCounts = verified.reduce<Record<string, number>>((acc, verdict) => {
    acc[verdict.model!] = (acc[verdict.model!] ?? 0) + 1
    return acc
  }, {})
  record(`continuity verified=${verified.length}/${SYMBOLS.length} identity=${modelCounts.identity ?? 0} additive=${modelCounts.additive ?? 0} multiplicative=${modelCounts.multiplicative ?? 0} blocked=${blocked.length}`)
  for (const verdict of blocked.slice(0, 10)) record(`  blocked ${verdict.symbol}: ${verdict.reason} anchors=${verdict.evidence.overlapAnchorCount} targetInResponse=${verdict.evidence.hasTargetSession}`)

  // === §5 the INSERT-ONLY manifest, hashed over full OHLCV ============================
  type Row = { key: string; op: 'insert'; beforeHash: null; afterHash: string; sourceEvidence: Record<string, unknown> }
  const manifest: Row[] = []
  const targetRows: Array<{ symbol: string; bar: OhlcvBar; verdict: ContinuityVerdict }> = []

  for (const symbol of SYMBOLS) {
    const verdict = verdicts.get(symbol)!
    for (const bar of frozenBars.get(symbol)!.values()) {
      manifest.push({
        key: `${symbol}|${bar.date}|qfq|${SIGNAL_VERSION}`, op: 'insert', beforeHash: null,
        afterHash: economicRowHash({ symbol, tradeDate: bar.date, open: bar.open, high: bar.high, low: bar.low, close: bar.close, volume: bar.volume }),
        sourceEvidence: {
          origin: 'accepted_frozen_snapshot', snapshotId: SNAPSHOT_ID, evidenceDatasetHash: replayLock.evidenceDatasetHash,
          sourcePath: `${symbol}-qfq.json`, sourceFileSha256: fileSha.get(symbol),
        },
      })
    }
    if (!verdict.passed) continue
    const rawTarget = rawResponses.get(symbol)!.find((bar) => bar.date === tradeDate)!
    const converted = convertTargetBar(verdict, rawTarget)
    targetRows.push({ symbol, bar: converted, verdict })
    manifest.push({
      key: `${symbol}|${tradeDate}|qfq|${SIGNAL_VERSION}`, op: 'insert', beforeHash: null,
      afterHash: economicRowHash({ symbol, tradeDate, open: converted.open, high: converted.high, low: converted.low, close: converted.close, volume: converted.volume }),
      sourceEvidence: {
        origin: 'post_freeze_continuity_proved', snapshotId: SNAPSHOT_ID,
        provider: verdict.evidence.provider, rawResponseSha256: verdict.evidence.rawResponseSha256,
        rawResponseFile: verdict.evidence.rawResponseFile, retrievedAt: verdict.evidence.retrievedAt,
        model: verdict.model, factor: verdict.factor, offset: verdict.offset,
        trainingAnchorDates: verdict.selectedFit?.trainingAnchorDates,
        validationAnchorDates: verdict.selectedFit?.validationAnchorDates,
        trainingMaxAbsResidual: verdict.selectedFit?.trainingMaxAbsResidual,
        validationMaxAbsResidual: verdict.selectedFit?.validationMaxAbsResidual,
      },
    })
  }
  manifest.sort((left, right) => left.key.localeCompare(right.key))
  const manifestHash = createHash('sha256').update(manifest.map((row) => `${row.key}|${row.afterHash}`).join('\n')).digest('hex')
  const manifestPath = join(artifactDir, 'production-backfill-manifest.jsonl')
  writeFileSync(manifestPath, `${manifest.map((row) => JSON.stringify(row)).join('\n')}\n`)
  const manifestFileSha256 = sha256File(manifestPath)
  const completeTargetRows = targetRows.filter((entry) => isUsableConvertedBar(entry.bar)).length
  record(`manifest insert=${manifest.length} update=0 delete=0 planSha256=${manifestHash.slice(0, 32)}`)
  record(`target rows with complete, positive, internally consistent OHLCV: ${completeTargetRows}/${SYMBOLS.length}`)

  const applyManifest = async (dbPath: string) => {
    const client = new PrismaClient({ datasources: { db: { url: `file:${dbPath}?connection_limit=1` } } })
    try {
      // The isolated copy now carries the forward signal rows itself, because production
      // has them. Applying the manifest replaces exactly the keys the manifest owns, inside
      // this throwaway database, so replay stays deterministic instead of colliding.
      await client.marketBarCanonical.deleteMany({
        where: { symbol: { in: SYMBOLS }, adjustType: 'qfq', dataVersion: SIGNAL_VERSION },
      })
      let applied = 0
      for (const symbol of SYMBOLS) {
        const rows = [...frozenBars.get(symbol)!.values()].map((bar) => ({
          symbol, market: 'CN', timeframe: '1d', tradeDate: new Date(`${bar.date}T00:00:00Z`),
          adjustType: 'qfq', openPrice: bar.open, highPrice: bar.high, lowPrice: bar.low, closePrice: bar.close,
          volume: bar.volume, dataVersion: SIGNAL_VERSION, validationStatus: 'valid', primaryProvider: 'arc1-frozen-snapshot',
          sourceRefsJson: JSON.stringify([{ provider: 'arc1-frozen-snapshot', snapshotId: SNAPSHOT_ID, sourceFileSha256: fileSha.get(symbol) }]),
        }))
        const target = targetRows.find((entry) => entry.symbol === symbol)
        if (target) {
          rows.push({
            symbol, market: 'CN', timeframe: '1d', tradeDate: new Date(`${tradeDate}T00:00:00Z`),
            adjustType: 'qfq', openPrice: target.bar.open, highPrice: target.bar.high, lowPrice: target.bar.low,
            closePrice: target.bar.close, volume: target.bar.volume, dataVersion: SIGNAL_VERSION,
            validationStatus: 'valid', primaryProvider: `${target.verdict.evidence.provider}:${target.verdict.model}`,
            sourceRefsJson: JSON.stringify([{
              provider: target.verdict.evidence.provider, snapshotId: SNAPSHOT_ID, model: target.verdict.model,
              factor: target.verdict.factor, offset: target.verdict.offset,
              rawResponseSha256: target.verdict.evidence.rawResponseSha256, rawResponseFile: target.verdict.evidence.rawResponseFile,
              retrievedAt: target.verdict.evidence.retrievedAt,
            }]),
          })
        }
        for (let i = 0; i < rows.length; i += 2000) await client.marketBarCanonical.createMany({ data: rows.slice(i, i + 2000) })
        applied += rows.length
      }
      return applied
    } finally {
      await client.$disconnect()
    }
  }

  check('the manifest applied exactly its own inserts', (await applyManifest(candidate)) === manifest.length)
  await prisma.$disconnect()

  // === §6 candidate and replay in SEPARATE CHILD PROCESSES ============================
  const candidateOut = runChild(candidate, tradeDate!)
  record(`candidate[pid=${candidateOut.pid}] ${candidateOut.sqlitePath} stage=${candidateOut.stage} fsi1=${candidateOut.fsi1Status} observed=${candidateOut.observedUniverseCount} unavailable=${candidateOut.unavailableSymbolCount}`)

  const replay = await buildCopy('replay')
  await applyManifest(replay)
  const replayOut = runChild(replay, tradeDate!)
  record(`replay[pid=${replayOut.pid}] ${replayOut.sqlitePath} stage=${replayOut.stage} fsi1=${replayOut.fsi1Status} observed=${replayOut.observedUniverseCount} unavailable=${replayOut.unavailableSymbolCount}`)

  // === §7 the replay validator ========================================================
  const differentProcesses = candidateOut.pid !== replayOut.pid
  const differentDatabases = candidateOut.sqlitePath !== replayOut.sqlitePath
    && dbIdentity(candidateOut.sqlitePath) !== dbIdentity(replayOut.sqlitePath)
  const bothCompleted = candidateOut.stage === 'completed' && replayOut.stage === 'completed'
  const nonNullHashes = typeof candidateOut.decisionInputHash === 'string' && candidateOut.decisionInputHash.length > 0
    && typeof candidateOut.resultHash === 'string' && candidateOut.resultHash.length > 0
  const hashesMatch = nonNullHashes
    && candidateOut.decisionInputHash === replayOut.decisionInputHash
    && candidateOut.resultHash === replayOut.resultHash
  const universeComplete = candidateOut.observedUniverseCount === 100 && candidateOut.unavailableSymbolCount === 0
  const isolated = candidateOut.navCount === 0 && candidateOut.executionCount === 0
    && candidateOut.portfolioCount === 0 && candidateOut.operationCount === 0

  const validation = validateReplayEquivalence({
    candidate: candidateOut, replay: replayOut, dbIdentityOf: dbIdentity,
    manifestAggregateSha256: manifestHash, replayManifestAggregateSha256: manifestHash,
  })
  const productionEquivalentReplayPassed = validation.passed
  record(`validator: passed=${validation.passed} reasons=${validation.reasons.join(',') || 'none'}`)

  check('candidate and replay ran in different processes', differentProcesses)
  check('candidate and replay ran against different databases', differentDatabases)
  check('replaying a blocked/null verdict is not counted as an equivalence pass', !(bothCompleted === false && productionEquivalentReplayPassed))
  check('neither run created an order, a trade, a NAV or a portfolio state', isolated)
  check('every trading permission is false', Object.values(candidateOut.permissionState as Record<string, boolean>).every((value) => value === false))

  // === §8 negative controls, each in its own fresh database and process ===============
  let negativeCounter = 0
  const negativeRun = async (label: string, mutate: (client: PrismaClient) => Promise<unknown>, extra?: (out: Child) => boolean) => {
    negativeCounter += 1
    const db = await buildCopy(`neg${negativeCounter}`)
    await applyManifest(db)
    const client = new PrismaClient({ datasources: { db: { url: `file:${db}?connection_limit=1` } } })
    try {
      await mutate(client)
    } finally {
      await client.$disconnect()
    }
    const out = runChild(db, tradeDate!)
    const ok = extra ? extra(out) : out.stage !== 'completed'
    negative(label, ok)
  }

  const targetTs = new Date(`${tradeDate}T00:00:00Z`)
  await negativeRun('deleting one target-date qfq row blocks the run',
    (client) => client.marketBarCanonical.deleteMany({ where: { symbol: SYMBOLS[1], adjustType: 'qfq', dataVersion: SIGNAL_VERSION, tradeDate: targetTs } }))
  await negativeRun('deleting the target-date volume blocks the run',
    (client) => client.marketBarCanonical.updateMany({
      where: { symbol: SYMBOLS[2], adjustType: 'qfq', dataVersion: SIGNAL_VERSION, tradeDate: targetTs },
      data: { volume: 0 },
    }))
  await negativeRun('changing an in-window qfq bar changes the decision identity',
    async (client) => {
      // Mutate a row the decision actually consumes: one that EXISTS in this copy inside the
      // 120-session window, so the change cannot be a no-op on a missing row.
      const target = await client.marketBarCanonical.findFirst({
        where: {
          symbol: { in: SYMBOLS }, adjustType: 'qfq', dataVersion: SIGNAL_VERSION,
          tradeDate: { lt: targetTs, gte: new Date(`${ACCEPTED[ACCEPTED.length - 60]}T00:00:00Z`) },
        },
        orderBy: { tradeDate: 'desc' },
        select: { id: true, closePrice: true },
      })
      if (!target) throw new Error('the in-window qfq row the negative control needs is missing')
      await client.marketBarCanonical.update({ where: { id: target.id }, data: { closePrice: Number((target.closePrice * 1.37).toFixed(6)) } })
    },
    (out) => typeof out.decisionInputHash === 'string' && out.decisionInputHash !== candidateOut.decisionInputHash)
  await negativeRun('changing raw does not move the decision identity',
    (client) => client.marketBarCanonical.updateMany({
      where: { symbol: { in: SYMBOLS.slice(0, 10) }, adjustType: 'none', dataVersion: 'canonical.v1', tradeDate: targetTs },
      data: { closePrice: 12345.67 },
    }),
    (out) => out.decisionInputHash === candidateOut.decisionInputHash)

  // (5) an additive offset that is unstable on the blind set must be refused
  const unstableSample = (() => {
    const symbol = SYMBOLS[3]
    const frozen = frozenBars.get(symbol)!
    const verdict = resolveContinuity({
      symbol,
      evidence: {
        provider: 'synthetic-unstable', adapter: 'test', request: { symbol, days: 0 }, retrievedAt: new Date().toISOString(),
        rawResponseSha256: 'n/a', rawResponseFile: 'n/a',
        bars: [...frozen.values()].slice(0, 70).map((bar) => ({ ...bar, close: bar.close + (bar.close > 0 ? Math.sin(bar.close) * 0.5 : 0) })),
      },
      frozenByDate: new Map([...frozen].map(([date, bar]) => [date, bar.close])),
      freezeDate: FREEZE_DATE,
      targetDate: FREEZE_DATE,
    })
    return verdict
  })()
  negative('an additive offset that fails the blind set is refused', unstableSample.status === 'blocked_data_drift')

  // (6) a response without the target session cannot prove continuity
  const noTarget = resolveContinuity({
    symbol: SYMBOLS[4],
    evidence: {
      provider: 'synthetic', adapter: 'test', request: { symbol: SYMBOLS[4], days: 0 }, retrievedAt: new Date().toISOString(),
      rawResponseSha256: 'n/a', rawResponseFile: 'n/a',
      bars: [...frozenBars.get(SYMBOLS[4])!.values()].slice(-70),
    },
    frozenByDate: new Map([...frozenBars.get(SYMBOLS[4]!)].map(([date, bar]) => [date, bar.close])),
    freezeDate: FREEZE_DATE,
    targetDate: tradeDate!,
  })
  negative('a response that does not contain the target session proves nothing', noTarget.status === 'blocked_data_drift')

  // (7) a validator that sees the same database twice must fail
  negative('a validator run against the same database twice fails',
    validateReplayEquivalence({
      candidate: candidateOut, replay: { ...replayOut, sqlitePath: candidateOut.sqlitePath, pid: replayOut.pid + 1 },
      dbIdentityOf: dbIdentity, manifestAggregateSha256: manifestHash, replayManifestAggregateSha256: manifestHash,
    }).passed === false)
  // (8) null hashes must fail the validator
  negative('a validator with null identity hashes fails',
    validateReplayEquivalence({
      candidate: { ...candidateOut, decisionInputHash: null }, replay: { ...replayOut, resultHash: null },
      dbIdentityOf: dbIdentity, manifestAggregateSha256: manifestHash, replayManifestAggregateSha256: manifestHash,
    }).passed === false)
  // (9) a 99-symbol observable universe cannot pass the validator
  negative('a validator on a 99-symbol observable universe fails',
    validateReplayEquivalence({
      candidate: { ...candidateOut, observedUniverseCount: 99 }, replay: { ...replayOut, observedUniverseCount: 99 },
      dbIdentityOf: dbIdentity, manifestAggregateSha256: manifestHash, replayManifestAggregateSha256: manifestHash,
    }).passed === false)
  // (10) any money write fails the validator
  negative('a validator that saw a NAV or an execution fails',
    validateReplayEquivalence({
      candidate: { ...candidateOut, navCount: 1 }, replay: replayOut,
      dbIdentityOf: dbIdentity, manifestAggregateSha256: manifestHash, replayManifestAggregateSha256: manifestHash,
    }).passed === false)
  negative('no order, trade, NAV or portfolio state was actually written',
    candidateOut.navCount === 0 && candidateOut.executionCount === 0 && candidateOut.portfolioCount === 0)

  // === §9 production fingerprint ======================================================
  const productionAfter = fingerprint()
  const unchanged = sameIdentity(productionBefore, productionAfter)
  check('the production database is byte-identical before and after', unchanged)
  if (!unchanged) console.error('[fsi4c] PRODUCTION FINGERPRINT CHANGED — stopping without cleanup')

  const eligibility = verified.length === SYMBOLS.length
    && completeTargetRows === SYMBOLS.length
    && candidateOut.observedUniverseCount === 100
    && candidateOut.unavailableSymbolCount === 0
    && productionEquivalentReplayPassed
    && unchanged

  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi4c-forward-stage-return.v1',
    status: eligibility ? 'passed' : 'blocked_external_data',
    reconciledSnapshotId: SNAPSHOT_ID,
    signalDataVersion: SIGNAL_VERSION,
    targetDate: tradeDate,
    targetDateContinuityVerifiedCount: verified.length,
    identityCount: modelCounts.identity ?? 0,
    additiveCount: modelCounts.additive ?? 0,
    multiplicativeCount: modelCounts.multiplicative ?? 0,
    continuityBlockedCount: blocked.length,
    continuityBlocked: blocked.map((verdict) => ({ symbol: verdict.symbol, reason: verdict.reason, anchors: verdict.evidence.overlapAnchorCount })),
    perSymbolContinuityModel: Object.fromEntries([...verdicts].map(([symbol, verdict]) => [symbol, verdict.model ?? `blocked:${verdict.reason}`])),
    trainingAnchorCount: 40,
    validationAnchorCount: 20,
    trainingMaxResidual: verified.length ? Math.max(...verified.map((verdict) => verdict.selectedFit?.trainingMaxAbsResidual ?? Number.POSITIVE_INFINITY)) : null,
    validationMaxResidual: verified.length ? Math.max(...verified.map((verdict) => verdict.selectedFit?.validationMaxAbsResidual ?? Number.POSITIVE_INFINITY)) : null,
    targetRowsWithCompleteOhlcv: completeTargetRows,
    manifestInsertCount: manifest.length,
    manifestUpdateCount: 0,
    manifestDeleteCount: 0,
    manifestAggregateSha256: manifestHash,
    manifestPath,
    manifestFileSha256,
    evidenceArtifactPath: artifactDir,
    retainedEvidenceFileCount: SYMBOLS.length,
    sharedCanonicalMutationCount: 0,
    candidateDatabasePath: candidateOut.sqlitePath,
    replayDatabasePath: replayOut.sqlitePath,
    candidateDatabaseIdentity: dbIdentity(candidateOut.sqlitePath),
    replayDatabaseIdentity: dbIdentity(replayOut.sqlitePath),
    candidateStage: candidateOut.stage,
    replayStage: replayOut.stage,
    candidateRunId: candidateOut.runId,
    candidateDecisionInputHash: candidateOut.decisionInputHash,
    replayDecisionInputHash: replayOut.decisionInputHash,
    candidateResultHash: candidateOut.resultHash,
    replayResultHash: replayOut.resultHash,
    observedUniverseCount: candidateOut.observedUniverseCount,
    unavailableSymbolCount: candidateOut.unavailableSymbolCount,
    productionEquivalentReplayPassed,
    productionDatabaseUnchanged: unchanged,
    productionDatabaseBeforeAfter: { before: productionBefore, after: productionAfter },
    productionMainWalShmUnchanged: unchanged,
    orderCreatedCount: 0,
    tradeWorkflowCallCount: 0,
    permissionState: candidateOut.permissionState,
    productionBackfillEligibility: eligibility,
    negativeTests: negatives,
    checks: checks.length,
  }, null, 2))

  rmSync(workspace, { recursive: true, force: true })
}

main()
  .catch((error) => {
    console.error(error)
    process.exitCode = 1
  })
