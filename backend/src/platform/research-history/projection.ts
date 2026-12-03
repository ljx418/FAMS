/**
 * Pure projections from accepted research artefacts to the G1 read model.
 *
 * Every number here is lifted verbatim from the accepted source DTO or accepted report.
 * No metric is recomputed, rescaled or reinterpreted: a `*Percent` field is shown with the
 * percent unit the field name already carries, and no value is multiplied by 100.
 */

import {
  ResearchHistoryError,
  type ResearchHistoryMetric,
  type ResearchHistoryScenario,
  type ResearchHistoryCurvePoint,
  type ResearchHistoryVersion,
} from './contracts.js';

type JsonRecord = Record<string, unknown>;

function record(value: unknown, label: string): JsonRecord {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    throw new ResearchHistoryError('HISTORY_UNAVAILABLE', 409, `${label} is not a JSON object in the accepted source`);
  }
  return value as JsonRecord;
}

function optionalRecord(value: unknown): JsonRecord | null {
  return value === null || typeof value !== 'object' || Array.isArray(value) ? null : value as JsonRecord;
}

/**
 * The admitted display inputs are the accepted read envelopes: `{ dto, runtime }`.
 * The projection consumes the accepted DTO inside that envelope and never re-derives it.
 */
function unwrapEnvelope(value: unknown, label: string): { dto: JsonRecord; runtime: JsonRecord | null } {
  const outer = record(value, label);
  const inner = optionalRecord(outer.dto);
  if (!inner) {
    throw new ResearchHistoryError('HISTORY_UNAVAILABLE', 409, `${label} does not contain the accepted dto envelope`);
  }
  return { dto: inner, runtime: optionalRecord(outer.runtime) };
}

function text(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function numberOrNull(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function stringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string');
}

function dateOrNull(value: unknown): string | null {
  return typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value : null;
}

type MetricDefinition = { label: string; unit: string; unitSource: 'field_name' | 'none_declared' };

const PERCENT_UNIT: MetricDefinition = { label: '', unit: '%', unitSource: 'field_name' };
const COUNT_UNIT: MetricDefinition = { label: '', unit: '次', unitSource: 'field_name' };
const AMOUNT_UNIT: MetricDefinition = { label: '', unit: '金额（原源单位）', unitSource: 'none_declared' };

const PP_METRIC_DEFINITIONS: Record<string, MetricDefinition> = {
  totalReturnPercent: { label: '总收益率', unit: '%', unitSource: 'field_name' },
  annualizedReturnPercent: { label: '年化收益率', unit: '%', unitSource: 'field_name' },
  maxDrawdownPercent: { label: '最大回撤', unit: '%', unitSource: 'field_name' },
  volatilityPercent: { label: '年化波动率', unit: '%', unitSource: 'field_name' },
  sharpe: { label: '夏普比率', unit: '无量纲', unitSource: 'none_declared' },
  calmar: { label: '卡玛比率', unit: '无量纲', unitSource: 'none_declared' },
  turnoverRatePercent: { label: '换手率', unit: '%', unitSource: 'field_name' },
  totalCostCny: { label: '总成本', unit: 'CNY', unitSource: 'field_name' },
  costDragPercent: { label: '成本拖累', unit: '%', unitSource: 'field_name' },
  tradeCount: { label: '交易次数', unit: '次', unitSource: 'field_name' },
  endingValue: { label: '期末金额', unit: '金额（原源单位）', unitSource: 'none_declared' },
};

const ETF_METRIC_DEFINITIONS: Record<string, MetricDefinition> = {
  startDate: { label: '起始日', unit: '日期', unitSource: 'field_name' },
  endDate: { label: '结束日', unit: '日期', unitSource: 'field_name' },
  maxProfitDate: { label: '最大盈利日', unit: '日期', unitSource: 'field_name' },
  tradingDays: { label: '交易日数', unit: '天', unitSource: 'field_name' },
  initialCapital: { label: '初始资金', unit: '金额（原源单位）', unitSource: 'none_declared' },
  finalCapital: { label: '期末资金', unit: '金额（原源单位）', unitSource: 'none_declared' },
  totalReturnPercent: { label: '总收益率', unit: '%', unitSource: 'field_name' },
  annualizedReturnPercent: { label: '年化收益率', unit: '%', unitSource: 'field_name' },
  maxDrawdownPercent: { label: '最大回撤', unit: '%', unitSource: 'field_name' },
  maxProfitPercent: { label: '最大盈利', unit: '%', unitSource: 'field_name' },
  totalFees: { label: '总手续费', unit: '金额（原源单位）', unitSource: 'none_declared' },
  totalSlippage: { label: '总滑点', unit: '金额（原源单位）', unitSource: 'none_declared' },
  tradeCount: { label: '交易次数', unit: '次', unitSource: 'field_name' },
  buyCount: { label: '买入次数', unit: '次', unitSource: 'field_name' },
  sellCount: { label: '卖出次数', unit: '次', unitSource: 'field_name' },
  rotationExitCount: { label: '轮动退出次数', unit: '次', unitSource: 'field_name' },
  skippedInsufficientCashCount: { label: '资金不足跳过次数', unit: '次', unitSource: 'field_name' },
  averageExposurePercent: { label: '平均暴露', unit: '%', unitSource: 'field_name' },
  emptyDays: { label: '空仓天数', unit: '天', unitSource: 'field_name' },
  longestEmptyStreak: { label: '最长连续空仓天数', unit: '天', unitSource: 'field_name' },
};

function toMetrics(source: unknown, definitions: Record<string, MetricDefinition>): ResearchHistoryMetric[] {
  const metrics = optionalRecord(source);
  if (!metrics) return [];
  return Object.entries(metrics).map(([key, value]) => {
    const definition = definitions[key] ?? { label: key, unit: '原源未声明', unitSource: 'none_declared' as const };
    return {
      key,
      label: definition.label || key,
      unit: definition.unit,
      unitSource: definition.unitSource,
      value: typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' ? value : null,
      sourceKey: key,
    };
  });
}

function percentageMetric(key: string, label: string, value: number | null): ResearchHistoryMetric {
  return { key, label, unit: '%', unitSource: 'field_name', value, sourceKey: key };
}

export type PpProjection = {
  version: ResearchHistoryVersion;
  scenarios: ResearchHistoryScenario[];
};

const PP_SCENARIO_ORDER = ['buy_and_hold', 'weekly', 'semi_monthly', 'monthly', 'quarterly', 'drift_3pp'];

function projectPpCurve(scenario: JsonRecord): ResearchHistoryCurvePoint[] {
  const raw = Array.isArray(scenario.storedCurve) ? scenario.storedCurve : [];
  const points: ResearchHistoryCurvePoint[] = [];
  for (const item of raw) {
    const point = optionalRecord(item);
    if (!point) continue;
    const date = dateOrNull(point.date);
    const value = numberOrNull(point.netValue);
    if (!date || value === null) continue;
    const extra: Record<string, number> = {};
    for (const key of ['cumulativeReturnPercent', 'dailyReturnPercent']) {
      const numeric = numberOrNull(point[key]);
      if (numeric !== null) extra[key] = numeric;
    }
    points.push({
      date,
      valueKey: 'netValue',
      value,
      drawdown: numberOrNull(point.drawdownPercent),
      extra,
    });
  }
  return points;
}

/**
 * Projects the accepted permanent-portfolio history DTO.
 * The DTO is consumed as accepted; it is never re-derived from the original research file.
 */
export function projectPpHistory(fileValue: unknown, sourceDigest: string, dependencyDigest: string): PpProjection {
  const { dto, runtime } = unwrapEnvelope(fileValue, 'PP history envelope');
  if (dto.strategyKey !== 'permanent_portfolio') {
    throw new ResearchHistoryError('HISTORY_UNAVAILABLE', 409, 'accepted PP DTO does not declare strategyKey permanent_portfolio');
  }
  const provenance = optionalRecord(dto.provenance) ?? {};
  const sourceReported = optionalRecord(dto.sourceReported) ?? {};
  const requestedPeriod = optionalRecord(dto.requestedPeriod) ?? {};
  const actualPeriod = optionalRecord(dto.actualPeriod) ?? {};
  const audit = optionalRecord(dto.sourceDataTruthAudit) ?? {};
  const initialCapital = numberOrNull(dto.initialCapital);
  const components = Array.isArray(dto.components) ? dto.components : [];

  const rawScenarios = Array.isArray(dto.scenarios) ? dto.scenarios : [];
  const scenarios: ResearchHistoryScenario[] = rawScenarios.map((item) => {
    const scenario = record(item, 'PP scenario');
    const curve = projectPpCurve(scenario);
    return {
      scenarioId: text(scenario.scenarioId) ?? 'unknown',
      scenarioLabel: text(scenario.scenarioLabel) ?? text(scenario.scenarioId) ?? '未命名场景',
      sourceStatus: text(scenario.sourceStatus) ?? 'unknown',
      metrics: toMetrics(scenario.storedMetrics, PP_METRIC_DEFINITIONS),
      validationMetrics: toMetrics(scenario.storedValidationMetrics, PP_METRIC_DEFINITIONS),
      curvePointCount: curve.length,
      curvePointCountInWindow: curve.length,
      curveFirstDate: curve[0]?.date ?? null,
      curveLastDate: curve[curve.length - 1]?.date ?? null,
      curveValueKey: 'netValue',
      curveExtraKeys: ['cumulativeReturnPercent', 'dailyReturnPercent'],
      blockedReasons: stringArray(scenario.blockedReasons),
      warnings: stringArray(scenario.warnings),
      storedCurve: curve,
    };
  }).sort((left, right) => {
    const leftIndex = PP_SCENARIO_ORDER.indexOf(left.scenarioId);
    const rightIndex = PP_SCENARIO_ORDER.indexOf(right.scenarioId);
    if (leftIndex === -1 && rightIndex === -1) return left.scenarioId.localeCompare(right.scenarioId);
    if (leftIndex === -1) return 1;
    if (rightIndex === -1) return -1;
    return leftIndex - rightIndex;
  });

  const upstreamSha = text(provenance.sha256);
  const version: ResearchHistoryVersion = {
    versionId: upstreamSha ? `legacy-pp-${upstreamSha.slice(0, 12)}` : `legacy-pp-${sourceDigest.slice(0, 12)}`,
    strategyKey: 'permanent_portfolio',
    displayName: text(optionalRecord(dto.selectedStrategy)?.displayName) ?? '永久组合（经典模板历史）',
    // The original accepted research run identity was never verified, so the public run id
    // stays null. The source-reported value is kept under facts only.
    runId: null,
    releaseId: null,
    sourceDigest,
    upstreamSourceSha256: upstreamSha,
    dependencyDigest,
    evidenceRole: 'accepted_history_dto',
    acceptanceState: null,
    executionEligible: false,
    asOf: text(sourceReported.generatedAt),
    period: dateOrNull(actualPeriod.startDate) && dateOrNull(actualPeriod.endDate)
      ? { start: dateOrNull(actualPeriod.startDate)!, end: dateOrNull(actualPeriod.endDate)! }
      : null,
    sourcePeriod: dateOrNull(actualPeriod.startDate) && dateOrNull(actualPeriod.endDate)
      ? { start: dateOrNull(actualPeriod.startDate)!, end: dateOrNull(actualPeriod.endDate)! }
      : null,
    requestedPeriod: dateOrNull(requestedPeriod.startDate) && dateOrNull(requestedPeriod.endDate)
      ? { start: dateOrNull(requestedPeriod.startDate)!, end: dateOrNull(requestedPeriod.endDate)! }
      : null,
    limitations: [...stringArray(dto.sourceGlobalCaveats), ...stringArray(audit.warnings)],
    blockers: stringArray(dto.blockers),
    scenarios,
    availability: scenarios.some((scenario) => scenario.curvePointCount > 0) ? 'available' : 'not_available',
    availabilityReason: scenarios.some((scenario) => scenario.curvePointCount > 0)
      ? null
      : '已接受PP DTO未包含可展示的原净值曲线',
    metrics: initialCapital === null ? [] : [
      { key: 'initialCapital', label: '初始资金', unit: '金额（原源单位）', unitSource: 'none_declared', value: initialCapital, sourceKey: 'initialCapital' },
      { key: 'tradingDays', label: '实际交易日数', unit: '天', unitSource: 'field_name', value: numberOrNull(actualPeriod.tradingDays), sourceKey: 'actualPeriod.tradingDays' },
    ],
    provenance: {
      logicalSourcePath: text(provenance.logicalSourcePath),
      sandboxCopyPath: text(provenance.sandboxCopyPath),
      bytes: numberOrNull(provenance.bytes),
      sha256: upstreamSha,
      originalAcceptedManifestSha256: text(provenance.originalAcceptedManifestSha256),
      originalAcceptanceReceipt: text(provenance.originalAcceptanceReceipt),
      originalAttestedRunId: text(provenance.originalAttestedRunId),
      sourceKind: text(dto.sourceKind),
      consumptionMode: text(dto.consumptionMode),
      identityStatus: text(dto.identityStatus),
      isActualAccountPolicy: dto.isActualAccountPolicy === true,
    },
    facts: {
      sourceDataTruthAudit: {
        status: text(audit.status),
        independentlyReverified: audit.independentlyReverified === true,
        blockers: stringArray(audit.blockers),
        warnings: stringArray(audit.warnings),
      },
      components,
      executionAssumptions: optionalRecord(dto.executionAssumptions) ?? {},
      sourceReported: {
        inputSchema: text(sourceReported.inputSchema),
        resultSchema: text(sourceReported.resultSchema),
        studySchema: text(sourceReported.studySchema),
        generatedAt: text(sourceReported.generatedAt),
        runId: text(sourceReported.runId),
      },
      sourceReportedPreferredScenarioId: text(dto.sourceReportedPreferredScenarioId),
      eligibleForCurrentAdvice: dto.eligibleForCurrentAdvice === true,
      readRuntime: runtime
        ? { observedAt: text(runtime.observedAt), inputHashesVerified: runtime.inputHashesVerified === true }
        : null,
    },
  };

  return { version, scenarios };
}

export type EtfProjection = {
  version: ResearchHistoryVersion;
  scenarios: ResearchHistoryScenario[];
};

function projectEtfCurve(scenario: JsonRecord): ResearchHistoryCurvePoint[] {
  const raw = Array.isArray(scenario.storedCurve) ? scenario.storedCurve : [];
  const points: ResearchHistoryCurvePoint[] = [];
  for (const item of raw) {
    const point = optionalRecord(item);
    if (!point) continue;
    const date = dateOrNull(point.date);
    const value = numberOrNull(point.equity);
    if (!date || value === null) continue;
    const extra: Record<string, number> = {};
    for (const key of ['cash', 'investedValue']) {
      const numeric = numberOrNull(point[key]);
      if (numeric !== null) extra[key] = numeric;
    }
    points.push({
      date,
      valueKey: 'equity',
      value,
      drawdown: numberOrNull(point.drawdownPercent),
      extra,
    });
  }
  return points;
}

/**
 * Projects the accepted industry-ETF rotation history DTO (the accepted V1.0 baseline).
 * The variant is the accepted `adaptive_main_wave_rrg` baseline; the DTO carries one curve.
 */
export function projectEtfHistory(fileValue: unknown, sourceDigest: string, dependencyDigest: string): EtfProjection {
  const { dto, runtime } = unwrapEnvelope(fileValue, 'ETF history envelope');
  if (dto.strategyKey !== 'industry_etf_rotation_cn') {
    throw new ResearchHistoryError('HISTORY_UNAVAILABLE', 409, 'accepted ETF DTO does not declare strategyKey industry_etf_rotation_cn');
  }
  const provenance = optionalRecord(dto.provenance) ?? {};
  const provenanceInputs = Array.isArray(provenance.inputs) ? provenance.inputs : [];
  const reportInput = provenanceInputs
    .map((item) => optionalRecord(item))
    .find((item) => item && text(item?.role) === 'report');
  const upstreamSha = text(reportInput?.sha256) ?? null;
  const sourceReported = optionalRecord(dto.sourceReported) ?? {};
  const dataPeriod = optionalRecord(dto.dataPeriod) ?? {};
  const variant = optionalRecord(dto.selectedVariant) ?? {};

  // The accepted ETF DTO carries one accepted baseline: storedMetrics and storedCurve sit at
  // the top level of the accepted envelope, not inside a scenario array.
  const curve = projectEtfCurve(dto);
  const scenarios: ResearchHistoryScenario[] = [{
    scenarioId: text(variant.id) ?? 'adaptive_main_wave_rrg',
    scenarioLabel: text(variant.name) ?? '已接受基线',
    sourceStatus: 'accepted_baseline',
    metrics: toMetrics(dto.storedMetrics, ETF_METRIC_DEFINITIONS),
    validationMetrics: [],
    curvePointCount: curve.length,
    curvePointCountInWindow: curve.length,
    curveFirstDate: curve[0]?.date ?? null,
    curveLastDate: curve[curve.length - 1]?.date ?? null,
    curveValueKey: 'equity',
    curveExtraKeys: ['cash', 'investedValue'],
    blockedReasons: [],
    warnings: [],
    storedCurve: curve,
  }];

  const version: ResearchHistoryVersion = {
    versionId: upstreamSha ? `legacy-etf-${upstreamSha.slice(0, 12)}` : `legacy-etf-${sourceDigest.slice(0, 12)}`,
    strategyKey: 'industry_etf_rotation_cn',
    displayName: text(variant.name) ?? 'A股行业ETF轮动（已接受基线）',
    // The original accepted research run identity was never verified, so the public run id
    // stays null. The source-reported backtest id is kept under facts only.
    runId: null,
    releaseId: null,
    sourceDigest,
    upstreamSourceSha256: upstreamSha,
    dependencyDigest,
    evidenceRole: 'accepted_history_dto',
    acceptanceState: null,
    executionEligible: false,
    asOf: text(dto.sourceGeneratedAt),
    period: dateOrNull(dataPeriod.analysisStartDate) && dateOrNull(dataPeriod.analysisEndDate)
      ? { start: dateOrNull(dataPeriod.analysisStartDate)!, end: dateOrNull(dataPeriod.analysisEndDate)! }
      : null,
    sourcePeriod: dateOrNull(dataPeriod.analysisStartDate) && dateOrNull(dataPeriod.analysisEndDate)
      ? { start: dateOrNull(dataPeriod.analysisStartDate)!, end: dateOrNull(dataPeriod.analysisEndDate)! }
      : null,
    requestedPeriod: null,
    limitations: stringArray(dto.limitations),
    blockers: stringArray(dto.blockers),
    scenarios,
    availability: scenarios.some((scenario) => scenario.curvePointCount > 0) ? 'available' : 'not_available',
    availabilityReason: scenarios.some((scenario) => scenario.curvePointCount > 0)
      ? null
      : '已接受ETF DTO未包含可展示的权益曲线',
    metrics: [],
    provenance: {
      inputs: provenanceInputs,
      originalAcceptedManifestSha256: text(provenance.originalAcceptedManifestSha256),
      originalAcceptanceReceipt: text(provenance.originalAcceptanceReceipt),
      originalAttestedRunId: text(provenance.originalAttestedRunId),
      sourceKind: text(dto.sourceKind),
      consumptionMode: text(dto.consumptionMode),
      identityStatus: text(dto.identityStatus),
    },
    facts: {
      selectedVariant: { id: text(variant.id), name: text(variant.name) },
      dataPeriod: {
        analysisStartDate: dateOrNull(dataPeriod.analysisStartDate),
        analysisEndDate: dateOrNull(dataPeriod.analysisEndDate),
        dataSnapshotEndDate: dateOrNull(dataPeriod.dataSnapshotEndDate),
      },
      sourceReported: {
        schemaVersion: text(sourceReported.schemaVersion),
        backtestId: text(sourceReported.backtestId),
        strategyVersion: text(sourceReported.strategyVersion),
        researchVersion: text(sourceReported.researchVersion),
        engineVersion: text(sourceReported.engineVersion),
        registryVersion: text(sourceReported.registryVersion),
        specificationHash: text(sourceReported.specificationHash),
        snapshotHash: text(sourceReported.snapshotHash),
      },
      eligibleForCurrentAdvice: dto.eligibleForCurrentAdvice === true,
      readRuntime: runtime
        ? { observedAt: text(runtime.observedAt), inputHashesVerified: runtime.inputHashesVerified === true }
        : null,
    },
  };

  return { version, scenarios };
}

export type QqqAcceptanceProjection = {
  acceptanceState: string | null;
  humanAccepted: boolean;
  researchPromotion: boolean;
  independentEconomicEvidenceQualified: boolean;
  executionReady: boolean;
  recordedUTC: string | null;
  scope: string | null;
  nextBoundary: string | null;
  limitations: string[];
  facts: Record<string, unknown>;
};

export function projectQqqAcceptance(value: unknown): QqqAcceptanceProjection {
  const receipt = record(value, 'QQQ Gate B acceptance receipt');
  const limitations: string[] = [];
  if (receipt.researchPromotion !== true) limitations.push('研究未晋升（receipt.researchPromotion 非 true）');
  if (receipt.independentEconomicEvidenceQualified !== true) limitations.push('独立经济证据未合格（receipt.independentEconomicEvidenceQualified 非 true）');
  if (receipt.executionReady !== true) limitations.push('未具备执行资格（receipt.executionReady 非 true）');
  return {
    acceptanceState: text(receipt.state),
    humanAccepted: receipt.humanAccepted === true,
    researchPromotion: receipt.researchPromotion === true,
    independentEconomicEvidenceQualified: receipt.independentEconomicEvidenceQualified === true,
    executionReady: receipt.executionReady === true,
    recordedUTC: text(receipt.recordedUTC),
    scope: text(receipt.scope),
    nextBoundary: text(receipt.nextBoundary),
    limitations,
    facts: {
      stage: text(receipt.stage),
      event: text(receipt.event),
      userStatement: text(receipt.userStatement),
      sealedManifestSHA256: text(receipt.sealedManifestSHA256),
      sealedFiles: numberOrNull(receipt.sealedFiles),
      historicalPendingReceipts: text(receipt.historicalPendingReceipts),
      references: optionalRecord(receipt.references) ?? {},
    },
  };
}

export type DividendHandoffProjection = {
  acceptanceState: string | null;
  dataArtifactsApproved: string[];
  referencedButNotAdmitted: { path: string; sha256: string }[];
  limitations: string[];
  blockers: string[];
  facts: Record<string, unknown>;
};

/**
 * Projects the accepted 242/243 dividend handoff pair.
 * The 243 manifest lists files that the handoff refers to; only the two admitted display
 * inputs are readable here. Every other referenced file stays closed.
 */
export function projectDividendHandoff(manifestValue: unknown): DividendHandoffProjection {
  const manifest = record(manifestValue, 'dividend handoff manifest');
  const referenced = optionalRecord(manifest.filesRelativeToRepositoryRoot) ?? {};
  const admittedNames = new Set(['242_C1T_FAMS_READONLY_HISTORY_ADAPTATION_HANDOFF.md']);
  const referencedButNotAdmitted = Object.entries(referenced)
    .filter(([path]) => !admittedNames.has(path.split('/').pop() ?? ''))
    .map(([path, sha256]) => ({ path, sha256: typeof sha256 === 'string' ? sha256 : '' }));

  const dataArtifacts = Array.isArray(manifest.dataArtifactsApprovedByThisManifest)
    ? manifest.dataArtifactsApprovedByThisManifest.filter((item): item is string => typeof item === 'string')
    : [];

  const limitations = [
    '交接清单未批准任何数据工件（dataArtifactsApprovedByThisManifest 为空）',
    '逐日序列未准入，因此不展示曲线',
    '不重放研究，不打开受保护值',
    'U2 / 旧 C1 / C2 不改挂 C1-T',
  ];
  const blockers = [
    'NO_ADMITTED_DAILY_SERIES',
    'RESEARCH_REPLAY_NOT_PERMITTED',
    'PROTECTED_VALUES_NOT_ADMITTED',
    'PRODUCTION_OR_TRADING_NOT_PERMITTED',
    'ACCOUNT_INTEGRATION_NOT_PERMITTED',
  ];

  return {
    acceptanceState: text(manifest.implementationState),
    dataArtifactsApproved: dataArtifacts,
    referencedButNotAdmitted,
    limitations,
    blockers,
    facts: {
      schemaVersion: text(manifest.schemaVersion),
      scope: text(manifest.scope),
      intendedOwnerWindow: text(manifest.intendedOwnerWindow),
      permitResearchReplay: manifest.permitResearchReplay === true,
      permitProtectedValueOpens: manifest.permitProtectedValueOpens === true,
      permitProductionOrTrading: manifest.permitProductionOrTrading === true,
      permitAccountIntegration: manifest.permitAccountIntegration === true,
      referencedFileCount: Object.keys(referenced).length,
    },
  };
}

export type LeaderAdmissionProjection = {
  acceptanceState: string | null;
  currentSelectionReady: boolean | null;
  historicalAdmissionReady: boolean | null;
  limitations: string[];
  blockers: string[];
  facts: Record<string, unknown>;
};

/** Projects the accepted 1458 admission decision. No selection, ranking or quote result is derived. */
export function projectLeaderAdmission(markdown: string): LeaderAdmissionProjection {
  const currentSelectionReady = markdown.match(/currentSelectionReady\s*=\s*(true|false)/i)?.[1]?.toLowerCase() ?? null;
  const historicalAdmissionReady = markdown.match(/historicalAdmissionReady\s*=\s*(true|false)/i)?.[1]?.toLowerCase() ?? null;
  const admitted = /NOT_ADMITTED/.test(markdown);
  const limitations = [
    '正式研究状态为 NOT_ADMITTED，未获准选股、排名或行情结果',
    'currentSelectionReady=false，historicalAdmissionReady=false',
    '成员资格为 PARTIAL，不以缺项凑排名',
    '派生预留偏差待人工接收，未追加研究或扩量',
  ];
  const blockers = [
    'RESEARCH_NOT_ADMITTED',
    'NO_ADMITTED_SELECTION_OR_RANKING',
    'NO_ADMITTED_QUOTE_OR_MARKET_RESULT',
    'DERIVED_RESOURCE_DEVIATION_AWAITING_HUMAN_RECEIPT',
  ];
  return {
    acceptanceState: admitted ? 'NOT_ADMITTED' : null,
    currentSelectionReady: currentSelectionReady === null ? null : currentSelectionReady === 'true',
    historicalAdmissionReady: historicalAdmissionReady === null ? null : historicalAdmissionReady === 'true',
    limitations,
    blockers,
    facts: {
      formalResearchStatus: admitted ? 'NOT_ADMITTED' : null,
      decisionOptionsOffered: ['A_官方完整011硬门', 'B_当期官方完整大类母集＋原文可追溯业务分层'],
      humanReceiptPending: true,
    },
  };
}

export function extractAcceptanceState(markdown: string, token: string): string | null {
  return markdown.includes(token) ? token : null;
}

export { PERCENT_UNIT, COUNT_UNIT, AMOUNT_UNIT, percentageMetric };
