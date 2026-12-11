/**
 * FSI-1: generate the C4 forward-shadow MODEL PORTFOLIO STATE seed.
 *
 * Why this exists
 * ---------------
 * The first forward observation needs the state the ARC-1 model portfolio was in at
 * the research freeze date. The packaged ARC-1 cells stop at 2026-10-12, four sessions
 * before the freeze, so the terminal state has to be advanced to the freeze date.
 *
 * The ARC-1 final package is authoritative and may not be modified, so this script:
 *
 *   1. reuses the package's OWN frozen dataset, locks, engine and candidate configs;
 *   2. runs ONE deterministic replay per candidate (C4 and the r15-band6 control) over
 *      the same window the canonical matrix used, extended to the freeze date;
 *   3. does NOT run the 2,832-cell matrix, does NOT search parameters and does NOT
 *      re-fetch a single price;
 *   4. writes only a SMALL terminal-state seed into the main repository.
 *
 * The seed carries the source hashes so the state can always be traced back to the
 * package it came from.
 *
 * Usage:
 *   node node_modules/tsx/dist/cli.mjs scripts/fsi1-generate-arc1-model-state.ts
 *
 * Optional: ARC1_PACKAGE_ROOT=<path> to point at another copy of the package.
 */
import { createHash } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const BACKEND_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE_ROOT = process.env.ARC1_PACKAGE_ROOT
  ?? '/mnt/c/workSpace/financial-asset-manager/.equity-agent-staging/research-orchestrator-2026-10-14/codex-stage-arc-1-final-aligned'
const OUTPUT = join(BACKEND_ROOT, 'config/asset-strategies/c4-forward-model-state.json')

const CANDIDATES = ['c4-overheat-only-stock-ablation', 'r15-band6'] as const
/** The canonical window start, reused verbatim so the state is the matrix's own state. */
const WINDOW_START_INDEX = 531
const COST_ID = '5bp'
const SCENARIO_ID = 'base'

const sha256 = (value: string | Buffer) => createHash('sha256').update(value).digest('hex')

type Arc1Module = Record<string, any>

async function loadArc1Engine(): Promise<Arc1Module> {
  const engineUrl = new URL(`file://${join(PACKAGE_ROOT, 'changed-files/engine/execution-engine.mjs')}`).href
  const adapterUrl = new URL(`file://${join(PACKAGE_ROOT, 'changed-files/engine/dataset-adapter.mjs')}`).href
  const [engine, adapter] = await Promise.all([import(engineUrl), import(adapterUrl)]) as [Arc1Module, Arc1Module]
  return { ...adapter, ...engine }
}

async function main() {
  const replayLockBytes = await readFile(join(PACKAGE_ROOT, 'REPLAY_LOCK.json'))
  const replayLock = JSON.parse(replayLockBytes.toString('utf8')) as any
  const policy = JSON.parse(await readFile(join(PACKAGE_ROOT, 'EXECUTION_POLICY_LOCK.json'), 'utf8')) as any
  const sourceLock = JSON.parse(await readFile(join(PACKAGE_ROOT, 'SOURCE_LOCK.json'), 'utf8')) as any
  const calibration = JSON.parse(await readFile(join(PACKAGE_ROOT, 'data/evidence-dataset/calendar.json'), 'utf8')) as any

  const engine = await loadArc1Engine()
  const dataset = await engine.buildDataset(PACKAGE_ROOT)
  const calendar: string[] = dataset.calendar as string[]
  const factUnitsDoc = JSON.parse(await readFile(join(PACKAGE_ROOT, 'data/evidence-dataset/fact-units.json'), 'utf8')) as any
  const intervalGrades = new Map<string, string>(factUnitsDoc.factUnits.map((unit: any) => [unit.factUnitId, unit.grade]))
  const factIndex = engine.buildFactIndex(sourceLock, intervalGrades)

  const freezeDate = replayLock.snapshotAsOf as string
  const endIndex = calendar.indexOf(freezeDate)
  if (endIndex < 0) throw new Error(`freeze date ${freezeDate} is not in the frozen calendar`)
  const startDate = calendar[WINDOW_START_INDEX]

  const cost = replayLock.costs.find((entry: any) => entry.id === COST_ID)
  const scenario = policy.executionScenarios.find((entry: any) => entry.id === SCENARIO_ID)
  if (!cost || !scenario) throw new Error('the locked cost or execution scenario is missing')

  const states: Record<string, any> = {}
  for (const candidateId of CANDIDATES) {
    const candidateEntry = replayLock.materializedCandidates.find((row: any) => row.candidateId === candidateId)
    if (!candidateEntry) throw new Error(`candidate ${candidateId} is not in REPLAY_LOCK`)

    const artifact = engine.runCell({
      dataset,
      candidate: candidateEntry.config,
      startIndex: WINDOW_START_INDEX,
      endIndex,
      cost,
      scenario,
      factIndex,
      policy,
      withStrategyTrace: true,
      identity: {
        evidenceDatasetHash: replayLock.evidenceDatasetHash,
        executionEngineHash: replayLock.executionEngineHash,
        executionPolicyHash: replayLock.executionPolicyHash,
        replayLockHash: sha256(replayLockBytes),
        artifactType: 'fsi1_forward_state_seed',
        candidateId,
        candidateConfigSha256: candidateEntry.configSha256,
      },
    }) as any

    if (artifact.status !== 'completed') {
      throw new Error(`replay for ${candidateId} did not complete: ${artifact.reasonCode ?? 'unknown'}`)
    }

    const lastDaily = artifact.dailyLedger.at(-1)
    const lastTrace = artifact.strategyDecisionTrace.at(-1)
    const risk = lastTrace.referenceRisk
    const cooldownIndex = Number(risk.portfolioCooldownUntilIndex ?? -1)
    const holdings = (lastTrace.referenceHoldingRisk ?? []).map((row: any) => ({
      symbol: row.symbol,
      quantity: row.quantity,
      signalCost: row.signalCost,
      signalPeak: row.signalPeak,
      firstSeenQfqClose: row.priorQfqClose,
      tier20Filled: row.tier20Filled === true,
      tier35Filled: row.tier35Filled === true,
    })).sort((left: any, right: any) => left.symbol.localeCompare(right.symbol))

    states[candidateId] = {
      candidateId,
      candidateConfigSha256: candidateEntry.configSha256,
      stateAsOf: freezeDate,
      decisionDateOfLastModelDecision: lastTrace.decisionDate,
      equity: lastDaily.equity,
      cash: lastDaily.cash,
      positionsMarketValue: lastDaily.positionsMarketValue,
      reportingPeak: risk.reportingPeak,
      localPeak: risk.localPeak,
      recoveryCounter: risk.recoveryConfirmationDays,
      riskState: risk.rebuildPhase,
      rebuildCounter: risk.rebuildDayCounter,
      portfolioCooldownUntilDate: cooldownIndex >= 0 ? calendar[WINDOW_START_INDEX + cooldownIndex] : null,
      holdingCount: holdings.length,
      holdings,
      traceDays: artifact.strategyDecisionTrace.length,
      fillCount: artifact.fills.length,
    }
  }

  const seed = {
    schemaVersion: 'fams.c4-forward-model-state.v1',
    stageId: replayLock.stageId,
    runId: replayLock.runId,
    researchFreezeDate: freezeDate,
    stateAsOf: freezeDate,
    window: {
      startIndex: WINDOW_START_INDEX,
      endIndex,
      startDate,
      endDate: freezeDate,
      sessionCount: endIndex - WINDOW_START_INDEX + 1,
      canonicalWindowReused: 'full window start index of REPLAY_LOCK.canonicalWindows[full]',
    },
    cost: { id: COST_ID, additionalOneWayImpactBp: cost.additionalOneWayImpactBp },
    executionScenario: { id: SCENARIO_ID, scenarioImpactBp: scenario.scenarioImpactBp, participationRate: scenario.participationRate },
    provenance: {
      packageRoot: PACKAGE_ROOT,
      replayLockFileSha256: sha256(replayLockBytes),
      evidenceDatasetHash: replayLock.evidenceDatasetHash,
      executionEngineHash: replayLock.executionEngineHash,
      executionPolicyHash: replayLock.executionPolicyHash,
      sourceLockHash: replayLock.sourceLockHash,
      generationMethod: 'single deterministic replay per candidate over the frozen dataset, extended from the canonical window end to the research freeze date',
      matrixNotRun: 'the 2,832-cell canonical matrix was NOT re-run; no parameter search was performed; no price was re-fetched',
      permissionState: {
        liveStrategyActivated: false,
        formalTradingUnlocked: false,
        autoTradeUnlocked: false,
        canCreateOrder: false,
      },
    },
    strategies: states,
  }

  await mkdir(dirname(OUTPUT), { recursive: true })
  await writeFile(OUTPUT, `${JSON.stringify(seed, null, 2)}\n`)
  console.log(JSON.stringify({
    output: OUTPUT,
    bytes: Buffer.byteLength(`${JSON.stringify(seed, null, 2)}\n`),
    freezeDate,
    c4HoldingCount: states['c4-overheat-only-stock-ablation'].holdingCount,
    baselineHoldingCount: states['r15-band6'].holdingCount,
    c4Equity: states['c4-overheat-only-stock-ablation'].equity,
  }, null, 2))
}

main().catch((error) => {
  console.error(error)
  process.exitCode = 1
})
