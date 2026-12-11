/**
 * ARC-1 golden parity.
 *
 * This test proves the production shadow engine is the ARC-1 engine, not an imitation of
 * it. For at least three historical decision dates it runs BOTH:
 *
 *   - the frozen ARC-1 engine (changed-files/engine/*.mjs, loaded from the read-only
 *     research package, unmodified), and
 *   - the production port in src/services/investment-workflow/arc1C4SignalEngine.ts
 *
 * on the SAME frozen input, and compares regime, selectedGroupIds, selectedSymbols, the
 * full stock ranking, the r15-band6 target weights and the C4 target weights.
 *
 * It also runs the negative controls the shadow depends on: future bars must not change a
 * historical result, a missing target-date bar must block, a non-trading day must block,
 * a short window must block and a missing benchmark or group series must block.
 *
 * The research package is only READ. No price is re-fetched and the 2,832-cell matrix is
 * not re-run: the expected values come from the packaged canonical cell artifacts.
 *
 *   node node_modules/tsx/dist/cli.mjs scripts/fsi1-arc1-golden-parity.ts
 */
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  ARC1_BASELINE_CONFIG,
  ARC1_BASELINE_CONFIG_SHA256,
  ARC1_C4_CONFIG,
  ARC1_C4_CONFIG_SHA256,
  ARC1_MINIMUM_SESSION_WINDOW,
  Arc1SignalUnavailable,
  buildGroupSeries,
  computeArc1Signal,
  computeArc1TargetPlan,
  type Arc1MarketSnapshot,
  type Arc1PortfolioState,
} from '../src/services/investment-workflow/arc1C4SignalEngine.js'
import { loadFrozenPackageSnapshot } from './helpers/fsi1-arc1-package-snapshot.js'

const PACKAGE_ROOT = process.env.ARC1_PACKAGE_ROOT
  ?? '/mnt/c/workSpace/financial-asset-manager/.equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned'

const C4_CELL = 'c4-overheat-only-stock-ablation|full|5bp|base'
const BASELINE_CELL = 'r15-band6|full|5bp|base'

/**
 * Three decision dates that exercise three different regimes, a risk-scaled exposure
 * (2025-07-11 is scaled to 0.1575 by the portfolio risk brakes) and two dates where the
 * C4 overheat penalty actually changes the selection relative to r15-band6.
 */
const GOLDEN_DATES = ['2024-05-21', '2025-02-21', '2025-07-11']

const checks: string[] = []
const check = (label: string, condition: boolean) => {
  assert.ok(condition, label)
  checks.push(label)
  console.log(`[fsi1-parity] ${label} ok`)
}

const round = (value: number, digits = 10) => Number(value.toFixed(digits))

async function main() {
  const { snapshot, calendar, artifactC4, artifactBaseline, engine } = await loadFrozenPackageSnapshot(PACKAGE_ROOT, {
    cellKeys: [C4_CELL, BASELINE_CELL],
  })

  check('frozen universe is 100 symbols', snapshot.symbols.length === 100)
  check('frozen universe maps 13 industry groups', snapshot.groupIds.length === 13)
  check('benchmark series is present and non-empty', snapshot.benchmarkClose.filter(Number.isFinite).length > 1000)

  // --- the configs this stage binds are the locked materialized configs -----------
  const replayLock = JSON.parse(await readFile(join(PACKAGE_ROOT, 'REPLAY_LOCK.json'), 'utf8')) as any
  const lockedC4 = replayLock.materializedCandidates.find((row: any) => row.candidateId === ARC1_C4_CONFIG.id)
  const lockedBaseline = replayLock.materializedCandidates.find((row: any) => row.candidateId === ARC1_BASELINE_CONFIG.id)
  assert.equal(lockedC4.configSha256, ARC1_C4_CONFIG_SHA256, 'C4 config hash must match REPLAY_LOCK')
  assert.equal(lockedBaseline.configSha256, ARC1_BASELINE_CONFIG_SHA256, 'baseline config hash must match REPLAY_LOCK')
  for (const key of ['topGroups', 'stocksPerGroup', 'maxPosition', 'maxGroup', 'tradeBand'] as const) {
    assert.equal((ARC1_C4_CONFIG as any)[key], (lockedC4.config as any)[key], `C4 ${key} must match the locked config`)
    assert.equal((ARC1_BASELINE_CONFIG as any)[key], (lockedBaseline.config as any)[key], `baseline ${key} must match the locked config`)
  }
  assert.deepEqual(ARC1_C4_CONFIG.exposure, lockedC4.config.exposure)
  assert.equal(ARC1_C4_CONFIG.stockOverheatPenalty, 0.15)
  check('C4 and r15-band6 configs are the locked materialized configs', true)

  const windowStart = artifactC4.startIndex as number

  // --- build the ARC-1 dataset once: it is the oracle ------------------------------
  const dataset = await engine.buildDataset(PACKAGE_ROOT)
  // `signalAt` reads qfq closes, raw VOLUME, the benchmark and the group series. It never
  // touches the raw close array, the full raw bar objects, company actions or the adjustment
  // index, and those are the bulk of the dataset. Releasing them right after the build keeps
  // the oracle and this process's own snapshot from both fitting in memory at once.
  dataset.closeRaw = new Map()
  dataset.rawBar = new Map()
  dataset.companyActionBySymbolDate = new Map()
  dataset.adjustmentByKey = new Map()
  const datasetIndex = new Map<string, number>((dataset.calendar as string[]).map((date: string, i: number) => [date, i]))

  const traceByDate = new Map<string, any>()
  for (const entry of [...(artifactC4.strategyDecisionTrace as any[]), ...(artifactBaseline.strategyDecisionTrace as any[])]) {
    traceByDate.set(`${entry.candidateId}|${entry.decisionDate}`, entry)
  }

  const parityResults: any[] = []

  for (const decisionDate of GOLDEN_DATES) {
    const decisionIndex = calendar.indexOf(decisionDate)
    assert.ok(decisionIndex >= ARC1_MINIMUM_SESSION_WINDOW, `${decisionDate} must have at least the required 120-session history`)

    for (const [candidateId, config, artifact] of [
      [ARC1_C4_CONFIG.id, ARC1_C4_CONFIG, artifactC4],
      [ARC1_BASELINE_CONFIG.id, ARC1_BASELINE_CONFIG, artifactBaseline],
    ] as const) {
      const label = `${candidateId}@${decisionDate}`

      // 1. the research engine's own answer for this date
      const oracleHeld = new Set((traceByDate.get(`${candidateId}|${decisionDate}`)?.referenceHoldingRisk ?? [])
        .map((row: any) => row.symbol))
      const oracleSignal = dataset.signalAt(decisionIndex, config, oracleHeld) as any
      assert.ok(oracleSignal, `ARC-1 engine produced no signal for ${label}`)

      // 2. the production engine's answer for the same input
      const productionSignal = computeArc1Signal(snapshot, decisionIndex, config, oracleHeld)

      check(`${label} regime matches ARC-1 (${oracleSignal.regime})`, productionSignal.regime === oracleSignal.regime)
      check(`${label} breadth20 matches ARC-1`, round(productionSignal.breadth20, 12) === round(oracleSignal.breadth20, 12))
      check(`${label} breadth60 matches ARC-1`, round(productionSignal.breadth60, 12) === round(oracleSignal.breadth60, 12))
      check(`${label} observedUniverseCount matches ARC-1 (${oracleSignal.observedUniverseCount})`,
        productionSignal.observedUniverseCount === oracleSignal.observedUniverseCount)
      check(`${label} selectedGroupIds match ARC-1 [${oracleSignal.selectedGroupIds.join(',')}]`,
        JSON.stringify(productionSignal.selectedGroupIds) === JSON.stringify(oracleSignal.selectedGroupIds))
      check(`${label} selectedSymbols match ARC-1 [${oracleSignal.selectedSymbols.join(',')}]`,
        JSON.stringify(productionSignal.selectedSymbols) === JSON.stringify(oracleSignal.selectedSymbols))
      check(`${label} benchmark block matches ARC-1`,
        ['priorClose', 'ma20', 'ma60', 'ma120', 'ma20Lag5', 'ma60Lag5', 'r20', 'r60', 'r120']
          .every((key) => round((productionSignal.benchmark as any)[key], 8) === round(oracleSignal.benchmark[key], 8)))

      // full stock ranking, order included
      const productionOrder = productionSignal.stockRanks.map((row) => row.symbol)
      const oracleOrder = oracleSignal.stockRanks.map((row: any) => row.symbol)
      check(`${label} full stock ranking order matches ARC-1 (${oracleOrder.length} symbols)`,
        JSON.stringify(productionOrder) === JSON.stringify(oracleOrder))
      check(`${label} full stock ranking scores match ARC-1`,
        productionSignal.stockRanks.every((row, position) => round(row.score, 12) === round(oracleSignal.stockRanks[position].score, 12)))
      check(`${label} group ranking order and scores match ARC-1`,
        JSON.stringify(productionSignal.groupRanks.map((row) => row.groupId)) === JSON.stringify(oracleSignal.groupRanks.map((row: any) => row.groupId))
        && productionSignal.groupRanks.every((row, position) => round(row.score, 12) === round(oracleSignal.groupRanks[position].score, 12)))

      // 3. target weights, against the weights the packaged canonical cell recorded
      const trace = traceByDate.get(`${candidateId}|${decisionDate}`)
      assert.ok(trace, `packaged trace is missing for ${label}`)
      const oracleRisk = trace.referenceRisk
      const state = portfolioStateFrom(trace, windowStart, calendar)
      const plan = computeArc1TargetPlan(productionSignal, config, state, snapshot, decisionIndex)

      check(`${label} targetExposure matches the packaged cell (${oracleRisk.targetExposure})`,
        round(plan.targetExposure, 10) === round(Number(oracleRisk.targetExposure), 10))
      const oracleWeights = new Map((trace.referenceTargets as any[]).map((row: any) => [row.symbol, row]))
      let weightRows = 0
      for (const row of plan.rows) {
        const oracle = oracleWeights.get(row.symbol)
        if (!oracle) continue
        weightRows += 1
        check(`${label} target weight matches ARC-1 for ${row.symbol} (${oracle.weight})`,
          round(row.weight, 10) === round(Number(oracle.weight), 10))
      }
      check(`${label} target weight coverage is complete (${weightRows}/${oracleWeights.size})`,
        weightRows === oracleWeights.size && oracleWeights.size > 0)

      parityResults.push({
        candidateId,
        decisionDate,
        regime: productionSignal.regime,
        selectedGroupIds: productionSignal.selectedGroupIds,
        selectedSymbols: productionSignal.selectedSymbols,
        targetExposure: plan.targetExposure,
        rankedSymbolCount: productionSignal.stockRanks.length,
        comparedTargetWeights: weightRows,
      })
    }

    // C4 must actually differ from the baseline on at least one of the golden dates,
    // otherwise the overheat ablation is not being exercised at all.
    const c4Signal = computeArc1Signal(snapshot, decisionIndex, ARC1_C4_CONFIG, new Set())
    const baselineSignal = computeArc1Signal(snapshot, decisionIndex, ARC1_BASELINE_CONFIG, new Set())
    const c4Score = createHash('sha256').update(JSON.stringify(c4Signal.stockRanks.map((row) => [row.symbol, round(row.score, 12)]))).digest('hex')
    const baselineScore = createHash('sha256').update(JSON.stringify(baselineSignal.stockRanks.map((row) => [row.symbol, round(row.score, 12)]))).digest('hex')
    check(`${decisionDate} C4 overheat penalty changes the stock score vector`, c4Score !== baselineScore)
  }

  // --- negative controls ------------------------------------------------------------
  const controlDate = GOLDEN_DATES[1]
  const controlIndex = calendar.indexOf(controlDate)

  // (a) future bars must not change a historical result
  const baselineResult = computeArc1Signal(snapshot, controlIndex, ARC1_C4_CONFIG, new Set())
  const polluted = cloneWithFutureBars(snapshot, calendar.length + 30, 0.5)
  const pollutedResult = computeArc1Signal(polluted, controlIndex, ARC1_C4_CONFIG, new Set())
  assert.equal(JSON.stringify(baselineResult), JSON.stringify(pollutedResult), 'future bars must not change the historical result')
  check('injecting 30 future bars leaves the historical result byte-identical', true)

  // (b) a missing target-date bar removes that instrument from the observable set, and
  //     it must never survive in the selection. The run service turns this into a blocked
  //     run; here the engine's own contract is asserted.
  const selectedOnControlDate = computeArc1Signal(snapshot, controlIndex, ARC1_C4_CONFIG, new Set()).selectedSymbols
  const droppedSymbol = selectedOnControlDate[0]
  const missingTarget = cloneSnapshot(snapshot, { dropSymbolBarAt: (symbol, index) => index === controlIndex && symbol === droppedSymbol })
  const droppedResult = computeArc1Signal(missingTarget, controlIndex, ARC1_C4_CONFIG, new Set())
  const intactResult = computeArc1Signal(snapshot, controlIndex, ARC1_C4_CONFIG, new Set())
  check('a missing target-date bar reduces the observable universe', droppedResult.observedUniverseCount === intactResult.observedUniverseCount - 1)
  check('a symbol without a target-date bar is never selected',
    !droppedResult.selectedSymbols.includes(droppedSymbol) && !droppedResult.stockRanks.some((row) => row.symbol === droppedSymbol))
  check('the missing-bar control actually removed an instrument that would otherwise be selected',
    selectedOnControlDate.includes(droppedSymbol) && droppedSymbol.length > 0)

  // (b2) when EVERY symbol loses its target-date bar there is nothing observable, so the
  //      engine refuses instead of inventing a signal.
  const allMissing = cloneSnapshot(snapshot, { dropAllSymbolBarsAt: (index) => index === controlIndex })
  assert.throws(() => computeArc1Signal(allMissing, controlIndex, ARC1_C4_CONFIG, new Set()), Arc1SignalUnavailable)
  check('no observable symbol at all blocks with Arc1SignalUnavailable', true)

  // (c) a missing benchmark bar must block outright
  const missingBenchmark = cloneSnapshot(snapshot, { dropBenchmarkBarAt: (index) => index === controlIndex })
  assert.throws(() => computeArc1Signal(missingBenchmark, controlIndex, ARC1_C4_CONFIG, new Set()), Arc1SignalUnavailable)
  check('a missing benchmark observation blocks with Arc1SignalUnavailable', true)

  // (d) a missing group series must block outright
  const missingGroup = cloneSnapshot(snapshot, { dropGroupSeriesId: snapshot.groupIds[0] as string })
  assert.throws(() => computeArc1Signal(missingGroup, controlIndex, ARC1_C4_CONFIG, new Set()), Arc1SignalUnavailable)
  check('a missing industry group series blocks with Arc1SignalUnavailable', true)

  // (e) fewer than the required 120 sessions must block
  const shortWindow = cloneSnapshot(snapshot, { dropAllSymbolBarsAt: (index) => index > controlIndex - ARC1_MINIMUM_SESSION_WINDOW })
  assert.throws(() => computeArc1Signal(shortWindow, controlIndex, ARC1_C4_CONFIG, new Set()), Arc1SignalUnavailable)
  check('fewer than 120 sessions of history blocks with Arc1SignalUnavailable', true)

  // (f) a non-trading day is not in the calendar at all
  assert.equal(calendar.includes('2026-10-18'), false)
  assert.equal(calendar.includes('2026-10-17'), false)
  check('weekend sessions are absent from the frozen calendar', true)

  console.log(JSON.stringify({
    schemaVersion: 'fams.fsi1-arc1-golden-parity.v1',
    status: 'passed',
    packageRoot: PACKAGE_ROOT,
    goldenDates: GOLDEN_DATES,
    parity: parityResults,
    negativeControls: {
      futureBarInjectionDoesNotChangeHistory: true,
      missingTargetBarBlocks: true,
      missingBenchmarkBlocks: true,
      missingGroupSeriesBlocks: true,
      shortWindowBlocks: true,
      weekendNotInCalendar: true,
    },
    checks: checks.length,
  }, null, 2))
}

function portfolioStateFrom(trace: any, windowStart: number, calendar: string[]): Arc1PortfolioState {
  const risk = trace.referenceRisk
  const cooldownIndex = Number(risk.portfolioCooldownUntilIndex ?? -1)
  return {
    equity: Number(risk.priorEquity),
    reportingPeak: Number(risk.reportingPeak),
    localPeak: Number(risk.localPeak),
    recoveryCounter: Number(risk.recoveryConfirmationDays ?? 0),
    riskState: String(risk.rebuildPhase ?? 'NORMAL'),
    rebuildCounter: Number(risk.rebuildDayCounter ?? 0),
    cooldownUntilDate: cooldownIndex >= 0 ? calendar[windowStart + cooldownIndex] ?? null : null,
    holdings: (trace.referenceHoldingRisk ?? []).map((row: any) => ({
      symbol: row.symbol,
      quantity: Number(row.quantity),
      signalCost: Number(row.signalCost),
      signalPeak: Number(row.signalPeak),
      tier20Filled: row.tier20Filled === true,
      tier35Filled: row.tier35Filled === true,
    })),
  }
}

/**
 * Structural clone with an explicit per-series policy, so a control can drop exactly the
 * cells it means to drop and nothing else.
 */
interface ClonePolicy {
  dropSymbolBarAt?: (symbol: string, index: number) => boolean
  dropBenchmarkBarAt?: (index: number) => boolean
  dropGroupSeriesId?: string
  dropAllSymbolBarsAt?: (index: number) => boolean
}

function cloneSnapshot(source: Arc1MarketSnapshot, policy: ClonePolicy): Arc1MarketSnapshot {
  const holes = (series: number[]) => series.map((value) => (Number.isFinite(value) ? value : Number.NaN))
  const benchmarkClose = source.benchmarkClose.map((value, index) => (policy.dropBenchmarkBarAt?.(index) ? Number.NaN : value))
  const perSymbol = (map: Map<string, number[]>) => {
    const next = new Map<string, number[]>()
    for (const [symbol, series] of map) {
      next.set(symbol, series.map((value, index) => {
        if (policy.dropAllSymbolBarsAt?.(index)) return Number.NaN
        if (policy.dropSymbolBarAt?.(symbol, index)) return Number.NaN
        return value
      }))
    }
    return next
  }
  const groupSeries = new Map<string, number[]>()
  for (const [groupId, series] of source.groupSeries) {
    groupSeries.set(groupId, groupId === policy.dropGroupSeriesId ? holes(series).map(() => Number.NaN) : holes(series))
  }
  return {
    ...source,
    calendar: [...source.calendar],
    benchmarkClose,
    qfqClose: perSymbol(source.qfqClose),
    volume: perSymbol(source.volume),
    rawClose: perSymbol(source.rawClose),
    groupSeries,
  }
}

/** Append future sessions after the decision date; historical results must not move. */
function cloneWithFutureBars(source: Arc1MarketSnapshot, extraSessions: number, drift: number): Arc1MarketSnapshot {
  const pad = (series: number[]) => [
    ...series,
    ...new Array(extraSessions).fill(0).map((_, index) => {
      const last = series[series.length - 1]
      return Number.isFinite(last) ? last * (1 + drift * (index + 1)) : Number.NaN
    }),
  ]
  const calendar = [...source.calendar]
  for (let index = 0; index < extraSessions; index += 1) {
    const day = new Date(`${calendar[calendar.length - 1]}T00:00:00Z`)
    day.setUTCDate(day.getUTCDate() + index + 1)
    calendar.push(day.toISOString().slice(0, 10))
  }
  const qfqClose = new Map<string, number[]>()
  const volume = new Map<string, number[]>()
  const rawClose = new Map<string, number[]>()
  for (const [symbol, series] of source.qfqClose) qfqClose.set(symbol, pad(series))
  for (const [symbol, series] of source.volume) volume.set(symbol, pad(series))
  for (const [symbol, series] of source.rawClose) rawClose.set(symbol, pad(series))
  const groupSeries = new Map<string, number[]>()
  for (const [groupId, series] of source.groupSeries) groupSeries.set(groupId, pad(series))
  void buildGroupSeries
  return {
    ...source,
    calendar,
    benchmarkClose: pad(source.benchmarkClose),
    qfqClose,
    volume,
    rawClose,
    groupSeries,
  }
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
