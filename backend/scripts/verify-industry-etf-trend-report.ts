import assert from 'node:assert/strict'

const response = await fetch('http://127.0.0.1:4000/api/v1/backtest/custom-industry-rotation/latest?userId=default')
assert.ok(response.ok)
const report = await response.json() as any
assert.equal(report.research.defaultVariant, 'adaptive_crash_overlay_v17c')
assert.equal(report.strategy.parameters.family, 'adaptive_main_wave_rrg')
assert.equal(report.strategy.name, 'A股行业ETF轮动策略')
assert.equal(report.variants.length, 5)
let checkedDays = 0, checkedTrades = 0
for (const variant of report.variants) for (const path of variant.entrySensitivity.paths) {
  let cash = path.metrics.initialCapital
  for (const slice of path.dailySlices) {
    for (const t of path.trades.filter((t: any) => t.date === slice.date)) {
      assert.ok(t.signalDate < t.date)
      assert.equal(t.quantity % 100, 0)
      assert.equal(t.fee, 10)
      cash += (t.side === 'buy' ? -t.grossAmount : t.grossAmount) - t.fee
      if (variant.id === 'trend' && t.side === 'buy') {
        const d = path.diagnostics.find((d: any) => d.date === t.date)
        assert.equal(d.positiveRrg, 1, 'market filter must permit every entry, including reentry')
        assert.equal(d.priceEligible, 1, 'all trend buys use weekly signals')
        assert.ok(!path.trades.some((s: any) => s.date === t.date && s.symbol === t.symbol && s.side === 'sell'))
      }
      if (['guarded_rrg', 'main_wave_rrg', 'adaptive_main_wave_rrg'].includes(variant.parameters.family) && t.side === 'buy') {
        const d = path.diagnostics.find((d: any) => d.date === t.date)
        assert.ok(d, 'guarded RRG buys retain signal diagnostics')
        assert.ok(!path.trades.some((s: any) => s.date === t.date && s.symbol === t.symbol && s.side === 'sell'))
      }
      checkedTrades++
    }
    assert.ok(Math.abs(cash - slice.cash) < 1, 'rounded trade ledger reconciles to cash')
    assert.ok(slice.cash >= 0)
    assert.ok(slice.positions.length <= (variant.parameters.maximumPositions || (variant.id === 'trend' ? 3 : 4)))
    assert.ok(Math.abs(slice.equity - slice.cash - slice.positions.reduce((s: number, p: any) => s + p.marketValue, 0)) < .04)
    checkedDays++
  }
  assert.equal(path.metrics.totalFees, path.trades.length * 10)
  assert.equal(path.metrics.finalCapital, path.dailySlices.at(-1).equity)
}
for (const failure of [report.adaptiveMainWaveResearch.mainFailures, report.adaptiveMainWaveResearch.worstStartFailures]) {
  const adaptiveBase = report.variants.find((variant: any) => variant.id === 'adaptive_main_wave_rrg')
  const path = adaptiveBase.entrySensitivity.paths.find((p: any) => p.metrics.startDate === failure.startDate)
  const e = failure.episodes[0]
  if (!e) continue
  const peak = e.peakIndex >= 0 ? path.equityCurve[e.peakIndex].equity : path.metrics.initialCapital
  const loss = path.equityCurve[e.troughIndex].equity - peak
  assert.ok(Math.abs(loss - failure.attribution.reduce((s: number, a: any) => s + a.pnl, 0)) < 1)
}
if (report.dataQuality.snapshotHash === '026b36e58fbe4dad7651c32ca38ddd1041cd59b0907c0bf766f67bf21f07b7e4') {
  assert.equal(report.variants.find((v: any) => v.id === 'baseline').main.metrics.finalCapital, 114532.8)
  assert.equal(report.variants.find((v: any) => v.id === 'optimized').main.metrics.finalCapital, 117620.97)
}
assert.equal(report.adaptiveMainWaveResearch.assessment.mainMeetsAnnualTarget, false)
assert.equal(report.adaptiveMainWaveResearch.assessment.mainMeetsDrawdownTarget, false)
assert.equal(report.adaptiveMainWaveResearch.assessment.allStartWorstDrawdownWithinTarget, false)
assert.equal(report.study.sourceStudyTargetCount, 39)
assert.ok(report.adaptiveMainWaveResearch.registry.total >= 39)
assert.equal(report.adaptiveMainWaveResearch.registry.policyCoverage.length, 16)
assert.ok(report.adaptiveMainWaveResearch.registry.policyCoverage.some((item: any) => item.area === '量子科技' && item.coverage === 'monitor_no_pure_etf'))
assert.ok(report.adaptiveMainWaveResearch.mainWaveRecall.qualifyingEventCount >= 30)
assert.ok(report.adaptiveMainWaveResearch.mainWaveRecall.participationRecallPercent > 0)
assert.ok(report.adaptiveMainWaveResearch.executionEvidence.pyramidTradeCount > 0)
assert.ok(report.adaptiveMainWaveResearch.executionEvidence.profitTakingTradeCount > 0)
assert.equal(report.adaptiveMainWaveResearch.highWaveCandidates.length, 6)
assert.equal(report.adaptiveMainWaveResearch.repairCandidates.length, 16)
const highWave = Object.fromEntries(report.adaptiveMainWaveResearch.highWaveCandidates.map((candidate: any) => [candidate.id, candidate]))
assert.equal(highWave.adaptive_growth_12.passesReviewLine, false)
assert.equal(highWave.adaptive_peak_16.passesReviewLine, false)
assert.equal(highWave.adaptive_peak_20.passesReviewLine, true)
assert.equal(report.adaptiveMainWaveResearch.recommendation.variantId, 'adaptive_main_wave_rrg')
assert.equal(report.adaptiveMainWaveResearch.recommendation.status, 'crash_overlay_v17c_researched_not_promoted')
assert.equal(report.adaptiveMainWaveResearch.repairAssessment.promotedVariantId, null)
const crashDefense = report.adaptiveMainWaveResearch.crashDefenseResearch
assert.equal(crashDefense.id, 'adaptive_crash_defense_v13a')
assert.equal(crashDefense.status, 'research_candidate_not_promoted')
assert.equal(crashDefense.crashRiskAssessment.stressMatrix.immediateShock.length, 12)
assert.equal(crashDefense.crashRiskAssessment.stressMatrix.stagedDeRisking.length, 12)
assert.ok(crashDefense.crashRiskAssessment.stressMatrix.worstImmediateLossPercent > 50)
assert.ok(crashDefense.main.annualizedReturnPercent < report.main.metrics.annualizedReturnPercent)
assert.ok(crashDefense.main.maxDrawdownPercent > report.main.metrics.maxDrawdownPercent)
assert.ok(!report.variants.some((variant: any) => variant.id === 'adaptive_crash_defense_v13a'))
const dynamic = report.adaptiveMainWaveResearch.dynamicUtilizationResearch
assert.equal(dynamic.id, 'adaptive_dynamic_utilization_v14')
assert.equal(dynamic.status, 'full_backtest_complete_not_forward_validated')
assert.equal(dynamic.comparisons.length, 8)
assert.ok(dynamic.crashRiskAssessment.observedExposure.maximumPercent >= 85)
assert.ok(dynamic.main.averageExposurePercent > report.main.metrics.averageExposurePercent)
assert.ok(dynamic.main.annualizedReturnPercent < report.main.metrics.annualizedReturnPercent)
assert.ok(dynamic.main.maxDrawdownPercent > report.main.metrics.maxDrawdownPercent)
assert.ok(report.variants.some((variant: any) => variant.id === 'adaptive_dynamic_utilization_v14'))
const probe = report.adaptiveMainWaveResearch.fastTrackProbeResearch
assert.equal(probe.id, 'adaptive_fast_track_probe_v15')
assert.equal(probe.status, 'full_backtest_complete_not_forward_validated')
assert.equal(probe.comparisons.length, 10)
assert.ok(probe.executionEvidence.probeEntryCount > 0)
assert.ok(probe.executionEvidence.probePromotionCount > 0)
assert.ok(probe.main.annualizedReturnPercent < report.main.metrics.annualizedReturnPercent)
assert.ok(probe.validation.totalReturnPercent > 10)
assert.equal(probe.recall.timelyRecallPercent, report.adaptiveMainWaveResearch.mainWaveRecall.timelyRecallPercent)
assert.ok(report.variants.some((variant: any) => variant.id === 'adaptive_fast_track_probe_v15'))
const v16 = report.adaptiveMainWaveResearch.styleQualitySatelliteResearch
assert.equal(v16.id, 'adaptive_style_quality_satellite_v16')
assert.equal(v16.status, 'full_backtest_complete_not_forward_validated')
assert.equal(v16.comparisons.length, 8)
assert.ok(v16.executionEvidence.satelliteEntryCount > 0)
assert.ok(v16.executionEvidence.satellitePromotionCount > 0)
assert.ok(v16.main.annualizedReturnPercent < report.main.metrics.annualizedReturnPercent)
assert.ok(v16.main.maxDrawdownPercent > report.main.metrics.maxDrawdownPercent)
assert.ok(v16.comparisonToV10.totalReturnDifferencePercent < 0)
assert.equal(v16.acceptance.fullPeriodCagrAtLeastV10, false)
assert.equal(v16.acceptance.validationReturnAtLeastV10, false)
assert.equal(v16.acceptance.timelyRecallAtLeast18Percent, false)
assert.ok(report.variants.some((variant: any) => variant.id === 'adaptive_style_quality_satellite_v16'))
const v17 = report.adaptiveMainWaveResearch.crashOverlayResearch
assert.equal(v17.id, 'adaptive_crash_overlay_v17c')
assert.equal(v17.status, 'full_backtest_complete_not_crash_validated')
assert.equal(v17.comparisons.length, 8)
assert.ok(v17.executionEvidence.crisisExitTradeCount > 0)
assert.ok(v17.executionEvidence.crisisExitDates.includes('2025-04-07'))
assert.ok(v17.main.annualizedReturnPercent < report.main.metrics.annualizedReturnPercent)
assert.ok(v17.main.maxDrawdownPercent > report.main.metrics.maxDrawdownPercent)
assert.ok(v17.summary.worstDrawdownPercent < report.entrySensitivity.summary.worstDrawdownPercent)
assert.equal(v17.acceptance.fullPeriodCagrAtLeast9Percent, false)
assert.equal(v17.acceptance.maximumDrawdownWithin12Point5Percent, false)
assert.equal(v17.acceptance.stagedThirtyPercentGrowthBetaLossWithin10Percent, true)
assert.equal(v17.acceptance.thirtyPercentCrashHistoricallyObserved, false)
assert.ok(report.variants.some((variant: any) => variant.id === 'adaptive_crash_overlay_v17c'))
assert.ok(!report.variants.some((variant: any) => variant.id === 'adaptive_hybrid_v11'))
assert.equal(report.adaptiveMainWaveResearch.crashRiskAssessment.status, 'not_proven_for_30pct_crash')
assert.equal(report.adaptiveMainWaveResearch.crashRiskAssessment.historicalCoverage.includesThirtyPercentCrash, false)
assert.ok(report.adaptiveMainWaveResearch.crashRiskAssessment.syntheticImmediateShock.accountLossAtP95ExposureBeta1Percent > 10)
assert.equal(report.adaptiveMainWaveResearch.crashRiskAssessment.controls.hardLossCeiling, false)
assert.ok(report.adaptiveMainWaveResearch.failureScenarios.some((item: any) => item.name.includes('30%级')))
assert.ok(report.variants.every((variant: any) => variant.crashRiskAssessment))
const repairs = Object.fromEntries(report.adaptiveMainWaveResearch.repairCandidates.map((candidate: any) => [candidate.id, candidate]))
assert.ok(repairs.adaptive_repair_recovery45.main.totalReturnPercent > report.main.metrics.totalReturnPercent)
assert.ok(repairs.adaptive_repair_recovery45.main.maxDrawdownPercent > report.main.metrics.maxDrawdownPercent)
assert.ok(repairs.adaptive_hybrid_v11.summary.worstDrawdownPercent < report.entrySensitivity.summary.worstDrawdownPercent)
assert.ok(repairs.adaptive_hybrid_v11.main.totalReturnPercent < report.main.metrics.totalReturnPercent)
assert.ok(report.main.metrics.totalReturnPercent > highWave.adaptive_rank_weighted.main.totalReturnPercent)
console.log(JSON.stringify({ status: 'passed', checkedDays, checkedTrades, variants: report.variants.length, main: report.main.metrics.finalCapital, backtestId: report.backtestId }))
