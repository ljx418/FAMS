import { createHash } from 'node:crypto'
import { candidates, hierarchicalEquityRotationResearchService, simulate, stabilitySummary, type Params } from './hierarchicalEquityRotationResearchService.js'

// Changes and training objective are fixed before looking at the later half.
export const optimizationRounds: Array<{ name: string; hypothesis: string; variants: Array<Partial<Params> & { name: string }> }> = [
  { name: 'R1 资金利用与准入', hypothesis: '用趋势广度与可投资行业数分配资金，减轻多重门限造成的长期低仓位。', variants: [
    { name: '有效行业分配', fundedAllocation: true },
    { name: '广度仓位门', adaptiveGate: true, fundedAllocation: true },
    { name: '广度门与早期准入', adaptiveGate: true, fundedAllocation: true, relaxedEntry: true },
    { name: '结构行情保留小仓', adaptiveGate: true, fundedAllocation: true, relaxedEntry: true, exposure: { strong: .9, riskOn: .75, recovery: .45, riskOff: .10 } },
  ] },
  { name: 'R2 行业轮动消融', hypothesis: '比较相同框架内的动量、项目日频RRG及二者交集，确认行业选择增益。', variants: [
    { name: '日频RRG', groupMode: 'rrg' },
    { name: '动量与RRG交集', groupMode: 'hybrid' },
    { name: '三行业动量', groupMode: 'momentum', topGroups: 3, maxGroup: .34 },
    { name: '放宽绝对行业过滤', groupMode: 'broad', topGroups: 4, stocksPerGroup: 1, maxGroup: .25, maxPosition: .23 },
  ] },
  { name: 'R3 核心仓与止盈', hypothesis: '扩大持有缓冲、延后分批止盈、减少碎片交易，保留主升浪。', variants: [
    { name: '40/70%延迟分批', profitTiers: 'delayed' },
    { name: '仅移动止盈对照', profitTiers: 'none' },
    { name: '持有趋势缓冲', holdTrend: true, profitTiers: 'delayed', tradeBand: .03 },
    { name: '宽止盈双周核心仓', holdTrend: true, profitTiers: 'delayed', tradeBand: .03, rebalanceDays: 10, trailingActivation: .25, trailingDrawdown: .16 },
  ] },
  { name: 'R4 个股选择', hypothesis: '比较风险调整动量与早期趋势，避免只按已涨幅追逐高波动股票。', variants: [
    { name: '风险调整动量', stockScore: 'riskAdjusted' },
    { name: '早期加速与过热惩罚', stockScore: 'earlyTrend' },
    { name: '风险调整与早期准入', stockScore: 'riskAdjusted', relaxedEntry: true },
    { name: '早期评分与持有缓冲', stockScore: 'earlyTrend', relaxedEntry: true, holdTrend: true },
  ] },
  { name: 'R5 分散与风险恢复', hypothesis: '增加行业分散、日度风险收缩或永久峰值减仓，抑制不利起点损失。', variants: [
    { name: '三行业双龙头', topGroups: 3, stocksPerGroup: 2, maxPosition: .18, maxGroup: .34, fundedAllocation: true },
    { name: '四行业双龙头', topGroups: 4, stocksPerGroup: 2, maxPosition: .14, maxGroup: .26, fundedAllocation: true },
    { name: '日度风控与波动预算', stable: true, volatilityTarget: .14, portfolioBrake: .08, portfolioExit: .14 },
    { name: '永久回撤约束恢复', stable: true, defensiveRecovery: true, portfolioBrake: .08, portfolioExit: .14 },
    { name: '固定调仓日历', fixedCalendar: true },
  ] },
]

export async function runEquityOptimization(progress: (event: unknown) => Promise<void> = async () => {}) {
  const data = await hierarchicalEquityRotationResearchService.prepareData()
  const { prepared, benchmark, groupSeries, start, end, count, trainEnd, validationEnd } = data
  const trainingOffsets = [0, 21, 42, 63, 84].filter(offset => start + offset + 251 <= trainEnd)
  const cache = new Map<string, { score: number; stability: ReturnType<typeof stabilitySummary> }>()
  const evaluateTraining = (params: Params) => {
    const key = JSON.stringify(params); const cached = cache.get(key); if (cached) return cached
    const runs = trainingOffsets.map(offset => simulate(prepared, benchmark, groupSeries, params, start + offset, start + offset + 251))
    const stability = stabilitySummary(runs)
    const score = .5 * stability.medianAnnualizedPercent + .5 * stability.worstAnnualizedPercent - .5 * stability.annualizedDispersion - 2 * Math.max(0, stability.worstDrawdownPercent - 20)
    const result = { score, stability }; cache.set(key, result); return result
  }
  let incumbent: Params = { ...candidates[3], name: 'V3修正基线', id: 'baseline' }
  const baseParams = incumbent
  const trainingRounds: Array<{ round: number; name: string; hypothesis: string; improved: boolean; selected: Params; ranking: Array<{ params: Params; score: number; stability: ReturnType<typeof stabilitySummary> }> }> = []
  // All five rounds finish their training selection before any later-period evaluation.
  for (const [index, round] of optimizationRounds.entries()) {
    const variants = [incumbent, ...round.variants.map((variant, i) => ({ ...incumbent, ...variant, id: `r${index + 1}-${i + 1}` }))]
    const ranking = variants.map(params => ({ params, ...evaluateTraining(params) })).sort((a, b) => b.score - a.score)
    const selected = ranking[0].params; const improved = selected.id !== incumbent.id
    trainingRounds.push({ round: index + 1, name: round.name, hypothesis: round.hypothesis, improved, selected, ranking })
    incumbent = selected
    await progress({ stage: 'training', round: index + 1, improved, selected: selected.id, training: ranking[0].stability })
  }
  const evaluateLater = (params: Params) => {
    const full = simulate(prepared, benchmark, groupSeries, params, start, end)
    const later = simulate(prepared, benchmark, groupSeries, params, trainEnd + 1, end)
    const lastQuarter = simulate(prepared, benchmark, groupSeries, params, validationEnd + 1, end)
    const stress = simulate(prepared, benchmark, groupSeries, params, start, end, 20)
    const entryWindows = Array.from({ length: Math.floor((count - 252) / 21) + 1 }, (_, index) => start + index * 21).map(entry => {
      const run = simulate(prepared, benchmark, groupSeries, params, entry, entry + 251)
      return { startDate: benchmark[entry].date, endDate: benchmark[entry + 251].date, metrics: run.metrics }
    })
    const stability = stabilitySummary(entryWindows)
    const gate = {
      fullAnnualized20: (full.metrics.annualizedReturnPercent || 0) >= 20,
      fullDrawdown20: full.metrics.maxDrawdownPercent <= 20,
      laterAnnualized20: (later.metrics.annualizedReturnPercent || 0) >= 20,
      laterDrawdown20: later.metrics.maxDrawdownPercent <= 20,
      medianEntryAnnualized20: stability.medianAnnualizedPercent >= 20,
      worstEntryNonNegative: stability.worstAnnualizedPercent >= 0,
      everyEntryDrawdown20: stability.worstDrawdownPercent <= 20,
      positiveWindows75: stability.positiveWindowPercent >= 75,
      lastQuarterPositive: lastQuarter.metrics.totalReturnPercent > 0,
      stressPositive: stress.metrics.totalReturnPercent > 0,
    }
    return { full: full.metrics, later: later.metrics, lastQuarter: lastQuarter.metrics, stress: stress.metrics, stability, entryWindows,
      curves: { full: full.curve, later: later.curve }, contribution: full.groupContribution, trades: full.trades, gates: gate, achievedRetrospectiveTargets: Object.values(gate).every(Boolean) }
  }
  const baseline = evaluateLater(baseParams)
  const evaluated = new Map<string, ReturnType<typeof evaluateLater>>([[baseParams.id, baseline]])
  const rounds = []
  for (const round of trainingRounds) {
    let result = evaluated.get(round.selected.id)
    if (!result) { result = evaluateLater(round.selected); evaluated.set(round.selected.id, result) }
    rounds.push({ ...round, result })
    await progress({ stage: 'evaluation', round: round.round, full: result.full, later: result.later, stability: result.stability, targetsPassed: result.achievedRetrospectiveTargets })
  }
  const datasetHash = createHash('sha256').update(JSON.stringify({ benchmark, prepared })).digest('hex')
  return { schemaVersion: 'fams.equity-optimization.v1', generatedAt: new Date().toISOString(), datasetHash,
    period: { startDate: benchmark[start].date, endDate: benchmark[end].date, trainEnd: benchmark[trainEnd].date, laterStart: benchmark[trainEnd + 1].date },
    protocol: { rounds: 5, newCandidates: optimizationRounds.reduce((sum, round) => sum + round.variants.length, 0), trainingOffsets, trainingWindowDays: 252,
      selection: '前50%内5个不同起点的一年窗口；0.5中位年化+0.5最差年化−0.5离散度−2×超20%回撤；全部训练选择冻结后才运行后验检验。',
      limitations: ['当前龙头池有幸存者偏差', '全部历史曾被查看，后验结果不能证明未知样本外稳定性', '未完整模拟原价复权转换、涨跌停、科创板最小交易单位', '滚动窗口相互重叠，不是独立统计样本', '五轮是研究次数，不等于目标达成'] },
    baseline, rounds, selected: incumbent, selectedResult: rounds.at(-1)!.result,
    status: rounds.at(-1)!.result.achievedRetrospectiveTargets ? 'retrospective_targets_met_forward_verification_required' : 'targets_not_met',
  }
}
