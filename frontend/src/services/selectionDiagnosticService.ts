import type { SelectionDiagnosticView } from '../../../backend/src/research/equity-leader-grid-backtest/results-product/selection-diagnostic'

export type { SelectionDiagnosticView }
export const SELECTION_ENDPOINT = '/api/v1/research/equity-leader/selection-diagnostic'
const SEAL = 'ca044061613b8f64aa2d0c71c5b8fce8fa49ed29c4afdff8723def6b684e9a12'
const RESULT = '19c240ca1810ace78d34a02eddf6c6b389717665773ea9764c2fd797f65aef24'
const SPEC = '1afd1ae0f08a41577d426822a195c292cdfe0ecd6553b674f9032a09882b556e'
const IDS = ['r15-band6', 'c4-overheat-only-stock-ablation']
const requireValue = (ok: unknown): void => { if (!ok) throw Error('诊断响应身份、结构或资格不符，已停止展示。') }
const finiteOrNull = (v: unknown): boolean => v === null || typeof v === 'number' && Number.isFinite(v)
const count = (v: unknown): boolean => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0
const object = (v: unknown): v is Record<string, any> => v !== null && typeof v === 'object' && !Array.isArray(v)

/** Boundary validation only; no research formula, inferred missing value or fallback. */
export function assertSelectionDiagnostic(value: unknown): asserts value is SelectionDiagnosticView {
  requireValue(object(value)); const v = value as Record<string, any>
  requireValue(Object.keys(v).sort().join(',') === ['schemaVersion','kind','unit','identity','window','metrics','coverage','comparison','rankComparisonSummary','decision','limitations','configDiff'].sort().join(','))
  requireValue(v.schemaVersion === 'leader.selection-presentation.v1' && v.kind === 'selection-score-diagnostic' && v.unit === 'fraction')
  requireValue(object(v.identity) && v.identity.sealSha256 === SEAL && v.identity.resultSha256 === RESULT && v.identity.inputSpecSha256 === SPEC)
  requireValue(object(v.window) && v.window.start === '2021-10-28' && v.window.end === '2026-10-28' && v.window.targetSessions === 1212 && v.window.warmupPriorSessions === 120)
  requireValue(Array.isArray(v.metrics) && v.metrics.length === 42)
  const expected = new Set(IDS.flatMap(id => [5,20,60].flatMap(h => [null,2021,2022,2023,2024,2025,2026].map(y => `${id}/${h}/${y}`))))
  for (const m of v.metrics) {
    requireValue(object(m)); const key = `${m.configId}/${m.horizon}/${m.decisionYear}`
    requireValue(typeof m.configId === 'string' && [5,20,60].includes(m.horizon) && (m.decisionYear === null || typeof m.decisionYear === 'number' && [2021,2022,2023,2024,2025,2026].includes(m.decisionYear)))
    requireValue(expected.delete(key) && m.partialYear === [2021,2026].includes(m.decisionYear))
    requireValue(['decisionDates','signalAvailableDates','tailDates','nonTailObservablePairs','availableNonTailPairs','zeroVolumeEndpointLabels'].every(k => count(m[k])))
    requireValue(typeof m.labelCoverage === 'number' && m.labelCoverage >= 0 && m.labelCoverage <= 1 && finiteOrNull(m.meanSpearmanIc) && finiteOrNull(m.meanTopMinusPool))
    requireValue(object(m.statistics) && Object.keys(m.statistics).sort().join(',') === ['spearmanIc','topMean','bottomMean','poolMean','topMinusBottom','topMinusPool'].sort().join(','))
    for (const s of Object.values(m.statistics) as Record<string, unknown>[]) requireValue(object(s) && ['mean','median','positiveFraction'].every(k=>finiteOrNull(s[k])) && count(s.validDates) && count(s.invalidDates))
  }
  requireValue(expected.size === 0)
  const c = v.coverage
  requireValue(object(c) && c.motherCount === 100 && c.expectedTargetSessions === 1212 && c.processedDecisionSessions === 1212 && c.expectedMotherDatePairsPerConfig === 121200 && c.scoredRows === 240640 && Array.isArray(c.configs) && c.configs.length === 2)
  requireValue(c.configs.map((x:Record<string,unknown>)=>x.configId).join(',') === IDS.join(','))
  for (const x of c.configs) {
    requireValue(x.signalAvailableDates === 1212 && x.observableStockDatePairs === 120320 && x.missingStockDatePairs === 880 && Array.isArray(x.signalUnavailableDates) && x.signalUnavailableDates.length === 0 && Array.isArray(x.missingSymbolsByDate))
    for (const d of x.missingSymbolsByDate) requireValue(typeof d.decisionDate === 'string' && Array.isArray(d.missing) && d.missing.every((s:Record<string,unknown>)=>typeof s.symbol === 'string' && typeof s.reason === 'string'))
  }
  requireValue(object(c.sourceFlags) && c.sourceFlags.historicalPIT === false && c.sourceFlags.economicReady === false && c.sourceFlags.listingDerivedNotPIT === true)
  requireValue(Array.isArray(v.comparison) && v.comparison.length === 1212)
  let prior = ''
  for (const r of v.comparison) {
    requireValue(object(r) && typeof r.decisionDate === 'string' && r.decisionDate > prior && r.decisionDate >= v.window.start && r.decisionDate <= v.window.end)
    requireValue(count(r.commonObservableCount) && r.commonObservableCount <= 100 && object(r.scoreRankCorrelation) && finiteOrNull(r.scoreRankCorrelation.value) && (r.scoreRankCorrelation.reason === null || typeof r.scoreRankCorrelation.reason === 'string') && finiteOrNull(r.topJaccard) && ['topOverlapCount','topUnionCount','rankChangedCount'].every(k=>count(r[k])))
    prior = r.decisionDate
  }
  requireValue(object(v.rankComparisonSummary) && ['meanCrossArmRankCorrelation','meanTopJaccard','meanRankChangedCount'].every(k=>finiteOrNull(v.rankComparisonSummary[k])))
  requireValue(object(v.decision) && v.decision.status === 'INSUFFICIENT_EVIDENCE' && v.decision.economicQualification === false && v.decision.annualFivePercentTwentyPercentGateAssessed === false && v.decision.coverageSufficient === true)
  requireValue(object(v.limitations))
  for (const [k,wanted] of Object.entries({retrospectiveFixedPool:true,historicalPit:false,outOfSample:false,fullMarket:false,realTotalReturn:false,portfolioNav:false,afterCostReturn:false,actualDrawdown:false,ordersCreated:0,networkRequests:0,productionAccess:false,overlappingLabels:true,zeroVolumeDoesNotProveTradeability:true,originalActionAdmissionUnchanged:true})) requireValue(v.limitations[k] === wanted)
  requireValue(object(v.configDiff) && v.configDiff.notACompleteStrategyComparison === true && Array.isArray(v.configDiff.fullConfigs) && v.configDiff.fullConfigs.map((x:Record<string,unknown>)=>x.id).join(',') === IDS.join(',') && Array.isArray(v.configDiff.differences))
}

export async function fetchSelectionDiagnostic(signal: AbortSignal): Promise<SelectionDiagnosticView> {
  const response = await fetch(SELECTION_ENDPOINT, { method:'GET', signal, credentials:'omit', cache:'no-store', redirect:'error' })
  if (!response.ok) throw Error(`选股诊断读取失败（HTTP ${response.status}），未展示旧结果。`)
  if (!(response.headers.get('content-type') ?? '').includes('application/json')) throw Error('诊断响应格式错误。')
  const text = await response.text()
  if (text.length > 1024*1024) throw Error('诊断响应超出只读展示上限。')
  const value: unknown = JSON.parse(text); assertSelectionDiagnostic(value); return value
}

/** Display conversion only. Original fraction is always preserved in the tooltip. */
export function diagnosticText(value: number | null, points = false): string {
  return value === null ? '无证据' : `${(value * (points?100:1)).toFixed(4)}${points?' 个百分点':''}`
}
