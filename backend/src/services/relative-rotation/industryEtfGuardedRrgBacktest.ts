import type { Bar, PreparedTarget, SimulationOutput } from './industryEtfRotationBacktestService.js'
import type { DailyEvidenceSimulationOutput, PreparedEvidenceDay } from './industryEtfDailyEvidence.js'

export const guardedRrgImplementationVersion = 'guarded_rrg_engine.v4.0'

export interface GuardedRrgParameters {
  family: 'guarded_rrg' | 'main_wave_rrg' | 'adaptive_main_wave_rrg'
  marketLongMa: number
  marketFastMa: number
  recoveryMa: number
  slopeDays: number
  assetMa: number
  assetFastMa: number
  shortMomentum: number
  longMomentum: number
  entryRank: number
  retainRank: number
  maximumPositions: number
  riskOnWeight: number
  recoveryWeight: number
  riskPerTrade: number
  maximumPositionWeight: number
  maximumWinnerWeight: number
  pyramidStepWeight: number
  pyramidTriggers: number[]
  stopLossPercent: number
  trailingActivationPercent: number
  trailingStopPercent: number
  partialProfitPercent: number
  partialProfitFraction: number
  profitTiers: Array<{ triggerPercent: number; sellFraction: number }>
  volatilityLookback: number
  volatilityRiskMultiplier: number
  portfolioThrottlePercent: number
  portfolioBrakePercent: number
  brakeCooldownDays: number
  minimumTrade: number
  slippageBps: number
  useMarketGate: boolean
  useRrgGate: boolean
  usePortfolioBrake: boolean
  useTrailingStop: boolean
  useVolatilitySizing: boolean
  rrgExitRequiresFastMaBreak: boolean
  rrgAsScore: boolean
  dailyEntry: boolean
  eventDrivenDailyEntry: boolean
  exitOnMarketRiskOff: boolean
  riskOffWeight: number
  maximumPositionsPerTheme: number
  maximumThemeWeight: number
  useRankRotation: boolean
  evaluationMaxDrawdownPercent: number
  minimumShortMomentumPercent: number
  minimumLongMomentumPercent: number
  requireLongMomentum: boolean
  maximumNewPositionsPerDay: number
  lossReentryCooldownDays: number
  rankSizingMultipliers: number[]
  enableEarlyRecovery: boolean
  earlyRecoveryWeight: number
  dailyBreadthMinimumPercent: number
  correlationLookbackDays: number
  maximumEntryCorrelation: number
  maximumCorrelatedPeers: number
  consecutiveLossLimit: number
  lossStreakCooldownDays: number
  enableMarketCrashGate: boolean
  marketWarningWeight: number
  marketWarningReturn3dPercent: number
  marketWarningReturn5dPercent: number
  marketCrisisReturn1dPercent: number
  marketCrisisReturn3dPercent: number
  marketCrisisReturn5dPercent: number
  marketCrisisCooldownDays: number
  exitOnMarketCrisis: boolean
  enableDualConfirmationCrashOverlay: boolean
  crashBreadthBelowFastMaPercent: number
  crashMedianReturn5dPercent: number
  enableAdaptiveCrashRecovery: boolean
  crashRecoveryMa: number
  crashRecoveryBreadthPercent: number
  crashRecoveryConfirmDays: number
  enableDynamicRiskOnCaps: boolean
  strongRiskOnWeight: number
  extremeRiskOnWeight: number
  strongMarketReturn20dPercent: number
  extremeMarketReturn20dPercent: number
  extremeMarketReturn60dPercent: number
  strongBreadthMinimumPercent: number
  extremeBreadthMinimumPercent: number
  enableFastTrackProbe: boolean
  fastTrackEntryRank: number
  probePositionWeight: number
  maximumProbePositions: number
  probeRiskOffWeight: number
  probeRequiresRrg: boolean
  enableIndustryBreadthRegime: boolean
  breadthRiskOnPercent: number
  breadthRecoveryPercent: number
  breadthRiskOffPercent: number
  enableMainWaveQualityScore: boolean
  minimumSatelliteQualityScore: number
  satelliteSleeveWeight: number
}

export const guardedRrgDefaults: GuardedRrgParameters = {
  family: 'guarded_rrg',
  marketLongMa: 200, marketFastMa: 50, recoveryMa: 20, slopeDays: 10,
  assetMa: 50, assetFastMa: 20, shortMomentum: 60, longMomentum: 120,
  entryRank: 4, retainRank: 6, maximumPositions: 4,
  riskOnWeight: 0.70, recoveryWeight: 0.15,
  riskPerTrade: 0.0105, maximumPositionWeight: 0.15,
  maximumWinnerWeight: 0.30, pyramidStepWeight: 0.075, pyramidTriggers: [10, 20],
  stopLossPercent: 8, trailingActivationPercent: 15, trailingStopPercent: 12,
  partialProfitPercent: 25, partialProfitFraction: 0.25,
  profitTiers: [{ triggerPercent: 25, sellFraction: .25 }],
  volatilityLookback: 20, volatilityRiskMultiplier: 6,
  portfolioThrottlePercent: 5, portfolioBrakePercent: 8,
  brakeCooldownDays: 20, minimumTrade: 3000, slippageBps: 5,
  useMarketGate: true, useRrgGate: true, usePortfolioBrake: true, useTrailingStop: true,
  useVolatilitySizing: false, rrgExitRequiresFastMaBreak: false,
  rrgAsScore: false, dailyEntry: false, eventDrivenDailyEntry: false, exitOnMarketRiskOff: true, riskOffWeight: 0,
  maximumPositionsPerTheme: 1, maximumThemeWeight: .40,
  useRankRotation: false,
  evaluationMaxDrawdownPercent: 10,
  minimumShortMomentumPercent: 0, minimumLongMomentumPercent: 0,
  requireLongMomentum: false, maximumNewPositionsPerDay: 99,
  lossReentryCooldownDays: 0,
  rankSizingMultipliers: [],
  enableEarlyRecovery: false,
  earlyRecoveryWeight: 0,
  dailyBreadthMinimumPercent: 0,
  correlationLookbackDays: 20,
  maximumEntryCorrelation: 1,
  maximumCorrelatedPeers: 99,
  consecutiveLossLimit: 0,
  lossStreakCooldownDays: 0,
  enableMarketCrashGate: false,
  marketWarningWeight: 0,
  marketWarningReturn3dPercent: 5,
  marketWarningReturn5dPercent: 5,
  marketCrisisReturn1dPercent: 4,
  marketCrisisReturn3dPercent: 7,
  marketCrisisReturn5dPercent: 10,
  marketCrisisCooldownDays: 0,
  exitOnMarketCrisis: false,
  enableDualConfirmationCrashOverlay: false,
  crashBreadthBelowFastMaPercent: 70,
  crashMedianReturn5dPercent: 6,
  enableAdaptiveCrashRecovery: false,
  crashRecoveryMa: 10,
  crashRecoveryBreadthPercent: 20,
  crashRecoveryConfirmDays: 3,
  enableDynamicRiskOnCaps: false,
  strongRiskOnWeight: .85,
  extremeRiskOnWeight: .90,
  strongMarketReturn20dPercent: 3,
  extremeMarketReturn20dPercent: 6,
  extremeMarketReturn60dPercent: 10,
  strongBreadthMinimumPercent: 20,
  extremeBreadthMinimumPercent: 30,
  enableFastTrackProbe: false,
  fastTrackEntryRank: 0,
  probePositionWeight: 0,
  maximumProbePositions: 0,
  probeRiskOffWeight: 0,
  probeRequiresRrg: true,
  enableIndustryBreadthRegime: false,
  breadthRiskOnPercent: 30,
  breadthRecoveryPercent: 18,
  breadthRiskOffPercent: 8,
  enableMainWaveQualityScore: false,
  minimumSatelliteQualityScore: 0,
  satelliteSleeveWeight: 0,
}

export const mainWaveRrgDefaults: GuardedRrgParameters = {
  ...guardedRrgDefaults,
  family: 'main_wave_rrg',
  riskOnWeight: .70, recoveryWeight: .15,
  riskPerTrade: .0105, maximumPositionWeight: .15,
  maximumWinnerWeight: .30, pyramidStepWeight: .075, pyramidTriggers: [10, 20],
  stopLossPercent: 8, trailingActivationPercent: 20, trailingStopPercent: 12,
  profitTiers: [
    { triggerPercent: 25, sellFraction: .15 },
    { triggerPercent: 50, sellFraction: .15 },
    { triggerPercent: 80, sellFraction: .20 },
  ],
  portfolioThrottlePercent: 5, portfolioBrakePercent: 8,
  volatilityRiskMultiplier: 4,
  useVolatilitySizing: true, rrgExitRequiresFastMaBreak: true,
}

export const adaptiveMainWaveRrgDefaults: GuardedRrgParameters = {
  ...mainWaveRrgDefaults,
  family: 'adaptive_main_wave_rrg',
  assetMa: 20, assetFastMa: 10, slopeDays: 5, shortMomentum: 20, longMomentum: 60,
  entryRank: 6, retainRank: 9, maximumPositions: 5,
  riskOnWeight: .65, recoveryWeight: .30, riskOffWeight: 0,
  riskPerTrade: .008, maximumPositionWeight: .10,
  maximumWinnerWeight: .25, pyramidStepWeight: .06, pyramidTriggers: [8, 16],
  stopLossPercent: 8, trailingActivationPercent: 18, trailingStopPercent: 10,
  profitTiers: [
    { triggerPercent: 25, sellFraction: .10 },
    { triggerPercent: 50, sellFraction: .15 },
    { triggerPercent: 80, sellFraction: .20 },
  ],
  brakeCooldownDays: 10,
  rrgAsScore: true, dailyEntry: true, eventDrivenDailyEntry: true, exitOnMarketRiskOff: false,
  maximumPositionsPerTheme: 2, maximumThemeWeight: .40,
  useRankRotation: true,
  evaluationMaxDrawdownPercent: 10,
}

// These candidates deliberately keep the same universe and signal definition.
// Only risk capacity and winner management become progressively more permissive,
// so the resulting return/drawdown trade-off remains auditable.
export const adaptiveGrowth12Defaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  riskOnWeight: .75, recoveryWeight: .40,
  riskPerTrade: .010, maximumPositionWeight: .12,
  maximumWinnerWeight: .30, pyramidStepWeight: .075, pyramidTriggers: [8, 16, 28],
  stopLossPercent: 9, trailingActivationPercent: 22, trailingStopPercent: 12,
  profitTiers: [
    { triggerPercent: 30, sellFraction: .08 },
    { triggerPercent: 60, sellFraction: .12 },
    { triggerPercent: 100, sellFraction: .20 },
  ],
  portfolioThrottlePercent: 7, portfolioBrakePercent: 12, brakeCooldownDays: 8,
  evaluationMaxDrawdownPercent: 15,
}

export const adaptivePeak16Defaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  riskOnWeight: .85, recoveryWeight: .50, riskOffWeight: .05,
  riskPerTrade: .011, maximumPositionWeight: .14,
  maximumWinnerWeight: .32, pyramidStepWeight: .085, pyramidTriggers: [8, 16, 28],
  stopLossPercent: 10, trailingActivationPercent: 24, trailingStopPercent: 13,
  profitTiers: [
    { triggerPercent: 40, sellFraction: .08 },
    { triggerPercent: 75, sellFraction: .12 },
    { triggerPercent: 120, sellFraction: .20 },
  ],
  portfolioThrottlePercent: 9, portfolioBrakePercent: 15, brakeCooldownDays: 7,
  maximumThemeWeight: .45,
  evaluationMaxDrawdownPercent: 17,
}

export const adaptivePeak20Defaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  riskOnWeight: .90, recoveryWeight: .60, riskOffWeight: .05,
  riskPerTrade: .012, maximumPositionWeight: .15,
  maximumWinnerWeight: .35, pyramidStepWeight: .09, pyramidTriggers: [8, 16, 28],
  stopLossPercent: 10, trailingActivationPercent: 25, trailingStopPercent: 15,
  profitTiers: [
    { triggerPercent: 50, sellFraction: .08 },
    { triggerPercent: 90, sellFraction: .12 },
    { triggerPercent: 140, sellFraction: .20 },
  ],
  portfolioThrottlePercent: 12, portfolioBrakePercent: 17, brakeCooldownDays: 5,
  maximumThemeWeight: .50,
  evaluationMaxDrawdownPercent: 20,
}

export const adaptiveConvictionDefaults: GuardedRrgParameters = {
  ...adaptiveGrowth12Defaults,
  assetMa: 20, assetFastMa: 10, shortMomentum: 20, longMomentum: 60,
  entryRank: 4, retainRank: 7, maximumPositions: 4,
  riskOnWeight: .75, recoveryWeight: .35, riskOffWeight: 0,
  riskPerTrade: .010, maximumPositionWeight: .13,
  maximumWinnerWeight: .32, pyramidStepWeight: .08, pyramidTriggers: [8, 16, 28],
  minimumShortMomentumPercent: 2,
  minimumLongMomentumPercent: 5,
  requireLongMomentum: true,
  maximumNewPositionsPerDay: 2,
  maximumPositionsPerTheme: 2, maximumThemeWeight: .45,
  stopLossPercent: 8, trailingActivationPercent: 22, trailingStopPercent: 12,
  portfolioThrottlePercent: 7, portfolioBrakePercent: 12, brakeCooldownDays: 8,
  evaluationMaxDrawdownPercent: 15,
}

export const adaptiveSelectiveDefaults: GuardedRrgParameters = {
  ...adaptiveGrowth12Defaults,
  entryRank: 5, retainRank: 8, maximumPositions: 5,
  minimumShortMomentumPercent: 1,
  minimumLongMomentumPercent: 0,
  requireLongMomentum: false,
  maximumNewPositionsPerDay: 2,
  lossReentryCooldownDays: 20,
  evaluationMaxDrawdownPercent: 15,
}

export const adaptiveRankWeightedDefaults: GuardedRrgParameters = {
  ...adaptiveGrowth12Defaults,
  entryRank: 5, retainRank: 8, maximumPositions: 5,
  rankSizingMultipliers: [1.25, 1.10, .90, .75, .60],
  maximumNewPositionsPerDay: 3,
  evaluationMaxDrawdownPercent: 15,
}

// V1.1 tests the failure remedies identified after the 39-ETF universe
// expansion.  It remains a research candidate until holdout and forward
// validation are satisfactory.
export const adaptiveHybridV11Defaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  enableEarlyRecovery: true,
  earlyRecoveryWeight: .15,
  dailyBreadthMinimumPercent: 12,
  maximumNewPositionsPerDay: 2,
  lossReentryCooldownDays: 7,
  correlationLookbackDays: 20,
  maximumEntryCorrelation: .82,
  maximumCorrelatedPeers: 1,
  consecutiveLossLimit: 5,
  lossStreakCooldownDays: 10,
}

// V1.3-A keeps the normal-market capacity of V1.0, but adds a fast,
// falsifiable crash state. It is a research candidate, not a promoted default.
export const adaptiveCrashDefenseV13ADefaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  recoveryWeight: .35,
  enableMarketCrashGate: true,
  marketWarningWeight: .35,
  marketWarningReturn5dPercent: 5,
  marketCrisisReturn1dPercent: 4,
  marketCrisisReturn3dPercent: 7,
  marketCrisisReturn5dPercent: 10,
  marketCrisisCooldownDays: 20,
  exitOnMarketCrisis: true,
}

export const adaptiveCrashDefenseV13AStandards = [
  '定位：V1.3-A是股灾平衡防御研究候选，不替换V1.0，不承诺最大回撤上限。',
  '正常与修复：强市仓位上限65%，修复阶段上限35%；ETF准入、RRG排序、加仓与分批止盈沿用V1.0。',
  '警戒门：沪深300近5交易日收盘跌幅达5%时，新增仓位上限降至35%；不强制瞬间再平衡已有持仓。',
  '危机门：沪深300单日跌幅达4%、3日达7%或5日达10%任一成立，下一交易日开盘尝试清仓，并禁止新仓20个交易日。',
  '账户刹车：仍保留5%回撤新仓减半、8%回撤清仓意图；与市场危机门取更严格者。',
  '成交边界：全部信号在收盘后确认，次日开盘执行；跳空、跌停、停牌与冲击成本可穿透任何阈值。',
]

// V1.4-H90 separates capacity from forced exposure. The caps are selected
// from information available at the signal close; weak ETFs are never bought
// simply to fill the portfolio.
export const adaptiveDynamicUtilizationV14Defaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  riskOnWeight: .75,
  recoveryWeight: .40,
  riskOffWeight: 0,
  enableDynamicRiskOnCaps: true,
  strongRiskOnWeight: .85,
  extremeRiskOnWeight: .90,
  strongMarketReturn20dPercent: 3,
  extremeMarketReturn20dPercent: 6,
  extremeMarketReturn60dPercent: 10,
  strongBreadthMinimumPercent: 20,
  extremeBreadthMinimumPercent: 30,
  maximumPositions: 6,
  entryRank: 8,
  retainRank: 11,
  maximumNewPositionsPerDay: 3,
  riskPerTrade: .010,
  maximumPositionWeight: .12,
  maximumWinnerWeight: .30,
  pyramidStepWeight: .075,
  pyramidTriggers: [8, 16, 28],
  maximumThemeWeight: .40,
  portfolioThrottlePercent: 7,
  portfolioBrakePercent: 12,
  brakeCooldownDays: 10,
  enableMarketCrashGate: true,
  marketWarningWeight: .35,
  marketWarningReturn5dPercent: 5,
  marketCrisisReturn1dPercent: 4,
  marketCrisisReturn3dPercent: 7,
  marketCrisisReturn5dPercent: 10,
  marketCrisisCooldownDays: 15,
  exitOnMarketCrisis: true,
  evaluationMaxDrawdownPercent: 20,
}

export const adaptiveDynamicUtilizationV14Standards = [
  '定位：V1.4-H90是动态高仓位研究候选，不是强制满仓策略；无合格ETF时保留现金，不用弱信号填仓。',
  '动态仓位：风险开启基础上限75%；沪深300近20日涨幅至少3%且合格行业广度至少20%时上限85%；近20日涨幅至少6%、近60日至少10%、广度至少30%时上限90%。',
  '恢复与防守：修复阶段上限40%；5日跌幅达到5%降至35%；单日4%、3日7%或5日10%的危机门在下一开盘发出清仓意图，并冷静15个交易日。',
  '建仓与加仓：最多6只，候选前8名、每日最多新开3只；波动预算1%，首仓最高12%；浮盈8%/16%/28%各加7.5%，单只赢家最高30%。',
  '集中度：同一产业簇最多2只、合计不超过40%；90%只是买入时总仓位上限，至少预留10%现金，持仓上涨可能使账面仓位短暂超过90%。',
  '退出与止盈：沿用8%成本止损、MA20与RRG联合退出、波动移动保护，以及25%/50%/80%分批止盈；亏损仓不补仓。',
  '账户风控：风险峰值回撤7%后新仓上限减半，12%后清仓并冷静10个交易日；阈值均在收盘确认、下一开盘成交，不能保证实际回撤不穿透。',
]

export const adaptiveFastTrackProbeV15Defaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  enableFastTrackProbe: true,
  fastTrackEntryRank: 12,
  probePositionWeight: .04,
  maximumProbePositions: 2,
  probeRiskOffWeight: 0,
  probeRequiresRrg: false,
  maximumPositions: 6,
  maximumNewPositionsPerDay: 2,
  lossReentryCooldownDays: 7,
  evaluationMaxDrawdownPercent: 15,
}

export const adaptiveFastTrackProbeV15Standards = [
  '定位：V1.5-P是V1.0上的快速准入研究候选，核心仓参数保持不变；目标是缩短“已发现主升浪但尚未实际买入”的等待时间。',
  '核心仓：沿用V1.0前6名准入、强市65%、修复期30%和首仓最高10%的风险框架；组合最多6只，以容纳最多2只观察仓。',
  '观察仓：非周度交易日出现MA20上穿或20日动量由负转正时，排名7至12可先建4%观察仓；最多2只。观察仓不要求RRG硬确认，RRG仍参与全体排序。',
  '弱市边界：观察仓和核心仓均服从V1.0大盘门，弱市禁止新开；不以提高及时率为由逆势抄底。',
  '晋升：观察仓进入核心前6名后补至正常波动预算首仓，受当日大盘仓位、主题上限、现金和整数手约束；观察仓不因未晋升而强制补仓。',
  '退出与风控：观察仓和核心仓均执行8%成本止损、MA20/RRG退出、移动保护、账户回撤刹车与7日亏损再入冷静期。',
]

// V1.6 keeps V1.0's core portfolio intact and tests three structural changes:
// an industry-breadth regime, a quality-aware rank, and a strictly capped
// satellite sleeve. It remains a candidate until it beats the frozen baseline
// across return, drawdown, holdout, costs and main-wave recall.
export const adaptiveStyleQualitySatelliteV16Defaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  enableIndustryBreadthRegime: true,
  breadthRiskOnPercent: 30,
  breadthRecoveryPercent: 18,
  breadthRiskOffPercent: 8,
  enableMainWaveQualityScore: true,
  enableFastTrackProbe: true,
  fastTrackEntryRank: 12,
  probePositionWeight: .04,
  maximumProbePositions: 2,
  probeRiskOffWeight: 0,
  probeRequiresRrg: false,
  minimumSatelliteQualityScore: 2,
  satelliteSleeveWeight: .12,
  maximumPositions: 6,
  maximumNewPositionsPerDay: 2,
  lossReentryCooldownDays: 7,
  evaluationMaxDrawdownPercent: 15,
}

export const adaptiveStyleQualitySatelliteV16Standards = [
  '定位：V1.6-SQ是结构性研究候选，V1.0核心仓保持原仓位、止损、加仓和止盈规则；候选未通过验收前不替换基线。',
  '复合市场门：沪深300趋势仍是主门；同时计算全体可用行业ETF中满足绝对趋势条件的广度。广度达到30%可确认风险开启，18%进入修复，低于8%禁止卫星仓。',
  '质量排序：在V1.0的20/60日动量与RRG坐标基础上，加入近10日动量加速度、RRG移动速度、20日波动惩罚和成交量相对20日均量；所有字段只使用信号日及以前数据。',
  '卫星仓：核心前6名之外、总排名前12名且质量分至少2分的日度突破事件可建4%观察仓；最多2只、总额度12%，风险关闭阶段不建仓。',
  '晋升与退出：卫星仓进入核心前6后才补到V1.0正常首仓；卫星与核心共用8%成本止损、MA20/RRG退出、移动保护和账户回撤刹车。',
  '数据边界：本轮风格匹配使用行业ETF广度，不声称使用中证1000、科创或创业板指数；成交额为空，因此量价质量项仅使用成交量相对自身历史。',
]

// V1.7-C leaves every normal V1.0 portfolio rule unchanged. Its only purpose
// is to test an asymmetric, low-frequency crash overlay with breadth
// confirmation and evidence-based recovery instead of a fixed long cooldown.
export const adaptiveCrashOverlayV17CDefaults: GuardedRrgParameters = {
  ...adaptiveMainWaveRrgDefaults,
  enableMarketCrashGate: true,
  enableDualConfirmationCrashOverlay: true,
  marketWarningWeight: .35,
  marketWarningReturn3dPercent: 5,
  marketWarningReturn5dPercent: 8,
  marketCrisisReturn1dPercent: 5,
  marketCrisisReturn3dPercent: 8,
  marketCrisisReturn5dPercent: 12,
  crashBreadthBelowFastMaPercent: 70,
  crashMedianReturn5dPercent: 6,
  exitOnMarketCrisis: true,
  marketCrisisCooldownDays: 3,
  enableAdaptiveCrashRecovery: true,
  crashRecoveryMa: 10,
  crashRecoveryBreadthPercent: 20,
  crashRecoveryConfirmDays: 3,
  evaluationMaxDrawdownPercent: 12.5,
}

export const adaptiveCrashOverlayV17CStandards = [
  '定位：V1.7-C仅在V1.0上叠加低频危机覆盖层；正常状态的ETF注册表、RRG排序、首仓、赢家加仓、分批止盈和个体退出完全不变。',
  '一级警戒：沪深300近3日跌幅达到5%或5日达到8%，同时行业ETF中至少70%跌破MA10或行业5日收益中位数不高于-6%，新增风险上限降至35%，不强制清仓。',
  '二级危机：沪深300单日跌幅达到5%可直接触发；或3日跌8%/5日跌12%并得到行业广度恶化确认。下一交易日开盘尝试清仓。',
  '恢复：危机后至少冷静3个交易日；沪深300站上MA10且MA10上升、近3日收益转正、合格行业广度达到20%，连续3日成立后解除危机状态。',
  '执行边界：危机判断只使用收盘及以前数据，下一开盘成交；涨跌停、停牌、跳空、折溢价和流动性冻结仍可穿透所有损失阈值。',
  '晋升门：完整期年化不低于9%、最大回撤不高于12.5%、跨起点最差回撤不高于13%、末一年收益相对V1.0退让不超过2个百分点，并单列阶梯与瞬时冲击。',
]

export const adaptiveMainWaveRrgStandards = [
  '研究定位：适应A股快速轮动，将RRG从一票否决的硬门改为排序分；新上市行业ETF在积累至少80个交易日且指标可计算后按日动态纳入。',
  '大盘仓位门：弱市不新开仓，修复阶段30%，强市65%；大盘转弱不再无条件清仓，已有持仓由个体趋势、止损和账户刹车退出。',
  '准入：ETF收盘站上MA20、MA10连续上升、近20日收益为正；每日观察，仅在上穿MA20或20日动量由负转正时即时准入，其余候选周度再平衡。RRG改为排序分，不单独禁止小仓试错。',
  '仓位：波动率风险预算0.8%，单只首仓最高10%，最多5只；同一产业簇最多2只、总仓位不超过40%，允许AI与半导体并行但防止科技集中。',
  '加仓：只对浮盈达8%、16%且仍位于合格排名的持仓，各加账户净值6%；单只最高25%，亏损仓不补仓。',
  '分批止盈：浮盈25%/50%/80%时分别卖出当前份额10%/15%/20%，保留核心仓跟随主升浪。',
  '退出：成本止损8%；连续2日跌破MA20退出；浮盈18%后使用至少10%、最高18%的波动自适应移动保护；RRG连续落后且跌破MA10时退出。每周若持仓已满，最多淘汰一只跌出保留排名的弱持仓，为新强势行业让位。',
  '账户风控：风险峰值回撤5%时新仓上限减半，8%时全部退出并冷静10个交易日；下一开盘成交仍可能穿透阈值。',
  '股灾边界：大盘门只限制新增仓位，V1.0不因大盘转弱立即清仓；已持仓由ETF趋势、8%成本止损和8%账户刹车在收盘确认后、下一开盘退出。这能缓解渐进下跌，不能保证规避跳空、连续跌停或单阶段30%冲击。',
]

export const mainWaveRrgStandards = [
  '研究定位：主升浪版在三层风控基础上增加波动率定仓、只对盈利仓顺势加码和25%/50%/80%三级止盈；目标是提高趋势捕捉率，不承诺15%年化或10%最大回撤。',
  '大盘仓位门：沪深300收盘>MA200且MA50>MA200为风险开启，总仓位上限70%；修复阶段上限15%；连续2日风险关闭则下个交易日开盘退出。',
  '买入：ETF须站上MA50、MA20上升、近60日收益为正，并处于RRG改善/领先且运动方向合格；周末按60日、120日收益和RRG坐标排序，下一交易日开盘执行。',
  '首仓：账户风险预算1.05%；风险距离取8%与20日收盘波动率×4的较大值，据此反推仓位，单只首仓最高15%、最多4只、同一宽主题最多1只。正常波动时保持原首仓，仅在异常高波动时缩小。',
  '顺势加码：仅当浮盈达到10%、20%，且仍处于合格前列和大盘风险开启时，各增加账户净值7.5%；单只最高30%。亏损仓永不补仓。',
  '分批止盈：浮盈达到25%卖出当前份额15%，达到50%再卖15%，达到80%再卖20%；每档只执行一次，约58%的加码后仓位可作为趋势核心继续运行。',
  '趋势保护：成本止损8%；浮盈达到20%后，使用“至少12%、并随20日波动率扩大、最高18%”的移动保护距离。RRG连续落后只有在价格同时跌破MA20时才退出，避免单纯相对转弱过早卖掉绝对上涨趋势。',
  '账户风控：风险峰值回撤5%后新开仓上限减半，达到8%后全部退出并至少冷却20个交易日；下一开盘成交仍可能因跳空穿透阈值。',
  '执行：仅使用当日及以前数据、下一交易日开盘成交；100份整数手、每笔10元、买卖各5bp滑点、现金利息0，不模拟涨跌停、冲击成本和申赎。',
]

export const guardedRrgStandards = [
  '研究定位：这是“大盘分档仓位门＋ETF RRG/绝对趋势选择＋单笔和账户风险控制”的历史检验；目标15%年化、账户最大回撤10%仅作为验收线，不写入参数优化目标。',
  '大盘仓位门：沪深300收盘>MA200且MA50>MA200时为风险开启，新增仓位上限70%；否则若收盘>MA20、MA20较10日前上升且收盘>MA50，视为修复，新增仓位上限15%；其余为风险关闭。连续2日风险关闭则下个交易日退出。',
  'ETF绝对趋势：收盘>MA50、MA20较10日前上升、近60日收益>0。RRG准入：当前处于改善或领先，并且最近3日中至少2日保持该状态；改善区要求当日向右且不向下，领先区允许轻微减速但不能同时明显向左下。',
  '候选排序：近60日收益35%＋近120日收益35%＋RRG相对趋势偏离15%＋相对动量偏离15%；周末收盘排名，下个交易日开盘成交。新买前4；买入后的退出由风险、价格趋势和RRG落后共同决定，不因短期名次变化频繁换手。',
  '仓位：首仓按账户风险预算1.05%和8%成本止损倒推为约13.1%；最多4只、同主题最多1只。风险开启最高70%，修复阶段最高15%。只在已有仓位浮盈达到10%和20%、仍处于合格排名且大盘风险开启时，各顺势增加7.5%，单只最高30%；亏损仓不补仓。',
  '个体退出：收盘较买入执行价下跌8%触发成本止损；盈利达到15%后，从持仓最高收盘回撤12%触发移动保护；连续2日跌破MA50或RRG连续2日落后时退出。均为次交易日开盘执行，阈值不保证实际成交损失。',
  '盈利管理：达到25%浮盈时卖出25%份额一次，其余仓位继续跟随趋势；不设置全仓固定止盈，以保留捕捉50%以上主升浪的可能。',
  '账户风控：从策略风险峰值回撤5%后，新开仓上限减半；达到8%后全部退出并至少冷却20个交易日。冷却结束仍须大盘重新风险开启才恢复；阈值是收盘触发而非最大回撤保证，实际跳空仍可能超过目标10%。',
  '执行：所有判断只使用当日及以前收盘，下一交易日开盘成交；100份整数手、每笔10元费用、买卖各5bp不利滑点、现金利息0。前复权研究未模拟盘口冲击、涨跌停和申赎。',
]

const round = (value: number, digits = 2) => Number(value.toFixed(digits))
const week = (date: string) => { const d = new Date(`${date}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - (d.getUTCDay() + 6) % 7); return d.toISOString().slice(0, 10) }
const theme = (target: PreparedTarget) => target.cluster || target.symbol

type Technical = { close: number; ma: number | null; fastMa: number | null; maRising: boolean; fastRising: boolean; r60: number | null; r120: number | null; r10: number | null; momentumAcceleration: number | null; volatility: number | null; volumeRatio: number | null }
type Candidate = { target: PreparedTarget; score: number; qualityScore: number; eligible: boolean; rrgEligible: boolean; technical: Technical }
type Position = { shares: number; entryPrice: number; highestClose: number; pyramidLevels: Set<number>; profitLevels: Set<number>; isProbe: boolean }

type Simulate<T> = (dates: string[], startIndex?: number, p?: GuardedRrgParameters, collectDetails?: boolean) => T

export function createGuardedRrgSimulator(prepared: PreparedTarget[], benchmark: Bar[], calendar: string[], initialCapital: number,
  fee: number): Simulate<SimulationOutput>
export function createGuardedRrgSimulator(prepared: PreparedTarget[], benchmark: Bar[], calendar: string[], initialCapital: number,
  fee: number, dailyEvidence: ReadonlyMap<string, PreparedEvidenceDay>): Simulate<DailyEvidenceSimulationOutput>
export function createGuardedRrgSimulator(prepared: PreparedTarget[], benchmark: Bar[], calendar: string[], initialCapital: number,
  fee: number, dailyEvidence?: ReadonlyMap<string, PreparedEvidenceDay>) {
  const targetBySymbol = new Map(prepared.map(target => [target.symbol, target]))
  const baselineBenchmarkByDate = new Map(benchmark.map(bar => [bar.date, bar]))
  const calendarIndex = new Map(calendar.map((date, index) => [date, index]))
  const cache = new Map<string, Map<string, Technical>>()
  const buildTechnical = (key: string, bars: Bar[], longMa: number, fastMa: number, p: GuardedRrgParameters) => {
    const cacheKey = `${key}:${longMa}:${fastMa}:${p.slopeDays}:${p.shortMomentum}:${p.longMomentum}:${p.volatilityLookback}`
    if (cache.has(cacheKey)) return cache.get(cacheKey)!
    const sums = [0], volumeSums = [0], volumeCounts = [0]
    for (const bar of bars) sums.push(sums.at(-1)! + bar.close)
    for (const bar of bars) { volumeSums.push(volumeSums.at(-1)! + (bar.volume || 0)); volumeCounts.push(volumeCounts.at(-1)! + (bar.volume ? 1 : 0)) }
    const average = (i: number, n: number) => i >= n - 1 ? (sums[i + 1] - sums[i + 1 - n]) / n : null
    const map = new Map(bars.map((bar, i) => {
      const ma = average(i, longMa), fast = average(i, fastMa)
      const oldMa = average(i - p.slopeDays, longMa), oldFast = average(i - p.slopeDays, fastMa)
      const returns = i >= p.volatilityLookback ? bars.slice(i - p.volatilityLookback, i + 1).slice(1).map((item, n) => Math.log(item.close / bars[i - p.volatilityLookback + n].close)) : []
      const mean = returns.length ? returns.reduce((sum, value) => sum + value, 0) / returns.length : 0
      const volatility = returns.length ? Math.sqrt(returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / returns.length) * 100 : null
      const momentumWindow = Math.max(5, Math.floor(p.shortMomentum / 2))
      const r10 = i >= momentumWindow ? (bar.close / bars[i - momentumWindow].close - 1) * 100 : null
      const priorR10 = i >= momentumWindow * 2 ? (bars[i - momentumWindow].close / bars[i - momentumWindow * 2].close - 1) * 100 : null
      const volumeStart = Math.max(0, i - 19), volumeCount = volumeCounts[i + 1] - volumeCounts[volumeStart]
      const averageVolume = volumeCount ? (volumeSums[i + 1] - volumeSums[volumeStart]) / volumeCount : 0
      return [bar.date, {
        close: bar.close, ma, fastMa: fast,
        maRising: ma !== null && oldMa !== null && ma > oldMa,
        fastRising: fast !== null && oldFast !== null && fast > oldFast,
        r60: i >= p.shortMomentum ? (bar.close / bars[i - p.shortMomentum].close - 1) * 100 : null,
        r120: i >= p.longMomentum ? (bar.close / bars[i - p.longMomentum].close - 1) * 100 : null,
        r10, momentumAcceleration: r10 !== null && priorR10 !== null ? r10 - priorR10 : null,
        volatility, volumeRatio: averageVolume > 0 && bar.volume ? bar.volume / averageVolume : null,
      }] as const
    }))
    cache.set(cacheKey, map)
    return map
  }

  return function simulate(dates: string[], startIndex = 0, p: GuardedRrgParameters = guardedRrgDefaults,
    collectDetails = true): SimulationOutput | DailyEvidenceSimulationOutput {
    let day: PreparedEvidenceDay | undefined
    let rankTargets = prepared
    let benchmarkByDate = baselineBenchmarkByDate
    let market = new Map<string, Technical>()
    let marketRecovery = new Map<string, Technical>()
    let crashRecoveryMarket = new Map<string, Technical>()
    let technicals = new Map<string, Map<string, Technical>>()
    const prepareTechnicals = (marketBars: Bar[]) => {
      if (dailyEvidence) benchmarkByDate = new Map(marketBars.map(bar => [bar.date, bar]))
      market = buildTechnical('benchmark-long', marketBars, p.marketLongMa, p.marketFastMa, p)
      marketRecovery = buildTechnical('benchmark-recovery', marketBars, p.marketFastMa, p.recoveryMa, p)
      crashRecoveryMarket = buildTechnical('benchmark-crash-recovery', marketBars, p.recoveryMa, p.crashRecoveryMa, p)
      technicals = new Map(rankTargets.map(target => [target.symbol, buildTechnical(target.symbol, target.bars, p.assetMa, p.assetFastMa, p)]))
    }
    prepareTechnicals(benchmark)
    const positions = new Map<string, Position>()
    const symbolCooldownUntil = new Map<string, number>()
    const trades: SimulationOutput['trades'] = [], curve: SimulationOutput['equityCurve'] = [], slices: SimulationOutput['dailySlices'] = [], diagnostics: SimulationOutput['diagnostics'] = []
    const evidenceDays: DailyEvidenceSimulationOutput['evidenceDays'] = []
    let valuationComplete = true
    let firstValuationGap: string | undefined
    let cash = initialCapital, fees = 0, slippage = 0, peak = initialCapital, riskPeak = initialCapital, maximumDrawdown = 0
    let emptyDays = 0, emptyStreak = 0, longestEmptyStreak = 0, exposureSum = 0, skipped = 0, exitCount = 0
    let brakeUntil = -1, brakeActive = false
    let marketCrisisUntil = -1, marketCrisisActive = false, crashRecoveryStreak = 0
    let consecutiveLosingExits = 0, lossStreakPauseUntil = -1
    const mark = (symbol: string, date: string, opening = false) => {
      if (day) {
        const row = day.holdings.get(symbol)
        return (date === day.signalDate ? row?.signalClose : opening ? row?.openingMark : row?.valuation) ?? NaN
      }
      const target = targetBySymbol.get(symbol)!, bar = target.barByDate.get(date)
      if (bar && (!opening || bar.open > 0)) return opening ? bar.open : bar.close
      return target.bars.slice().reverse().find(item => item.date < date)?.close || 0
    }
    const nav = (date: string, opening = false) => cash + [...positions].reduce((sum, [symbol, pos]) => sum + pos.shares * mark(symbol, date, opening), 0)
    const executionBar = (symbol: string, date: string) => {
      if (!day) return targetBySymbol.get(symbol)?.barByDate.get(date)
      const quote = day.holdings.get(symbol)?.execution
      return quote?.status === 'tradable' ? { open: quote.price } : undefined
    }
    const rrgEligibleAt = (target: PreparedTarget, date: string) => {
      if (!p.useRrgGate) return true
      const point = target.rrgByDate.get(date)
      if (!point || !['improving', 'leading'].includes(point.quadrant)) return false
      const direction = point.quadrant === 'improving'
        ? (point.deltaX || 0) > 0
        : !((point.deltaX || 0) < 0 && (point.deltaY || 0) < 0)
      if (!direction) return false
      const index = calendarIndex.get(date) ?? -1
      const prior = [1, 2].map(offset => target.rrgByDate.get(calendar[index - offset]))
      return [point, ...prior].filter(item => item && ['improving', 'leading'].includes(item.quadrant)).length >= 2
    }
    const candidateAt = (target: PreparedTarget, date: string): Candidate => {
      const technical = technicals.get(target.symbol)!.get(date) || { close: 0, ma: null, fastMa: null, maRising: false, fastRising: false, r60: null, r120: null, r10: null, momentumAcceleration: null, volatility: null, volumeRatio: null }
      const rrg = target.rrgByDate.get(date), rrgEligible = rrgEligibleAt(target, date)
      const absolute = Boolean(
        technical && technical.ma !== null && technical.close > technical.ma && technical.fastRising
        && technical.r60 !== null && technical.r60 > p.minimumShortMomentumPercent
        && (!p.requireLongMomentum || (technical.r120 !== null && technical.r120 > p.minimumLongMomentumPercent)),
      )
      const longReturn = technical?.r120 ?? technical?.r60
      const baseScore = technical.r60 !== null && longReturn !== null
        ? technical.r60 * .40 + longReturn * .35 + (rrg ? (rrg.relativeTrend - 100) * .15 + (rrg.relativeMomentum - 100) * .10 : 0)
        : -Infinity
      const qualityScore = technical.r60 !== null && longReturn !== null
        ? technical.r60 * .28 + longReturn * .24 + (technical.momentumAcceleration || 0) * .22
          + (rrg ? (rrg.relativeTrend - 100) * .10 + (rrg.relativeMomentum - 100) * .08 + ((rrg.deltaX || 0) + (rrg.deltaY || 0)) * 2 : 0)
          + Math.min(2, Math.max(-1, (technical.volumeRatio || 1) - 1)) * 1.5 - Math.max(0, (technical.volatility || 0) - 2) * .35
        : -Infinity
      return { target, score: p.enableMainWaveQualityScore ? qualityScore : baseScore, qualityScore, eligible: absolute && (p.rrgAsScore || rrgEligible), rrgEligible, technical }
    }
    const crashBreadthAt = (date: string) => {
      const index = calendarIndex.get(date) ?? -1
      const previousDate = calendar[index - 5]
      const rows = rankTargets.map(target => {
        const technical = technicals.get(target.symbol)!.get(date)
        const previousClose = previousDate ? target.barByDate.get(previousDate)?.close : null
        return technical && technical.fastMa !== null && previousClose
          ? { belowFastMa: technical.close < technical.fastMa, return5d: (technical.close / previousClose - 1) * 100, eligible: candidateAt(target, date).eligible }
          : null
      }).filter((item): item is NonNullable<typeof item> => Boolean(item))
      const orderedReturns = rows.map(item => item.return5d).sort((left, right) => left - right)
      const medianReturn5d = orderedReturns.length ? orderedReturns[Math.floor(orderedReturns.length / 2)] : null
      return {
        belowFastMaPercent: rows.length ? rows.filter(item => item.belowFastMa).length / rows.length * 100 : 0,
        eligiblePercent: rows.length ? rows.filter(item => item.eligible).length / rows.length * 100 : 0,
        medianReturn5d,
      }
    }
    const crashRecoveryEligibleAt = (date: string) => {
      const row = crashRecoveryMarket.get(date), bar = benchmarkByDate.get(date), index = calendarIndex.get(date) ?? -1
      const previous = benchmarkByDate.get(calendar[index - 3]), breadth = crashBreadthAt(date)
      const return3d = bar && previous?.close ? (bar.close / previous.close - 1) * 100 : null
      return Boolean(row?.fastMa && bar && bar.close > row.fastMa && row.fastRising && return3d !== null && return3d > 0 && breadth.eligiblePercent >= p.crashRecoveryBreadthPercent)
    }
    const regimeAt = (date: string) => {
      if (!p.useMarketGate) return { name: 'risk_on', cap: p.riskOnWeight }
      const row = market.get(date), recoveryRow = marketRecovery.get(date), marketBar = benchmarkByDate.get(date)
      if (!row || !recoveryRow || !marketBar || row.ma === null || row.fastMa === null || recoveryRow.fastMa === null) return { name: 'risk_off', cap: p.riskOffWeight }
      const marketIndex = calendarIndex.get(date) ?? -1
      const returnAt = (days: number) => {
        const previous = benchmarkByDate.get(calendar[marketIndex - days])
        return previous?.close ? (marketBar.close / previous.close - 1) * 100 : null
      }
      const return1d = returnAt(1), return3d = returnAt(3), return5d = returnAt(5)
      const crashBreadth = p.enableDualConfirmationCrashOverlay ? crashBreadthAt(date) : null
      const breadthStress = Boolean(crashBreadth && (crashBreadth.belowFastMaPercent >= p.crashBreadthBelowFastMaPercent || (crashBreadth.medianReturn5d !== null && crashBreadth.medianReturn5d <= -p.crashMedianReturn5dPercent)))
      const catastrophicOneDay = return1d !== null && return1d <= -p.marketCrisisReturn1dPercent
      const multiDayCrisis = (return3d !== null && return3d <= -p.marketCrisisReturn3dPercent) || (return5d !== null && return5d <= -p.marketCrisisReturn5dPercent)
      const crisis = p.enableMarketCrashGate && (catastrophicOneDay || (multiDayCrisis && (!p.enableDualConfirmationCrashOverlay || breadthStress)))
      if (crisis) return { name: 'market_crisis', cap: 0 }
      const warningMarketMove = p.enableDualConfirmationCrashOverlay
        ? ((return3d !== null && return3d <= -p.marketWarningReturn3dPercent) || (return5d !== null && return5d <= -p.marketWarningReturn5dPercent))
        : return5d !== null && return5d <= -p.marketWarningReturn5dPercent
      const warning = p.enableMarketCrashGate && warningMarketMove && (!p.enableDualConfirmationCrashOverlay || breadthStress)
      if (warning) return { name: 'market_warning', cap: p.marketWarningWeight }
      const breadthCandidates = p.enableIndustryBreadthRegime ? rankTargets.map(target => candidateAt(target, date)).filter(item => item.technical.r60 !== null) : []
      const industryBreadth = breadthCandidates.length ? breadthCandidates.filter(item => item.eligible).length / breadthCandidates.length * 100 : 0
      const strong = marketBar.close > row.ma && row.fastMa > row.ma
      const recovery = marketBar.close > recoveryRow.fastMa && recoveryRow.fastRising && marketBar.close > row.fastMa
      const earlyRecovery = p.enableEarlyRecovery && marketBar.close > recoveryRow.fastMa && recoveryRow.fastRising
      if (strong && p.enableDynamicRiskOnCaps) {
        const valid = rankTargets.map(target => candidateAt(target, date)).filter(item => item.technical.r60 !== null)
        const breadthPercent = valid.length ? valid.filter(item => item.eligible).length / valid.length * 100 : 0
        const return20d = returnAt(20), return60d = returnAt(60)
        const extreme = return20d !== null && return60d !== null
          && return20d >= p.extremeMarketReturn20dPercent
          && return60d >= p.extremeMarketReturn60dPercent
          && breadthPercent >= p.extremeBreadthMinimumPercent
        if (extreme) return { name: 'risk_on_extreme', cap: p.extremeRiskOnWeight }
        const strongTrend = return20d !== null
          && return20d >= p.strongMarketReturn20dPercent
          && breadthPercent >= p.strongBreadthMinimumPercent
        if (strongTrend) return { name: 'risk_on_strong', cap: p.strongRiskOnWeight }
      }
      const breadthRiskOn = p.enableIndustryBreadthRegime && industryBreadth >= p.breadthRiskOnPercent && marketBar.close > recoveryRow.fastMa
      const breadthRecovery = p.enableIndustryBreadthRegime && industryBreadth >= p.breadthRecoveryPercent
      return (strong || breadthRiskOn) ? { name: breadthRiskOn && !strong ? 'risk_on_breadth' : 'risk_on', cap: p.riskOnWeight }
        : (recovery || breadthRecovery) ? { name: breadthRecovery && !recovery ? 'recovery_breadth' : 'recovery', cap: p.recoveryWeight }
          : earlyRecovery ? { name: 'early_recovery', cap: p.earlyRecoveryWeight }
            : { name: 'risk_off', cap: p.riskOffWeight }
    }
    const returnCorrelation = (left: PreparedTarget, right: PreparedTarget, date: string) => {
      const end = calendarIndex.get(date) ?? -1
      const leftReturns: number[] = [], rightReturns: number[] = []
      for (let offset = p.correlationLookbackDays; offset >= 1; offset--) {
        const previousDate = calendar[end - offset], currentDate = calendar[end - offset + 1]
        const lp = left.barByDate.get(previousDate)?.close, lc = left.barByDate.get(currentDate)?.close
        const rp = right.barByDate.get(previousDate)?.close, rc = right.barByDate.get(currentDate)?.close
        if (lp && lc && rp && rc) { leftReturns.push(Math.log(lc / lp)); rightReturns.push(Math.log(rc / rp)) }
      }
      if (leftReturns.length < Math.max(10, Math.floor(p.correlationLookbackDays * .7))) return null
      const leftMean = leftReturns.reduce((sum, value) => sum + value, 0) / leftReturns.length
      const rightMean = rightReturns.reduce((sum, value) => sum + value, 0) / rightReturns.length
      let covariance = 0, leftVariance = 0, rightVariance = 0
      for (let i = 0; i < leftReturns.length; i++) {
        const l = leftReturns[i] - leftMean, r = rightReturns[i] - rightMean
        covariance += l * r; leftVariance += l * l; rightVariance += r * r
      }
      return leftVariance > 0 && rightVariance > 0 ? covariance / Math.sqrt(leftVariance * rightVariance) : null
    }
    const sell = (symbol: string, date: string, signalDate: string, reason: string, fraction = 1) => {
      const pos = positions.get(symbol), target = targetBySymbol.get(symbol), bar = executionBar(symbol, date)
      if (!pos || !target || !bar || bar.open <= 0) return false
      let quantity = fraction >= 1 ? pos.shares : Math.floor(pos.shares * fraction / 100) * 100
      if (quantity < 100) return false
      const price = bar.open * (1 - p.slippageBps / 10000), gross = quantity * price
      if (fraction < 1 && gross < p.minimumTrade) return false
      cash += gross - fee; fees += fee; slippage += quantity * (bar.open - price); pos.shares -= quantity
      trades.push({ date, signalDate, side: 'sell', symbol, name: target.name, quantity, price: round(price, 6), grossAmount: round(gross), fee, reason })
      if (pos.shares < 100) {
        positions.delete(symbol)
        const executionIndex = calendarIndex.get(date) ?? -1
        if (price < pos.entryPrice) {
          if (p.lossReentryCooldownDays > 0) symbolCooldownUntil.set(symbol, executionIndex + p.lossReentryCooldownDays)
          consecutiveLosingExits++
          if (p.consecutiveLossLimit > 0 && consecutiveLosingExits >= p.consecutiveLossLimit) {
            lossStreakPauseUntil = Math.max(lossStreakPauseUntil, executionIndex + p.lossStreakCooldownDays)
            consecutiveLosingExits = 0
          }
        } else consecutiveLosingExits = 0
      }
      exitCount++
      return true
    }
    for (let i = startIndex; i < dates.length; i++) {
      const date = dates[i], ci = calendarIndex.get(date)!, signalDate = calendar[ci - 1], priorDate = calendar[ci - 2]
      if (dailyEvidence) {
        day = dailyEvidence.get(date)
        if (!day || day.signalDate !== signalDate) throw new Error('ETF_DAILY_PREPARED_SESSION_MISSING')
        rankTargets = day.rankTargets
        cache.clear()
        prepareTechnicals(day.benchmark)
      }
      const reasons: Record<string, number> = {}, block = (key: string) => { reasons[key] = (reasons[key] || 0) + 1 }
      const soldToday = new Set<string>()
      let rankActionReady = !day
      let rankedSymbols: string[] = [], missingRanking = day?.missingRanking ?? []
      if (signalDate) {
        for (const [symbol, pos] of positions) {
          const price = mark(symbol, signalDate)
          if (!day || Number.isFinite(price)) pos.highestClose = Math.max(pos.highestClose, price)
        }
        const signalNav = nav(signalDate), riskDrawdown = (riskPeak - signalNav) / riskPeak * 100
        const currentRegime = regimeAt(signalDate), priorRegime = regimeAt(priorDate)
        if (currentRegime.name === 'market_crisis') {
          marketCrisisUntil = Math.max(marketCrisisUntil, ci + p.marketCrisisCooldownDays)
          if (p.enableAdaptiveCrashRecovery) { marketCrisisActive = true; crashRecoveryStreak = 0 }
        } else if (p.enableAdaptiveCrashRecovery && marketCrisisActive && ci > marketCrisisUntil) {
          crashRecoveryStreak = crashRecoveryEligibleAt(signalDate) ? crashRecoveryStreak + 1 : 0
          if (crashRecoveryStreak >= p.crashRecoveryConfirmDays) { marketCrisisActive = false; crashRecoveryStreak = 0 }
        }
        const marketCrisisCooldown = p.enableAdaptiveCrashRecovery ? marketCrisisActive : ci <= marketCrisisUntil
        if (p.usePortfolioBrake && !brakeActive && riskDrawdown >= p.portfolioBrakePercent) {
          brakeActive = true
          brakeUntil = i + p.brakeCooldownDays
        }
        if (brakeActive && (!day || (valuationComplete && Number.isFinite(signalNav))) && i > brakeUntil && currentRegime.name.startsWith('risk_on')) {
          brakeActive = false
          riskPeak = signalNav
        }
        const brake = brakeActive
        const candidates = rankTargets.map(target => candidateAt(target, signalDate))
        const rankingEvidence = day ? new Map(rankTargets.map(target => [target.symbol, target])) : targetBySymbol
        if (day) {
          const invalid = candidates.filter(({ technical, score }) => !Number.isFinite(score)
            || !Number.isFinite(technical.r120) || !Number.isFinite(technical.volatility) || technical.volatility! < 0)
          missingRanking = [...new Set([...missingRanking, ...invalid.map(item => item.target.symbol),
            ...[...positions.keys()].filter(symbol => !rankingEvidence.has(symbol))])]
          rankActionReady = day.rankComplete && missingRanking.length === 0 && valuationComplete && Number.isFinite(signalNav)
            && (!p.useMarketGate || market.get(signalDate)?.ma != null)
            && [...positions.keys()].every(symbol => Number.isFinite(mark(symbol, date, true)))
          if (!rankActionReady) block('daily_ranking_evidence_unavailable')
        }
        const ranked = candidates.filter(item => item.eligible && (!day || !missingRanking.includes(item.target.symbol)))
          .sort((a, b) => b.score - a.score || a.target.symbol.localeCompare(b.target.symbol))
        if (day) rankedSymbols = ranked.map(item => item.target.symbol)
        const weekly = week(signalDate) !== week(date)
        const validCandidateCount = rankTargets.filter(target => technicals.get(target.symbol)!.get(signalDate)?.r60 !== null).length
        const breadthPercent = validCandidateCount ? ranked.length / validCandidateCount * 100 : 0
        const dailyBreadthConfirmed = p.dailyBreadthMinimumPercent <= 0 || breadthPercent >= p.dailyBreadthMinimumPercent
        const entryDay = weekly || (p.dailyEntry && dailyBreadthConfirmed)
        for (const [symbol, pos] of [...positions]) {
          const target = day ? rankingEvidence.get(symbol) : targetBySymbol.get(symbol)
          const current = technicals.get(symbol)?.get(signalDate), prior = technicals.get(symbol)?.get(priorDate)
          const rrg = target?.rrgByDate.get(signalDate), priorRrg = target?.rrgByDate.get(priorDate)
          const close = day ? day.holdings.get(symbol)?.signalClose : current?.close
          let reason: string | null = null
          if (brake) reason = 'portfolio_drawdown_brake'
          else if (p.exitOnMarketCrisis && currentRegime.name === 'market_crisis') reason = 'market_crisis_gate'
          else if (p.exitOnMarketRiskOff && (!day || (market.get(signalDate)?.ma != null && market.get(priorDate)?.ma != null))
            && currentRegime.name === 'risk_off' && priorRegime.name === 'risk_off') reason = 'market_risk_off_2days'
          else if (close != null && close <= pos.entryPrice * (1 - p.stopLossPercent / 100)) reason = 'position_stop_loss'
          else if (p.useTrailingStop && close != null && (!day || !p.useVolatilitySizing || Number.isFinite(current?.volatility))
            && pos.highestClose >= pos.entryPrice * (1 + p.trailingActivationPercent / 100)
            && close <= pos.highestClose * (1 - (p.useVolatilitySizing ? Math.min(18, Math.max(p.trailingStopPercent,
              (current?.volatility || 0) * p.volatilityRiskMultiplier)) : p.trailingStopPercent) / 100)) reason = 'trailing_profit_protection'
          else if (close != null && current && prior && current.ma !== null && prior.ma !== null && close < current.ma && prior.close < prior.ma) reason = 'asset_below_ma_2days'
          else if (rrg?.quadrant === 'lagging' && priorRrg?.quadrant === 'lagging'
            && (!p.rrgExitRequiresFastMaBreak || Boolean(current?.fastMa && close != null && close < current.fastMa))) reason = 'rrg_lagging_2days'
          if (reason && sell(symbol, date, signalDate, reason)) soldToday.add(symbol)
          else if (day && reason) block('daily_exit_' + (day.holdings.get(symbol)?.execution.status ?? 'unknown'))
          else if (close != null) {
            const tier = p.profitTiers.find(item => close >= pos.entryPrice * (1 + item.triggerPercent / 100) && !pos.profitLevels.has(item.triggerPercent))
            if (tier && sell(symbol, date, signalDate, `partial_profit_${tier.triggerPercent}pct`, tier.sellFraction)) {
              pos.profitLevels.add(tier.triggerPercent)
              soldToday.add(symbol)
            }
          }
        }
        if (rankActionReady && weekly && p.useRankRotation && positions.size >= p.maximumPositions) {
          const challenger = ranked.slice(0, p.entryRank).find(item => !positions.has(item.target.symbol) && !soldToday.has(item.target.symbol))
          const weakest = [...positions.keys()]
            .map(symbol => ({ symbol, rank: ranked.findIndex(item => item.target.symbol === symbol),
              score: candidateAt(rankingEvidence.get(symbol)!, signalDate).score }))
            .filter(item => item.rank < 0 || item.rank >= p.retainRank)
            .sort((a, b) => a.score - b.score)[0]
          if (challenger && weakest && sell(weakest.symbol, date, signalDate, 'rank_rotation_exit')) soldToday.add(weakest.symbol)
        }
        const lossStreakCooldown = ci <= lossStreakPauseUntil
        const cooldown = brakeActive || lossStreakCooldown || marketCrisisCooldown
        let cap = cooldown ? 0 : currentRegime.cap
        if (p.usePortfolioBrake && riskDrawdown >= p.portfolioThrottlePercent) cap *= .5
        if (!entryDay) block('not_weekly_signal')
        if (cooldown) block('portfolio_brake_cooldown')
        if (lossStreakCooldown) block('loss_streak_cooldown')
        if (marketCrisisCooldown) block('market_crisis_cooldown')
        if (p.dailyEntry && !weekly && !dailyBreadthConfirmed) block('daily_breadth_not_confirmed')
        if (currentRegime.name === 'risk_off') block('market_risk_off')
        let newPositionsToday = 0
        const fastTrackDay = p.enableFastTrackProbe && p.dailyEntry && !weekly
        const entryPoolSize = fastTrackDay ? Math.max(p.entryRank, p.fastTrackEntryRank) : p.entryRank
        const entryCap = cap > 0 ? cap : (fastTrackDay ? p.probeRiskOffWeight : 0)
        if (rankActionReady && entryDay && entryCap > 0) for (const item of ranked.slice(0, entryPoolSize)) {
          const target = item.target
          if (positions.has(target.symbol) || soldToday.has(target.symbol)) continue
          const rankIndex = ranked.findIndex(candidate => candidate.target.symbol === target.symbol)
          const isProbe = fastTrackDay && rankIndex >= p.entryRank
          if (cap <= 0 && !isProbe) { block('market_risk_off'); continue }
          if (isProbe && p.enableMainWaveQualityScore && item.qualityScore < p.minimumSatelliteQualityScore) { block('satellite_quality_below_minimum'); continue }
          if (isProbe && p.probeRequiresRrg && !item.rrgEligible) { block('probe_rrg_not_confirmed'); continue }
          if (isProbe && [...positions.values()].filter(position => position.isProbe).length >= p.maximumProbePositions) { block('max_probe_positions'); continue }
          if (newPositionsToday >= p.maximumNewPositionsPerDay) { block('daily_new_position_limit'); continue }
          if ((symbolCooldownUntil.get(target.symbol) ?? -1) >= ci) { block('loss_reentry_cooldown'); continue }
          if (p.dailyEntry && p.eventDrivenDailyEntry && !weekly) {
            const priorTechnical = technicals.get(target.symbol)!.get(priorDate)
            const crossedMa = Boolean(priorTechnical?.ma !== null && priorTechnical && priorTechnical.close <= priorTechnical.ma! && item.technical.close > item.technical.ma!)
            const momentumTurned = Boolean(priorTechnical?.r60 !== null && priorTechnical && priorTechnical.r60! <= 0 && item.technical.r60! > 0)
            if (!crossedMa && !momentumTurned) { block('no_daily_breakout_event'); continue }
          }
          if (positions.size >= p.maximumPositions) { block('max_positions'); continue }
          const themePositions = [...positions.keys()].filter(symbol => theme(targetBySymbol.get(symbol)!) === theme(target))
          if (themePositions.length >= p.maximumPositionsPerTheme) { block('same_theme'); continue }
          const correlatedPeers = [...positions.keys()].filter(symbol => {
            const correlation = returnCorrelation(target, rankingEvidence.get(symbol)!, signalDate)
            return correlation !== null && correlation >= p.maximumEntryCorrelation
          }).length
          if (correlatedPeers >= p.maximumCorrelatedPeers) { block('correlation_cap'); continue }
          const bar = executionBar(target.symbol, date)
          if (!bar || bar.open <= 0) { block('missing_open'); continue }
          if (day && (!Number.isFinite(mark(target.symbol, signalDate)) || !Number.isFinite(mark(target.symbol, date, true)))) {
            block('daily_entry_mark_unavailable'); continue
          }
          const openingNav = nav(date, true), invested = openingNav - cash
          const volatilityStop = p.useVolatilitySizing ? Math.max(p.stopLossPercent, (item.technical.volatility || 0) * p.volatilityRiskMultiplier) : p.stopLossPercent
          const riskWeight = p.riskPerTrade / (volatilityStop / 100)
          const rankMultiplier = p.rankSizingMultipliers[rankIndex] ?? 1
          const existingProbeValue = [...positions].filter(([, position]) => position.isProbe).reduce((sum, [symbol, position]) => sum + position.shares * mark(symbol, date, true), 0)
          const targetWeight = isProbe ? Math.min(p.probePositionWeight, riskWeight * rankMultiplier) : Math.min(p.maximumPositionWeight, riskWeight * rankMultiplier)
          const themeValue = themePositions.reduce((sum, symbol) => sum + positions.get(symbol)!.shares * mark(symbol, date, true), 0)
          const satelliteCapacity = isProbe && p.satelliteSleeveWeight > 0 ? Math.max(0, openingNav * p.satelliteSleeveWeight - existingProbeValue) : Infinity
          const budget = Math.min(openingNav * targetWeight, satelliteCapacity, Math.max(0, openingNav * entryCap - invested), Math.max(0, openingNav * p.maximumThemeWeight - themeValue), cash - fee)
          const price = bar.open * (1 + p.slippageBps / 10000), quantity = Math.floor(budget / price / 100) * 100, gross = quantity * price
          if (quantity < 100 || gross < p.minimumTrade) { skipped++; block('minimum_trade_or_cap'); continue }
          cash -= gross + fee; fees += fee; slippage += quantity * (price - bar.open)
          positions.set(target.symbol, { shares: quantity, entryPrice: price, highestClose: mark(target.symbol, signalDate), pyramidLevels: new Set(), profitLevels: new Set(), isProbe })
          newPositionsToday++
          trades.push({ date, signalDate, side: 'buy', symbol: target.symbol, name: target.name, quantity, price: round(price, 6), grossAmount: round(gross), fee, reason: isProbe ? 'fast_track_probe' : currentRegime.name.startsWith('risk_on') ? `rrg_trend_${currentRegime.name}` : 'rrg_trend_recovery' })
        }
        if (rankActionReady && entryDay && !cooldown && currentRegime.name.startsWith('risk_on')) for (const item of ranked.slice(0, p.retainRank)) {
          const target = item.target, pos = positions.get(target.symbol)
          if (!pos || soldToday.has(target.symbol)) continue
          if (pos.isProbe) {
            const coreRank = ranked.findIndex(candidate => candidate.target.symbol === target.symbol)
            if (coreRank < 0 || coreRank >= p.entryRank) continue
            const bar = executionBar(target.symbol, date)
            if (!bar || bar.open <= 0) { block('missing_open'); continue }
            const openingNav = nav(date, true), currentValue = pos.shares * bar.open, invested = openingNav - cash
            const volatilityStop = p.useVolatilitySizing ? Math.max(p.stopLossPercent, (item.technical.volatility || 0) * p.volatilityRiskMultiplier) : p.stopLossPercent
            const coreWeight = Math.min(p.maximumPositionWeight, p.riskPerTrade / (volatilityStop / 100))
            const themeValue = [...positions.keys()].filter(symbol => theme(targetBySymbol.get(symbol)!) === theme(target)).reduce((sum, symbol) => sum + positions.get(symbol)!.shares * mark(symbol, date, true), 0)
            const budget = Math.min(Math.max(0, openingNav * coreWeight - currentValue), Math.max(0, openingNav * cap - invested), Math.max(0, openingNav * p.maximumThemeWeight - themeValue), cash - fee)
            const price = bar.open * (1 + p.slippageBps / 10000), quantity = Math.floor(budget / price / 100) * 100, gross = quantity * price
            if (quantity >= 100 && gross >= p.minimumTrade) {
              cash -= gross + fee; fees += fee; slippage += quantity * (price - bar.open); pos.shares += quantity; pos.isProbe = false
              trades.push({ date, signalDate, side: 'buy', symbol: target.symbol, name: target.name, quantity, price: round(price, 6), grossAmount: round(gross), fee, reason: 'fast_track_probe_promotion' })
            } else block('probe_promotion_cap_or_minimum')
            continue
          }
          const gain = (item.technical.close / pos.entryPrice - 1) * 100
          const level = p.pyramidTriggers.find(trigger => gain >= trigger && !pos.pyramidLevels.has(trigger))
          if (level === undefined) continue
          const bar = executionBar(target.symbol, date)
          if (!bar || bar.open <= 0) { block('missing_open'); continue }
          const openingNav = nav(date, true), currentValue = pos.shares * bar.open, invested = openingNav - cash
          const themeValue = [...positions.keys()].filter(symbol => theme(targetBySymbol.get(symbol)!) === theme(target)).reduce((sum, symbol) => sum + positions.get(symbol)!.shares * mark(symbol, date, true), 0)
          const budget = Math.min(openingNav * p.pyramidStepWeight, Math.max(0, openingNav * p.maximumWinnerWeight - currentValue), Math.max(0, openingNav * cap - invested), Math.max(0, openingNav * p.maximumThemeWeight - themeValue), cash - fee)
          const price = bar.open * (1 + p.slippageBps / 10000), quantity = Math.floor(budget / price / 100) * 100, gross = quantity * price
          if (quantity < 100 || gross < p.minimumTrade) { skipped++; block('pyramid_cap_or_minimum'); continue }
          cash -= gross + fee; fees += fee; slippage += quantity * (price - bar.open); pos.shares += quantity; pos.pyramidLevels.add(level)
          trades.push({ date, signalDate, side: 'buy', symbol: target.symbol, name: target.name, quantity, price: round(price, 6), grossAmount: round(gross), fee, reason: `winner_pyramid_${level}pct` })
        }
        if (collectDetails) diagnostics.push({ date, valid: validCandidateCount, positiveRrg: rankTargets.filter(target => rrgEligibleAt(target, signalDate)).length, maConfirmed: candidates.filter(({ technical }) => technical.ma !== null && technical.close > technical.ma).length, priceEligible: ranked.length, entryEligible: rankActionReady && entryDay && cap > 0 ? Math.min(p.entryRank, ranked.length) : 0, buys: trades.filter(trade => trade.date === date && trade.side === 'buy').length, blockingReasons: reasons })
      }
      const holdings = [...positions].map(([symbol, pos]) => ({ symbol, name: targetBySymbol.get(symbol)!.name, shares: pos.shares, marketValue: pos.shares * mark(symbol, date) }))
      const investedValue = holdings.reduce((sum, holding) => sum + holding.marketValue, 0), equity = cash + investedValue
      if (day) {
        const valued = Number.isFinite(equity) && equity > 0
        evidenceDays.push({ date, signalDate, rankActionReady, missingRanking, ranked: rankedSymbols, cash: round(cash),
          equity: valued ? round(equity) : null, positions: holdings.map(({ symbol, shares, marketValue }) => ({
            symbol, shares, marketValue: Number.isFinite(marketValue) ? round(marketValue) : null,
          })) })
        if (!valued) {
          valuationComplete = false
          firstValuationGap ??= date
          continue
        }
      }
      peak = Math.max(peak, equity); riskPeak = Math.max(riskPeak, equity)
      const drawdown = (peak - equity) / peak * 100; maximumDrawdown = Math.max(maximumDrawdown, drawdown)
      if (investedValue === 0) { emptyDays++; emptyStreak++ } else emptyStreak = 0
      longestEmptyStreak = Math.max(longestEmptyStreak, emptyStreak); exposureSum += investedValue / equity * 100
      curve.push({ date, equity: round(equity), cash: round(cash), investedValue: round(investedValue), drawdownPercent: round(drawdown, 4) })
      if (collectDetails || i === dates.length - 1) slices.push({ date, equity: round(equity), cash: round(cash), cashWeightPercent: round(cash / equity * 100), positions: holdings.map(holding => ({ ...holding, marketValue: round(holding.marketValue), weightPercent: round(holding.marketValue / equity * 100) })).sort((a, b) => b.marketValue - a.marketValue) })
    }
    const first = curve[0], last = curve.at(-1)
    const ratio = last ? last.equity / initialCapital : NaN
    const elapsed = last ? (Date.parse(last.date) - Date.parse(first.date)) / 86_400_000 : NaN
    const maxProfit = curve.reduce((left, right) => left.equity > right.equity ? left : right, first)
    const metrics = last && valuationComplete
      ? { startDate: first.date, endDate: last.date, tradingDays: curve.length, initialCapital, finalCapital: last.equity, totalReturnPercent: round((ratio - 1) * 100, 4), annualizedReturnPercent: curve.length >= 252 ? round((ratio ** (365.25 / Math.max(1, elapsed)) - 1) * 100, 4) : null, maxDrawdownPercent: round(maximumDrawdown, 4), maxProfitPercent: round((maxProfit.equity / initialCapital - 1) * 100, 4), maxProfitDate: maxProfit.date, totalFees: round(fees), totalSlippage: round(slippage), tradeCount: trades.length, buyCount: trades.filter(trade => trade.side === 'buy').length, sellCount: trades.filter(trade => trade.side === 'sell').length, rotationExitCount: exitCount, skippedInsufficientCashCount: skipped, averageExposurePercent: round(exposureSum / curve.length), emptyDays, longestEmptyStreak }
      : null
    const result = {
      equityCurve: collectDetails ? curve : [], trades: collectDetails ? trades : [], diagnostics,
      dailySlices: collectDetails ? slices : [],
      quarterlySlices: collectDetails ? slices.filter((slice, index) => index === slices.length - 1 || (['03', '06', '09', '12'].includes(slice.date.slice(5, 7)) && slice.date.slice(0, 7) !== slices[index + 1].date.slice(0, 7))) : [],
    }
    if (dailyEvidence) {
      const end = evidenceDays.at(-1)
      const finalPositions = end?.equity != null ? slices.at(-1)!.positions : (end?.positions ?? []).map(row => ({
        ...row, name: targetBySymbol.get(row.symbol)!.name, weightPercent: null,
      }))
      return { ...result, metrics, metricsUnavailable: metrics ? null : 'MISSING_DAILY_VALUATION' as const,
        equityCurve: result.equityCurve.map(point => firstValuationGap && point.date > firstValuationGap
          ? { ...point, drawdownPercent: null } : point), finalPositions, evidenceDays }
    }
    if (!metrics) throw new Error('ETF_LEGACY_SIMULATION_EMPTY')
    return { metrics, equityCurve: result.equityCurve, trades: result.trades, diagnostics,
      dailySlices: result.dailySlices, finalPositions: slices.at(-1)!.positions, quarterlySlices: result.quarterlySlices }
  }
}
