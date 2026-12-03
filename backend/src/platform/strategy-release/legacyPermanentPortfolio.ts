import fs from 'node:fs';
import path from 'node:path';
import { requireCondition as check, permissionBoundary } from './contracts.js';
import { object, parseControlJson, readBounded, timestamp, exactEqual, text } from './validate.js';
import { record, parseLegacyJson, verifyLegacyStamps, type LegacyRequest } from './legacyIndustryEtf.js';

export const PP_CONTRACT = 'fip.p1.legacy-pp-history.v1.6';
export const PP_INPUT = { path: '/repo/docs/p1-pp-input/report.json', bytes: 11471320,
  sha256: '9a9efae15fc2d275f0ee83eafa2b1cd6e220fa506b56af412f5aa21ad5f1d81a' } as const;
export const PP_SCENARIOS = ['buy_and_hold', 'weekly', 'semi_monthly', 'monthly', 'quarterly', 'drift_3pp'] as const;
export function readPpRequired(file: string, maximum: number, hash?: string, bytes?: number) {
  return readBounded(file, maximum, hash, bytes, { missingCode: 'BLOCKED_INPUT_NOT_HANDED_OVER' });
}
export function validatePpActivation(value: unknown, now: Date) {
  const a = object(value, ['schemaVersion', 'stageId', 'contractVersion', 'consumerPrincipal', 'userApprovalRef', 'scope',
    'issuedAt', 'validUntil', 'input', 'phase', 'sourceSetSha256', 'jobId', 'expectedFactsSha256']);
  check(a.schemaVersion === 'fams.p1.legacy-pp-activation.v1' && a.stageId === 'FIP-P1-SEALED-RELEASE'
    && a.contractVersion === PP_CONTRACT && a.consumerPrincipal === 'FAMS_PLATFORM_P1', 'AUTHORIZATION_INVALID');
  check(a.userApprovalRef === 'user-explicit-2026-11-22-route-a-pp-history-two-jobs'
    && exactEqual(a.scope, ['read_result', 'read_evidence']) && exactEqual(a.input, PP_INPUT), 'AUTHORIZATION_INVALID');
  check(Number.isFinite(now.getTime()) && timestamp(a.issuedAt) <= now.getTime() && timestamp(a.validUntil) > now.getTime(), 'AUTHORIZATION_INVALID');
  check(typeof a.sourceSetSha256 === 'string' && /^[a-f0-9]{64}$/.test(a.sourceSetSha256), 'IDENTITY_MISMATCH');
  check((a.phase === 'inspect' && a.jobId === 'fip-p1-pp-inspect-v16') || (a.phase === 'final' && a.jobId === 'fip-p1-pp-final-v16'), 'AUTHORIZATION_INVALID');
  check(a.phase === 'inspect' ? a.expectedFactsSha256 === null : typeof a.expectedFactsSha256 === 'string' && /^[a-f0-9]{64}$/.test(a.expectedFactsSha256), 'IDENTITY_MISMATCH');
  return a;
}
export function loadPp(request: LegacyRequest, now = new Date()) {
  check(process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1' && process.cwd() === '/repo/backend', 'AUTHORIZATION_INVALID');
  check(fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').some(line => {
    const p = line.split(' '); return p[4] === '/repo/docs' && p[5].split(',').includes('ro');
  }), 'AUTHORIZATION_INVALID');
  check(path.resolve(request.activationPath) === '/repo/docs/p1-pp-control/activation.json'
    && /^[a-f0-9]{64}$/.test(request.activationSha256), 'AUTHORIZATION_INVALID');
  const control = readPpRequired(request.activationPath, 65536, request.activationSha256);
  const activation = validatePpActivation(parseControlJson(control.bytes), now);
  const input = readPpRequired(PP_INPUT.path, 16777216, PP_INPUT.sha256, PP_INPUT.bytes);
  const raw = record(parseLegacyJson(input.bytes));
  const verifyStamps = () => verifyLegacyStamps([control.stamp, input.stamp]); verifyStamps();
  return { raw, activation, verifyStamps };
}
function selectedStudy(raw: Record<string, unknown>) {
  const input = record(raw.input); const result = record(raw.result); const study = record(result.classicPortfolioStudy);
  check(input.schemaVersion === 'portfolio.strategy_backtest.input.v1'
    && result.schemaVersion === 'portfolio.strategy_backtest.result.v1' && study.schemaVersion === 'portfolio.classic_strategy_study.v1');
  check(Array.isArray(study.strategies) && study.strategies.length <= 100);
  const matches = study.strategies.map(record).filter(s => s.strategyId === 'permanent_portfolio');
  check(matches.length === 1, 'IDENTITY_MISMATCH');
  return { input, result, study, strategy: matches[0] };
}
function fields(value: unknown): unknown {
  if (Array.isArray(value)) return { type: 'array', length: value.length, firstKeys: value[0] && typeof value[0] === 'object' ? Object.keys(value[0]) : null };
  if (value && typeof value === 'object') return { type: 'object', keys: Object.keys(value) };
  return { type: value === null ? 'null' : typeof value };
}
export function inspectPp(request: LegacyRequest) {
  const source = loadPp(request); check(source.activation.phase === 'inspect', 'AUTHORIZATION_INVALID');
  const { input, result, study, strategy } = selectedStudy(source.raw);
  check(Array.isArray(strategy.scenarios));
  const out = { schemaVersion: 'fams.p1.pp-inspection.v1', inputKind: 'real_pinned_classic_history',
    sourceReported: { inputSchema: input.schemaVersion, resultSchema: result.schemaVersion, studySchema: study.schemaVersion,
      generatedAt: study.generatedAt, runId: result.runId ?? null },
    requestedPeriod: study.requestedPeriod, actualPeriod: study.actualPeriod, initialCapital: study.initialCapital,
    inputRequestIdentity: Object.fromEntries(['startDate', 'endDate', 'initialCapital'].map(k => [k, record(input.request)[k]])),
    resultRequestIdentity: Object.fromEntries(['startDate', 'endDate', 'initialCapital'].map(k => [k, record(result.request)[k]])),
    selectedStrategy: { strategyId: strategy.strategyId, displayName: strategy.displayName, components: strategy.components,
      preferredScenarioId: strategy.preferredScenarioId, scenarios: strategy.scenarios.map(v => {
        const s = record(v); return { scenarioId: s.scenarioId, scenarioLabel: s.scenarioLabel, status: s.status,
          metrics: s.metrics, validationMetrics: s.validationMetrics, equityCurve: fields(s.equityCurve),
          firstPoint: Array.isArray(s.equityCurve) ? s.equityCurve[0] ?? null : null,
          lastPoint: Array.isArray(s.equityCurve) ? s.equityCurve.at(-1) ?? null : null,
          blockedReasons: s.blockedReasons, warnings: s.warnings };
      }) },
    executionAssumptions: study.executionAssumptions, auditStatus: record(study.dataTruthAudit).status,
    auditBlockers: record(study.dataTruthAudit).blockers, auditWarnings: record(study.dataTruthAudit).warnings,
    caveats: record(study.conclusion).caveats, studyShape: Object.fromEntries(Object.entries(study).filter(([k]) => !['strategies', 'conclusion'].includes(k)).map(([k, v]) => [k, fields(v)])),
    originalAcceptanceAttested: false, ...permissionBoundary(), isActualAccountPolicy: false,
  }; source.verifyStamps(); return out;
}

const metricKeys = ['totalReturnPercent', 'annualizedReturnPercent', 'maxDrawdownPercent', 'volatilityPercent', 'sharpe', 'calmar',
  'turnoverRatePercent', 'totalCostCny', 'costDragPercent', 'tradeCount', 'endingValue'];
const curveKeys = ['date', 'netValue', 'cumulativeReturnPercent', 'dailyReturnPercent', 'drawdownPercent'];
function date(value: unknown): string { check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)); timestamp(`${value}T00:00:00Z`); return value; }
function number(value: unknown): number { check(typeof value === 'number' && Number.isFinite(value)); return value; }
function strings(value: unknown): string[] { check(Array.isArray(value) && value.length <= 100); value.forEach(v => text(v, 4096)); return [...value] as string[]; }
function metrics(value: unknown) {
  const m = object(value, metricKeys);
  for (const k of metricKeys) if (!['sharpe', 'calmar'].includes(k) || m[k] !== null) number(m[k]);
  check(Number.isSafeInteger(m.tradeCount) && (m.tradeCount as number) >= 0);
  check((m.maxDrawdownPercent as number) <= 0);
  return Object.fromEntries(metricKeys.map(k => [k, m[k]]));
}
export function projectPp(value: unknown) {
  const { input, result, study, strategy } = selectedStudy(record(value));
  for (const source of [result, study]) {
    check(source.notTradingAdvice === true);
    check(Array.isArray(source.prohibitedActions) && exactEqual([...source.prohibitedActions].sort(), ['ADD', 'AUTO_TRADE', 'ORDER_CREATE', 'REDUCE']));
    for (const k of ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed']) check(source[k] === undefined || source[k] === false);
  }
  const requested = object(study.requestedPeriod, ['startDate', 'endDate']);
  const actual = object(study.actualPeriod, ['startDate', 'endDate', 'tradingDays']);
  date(requested.startDate); date(requested.endDate); date(actual.startDate); date(actual.endDate);
  check((requested.startDate as string) <= (actual.startDate as string) && (actual.startDate as string) <= (actual.endDate as string)
    && (actual.endDate as string) <= (requested.endDate as string));
  check(Number.isSafeInteger(actual.tradingDays) && (actual.tradingDays as number) > 0 && (actual.tradingDays as number) <= 10000);
  const initialCapital = number(study.initialCapital); check(initialCapital > 0);
  for (const request of [record(input.request), record(result.request)]) check(request.startDate === requested.startDate
    && request.endDate === requested.endDate && request.initialCapital === initialCapital, 'IDENTITY_MISMATCH');
  timestamp(study.generatedAt); text(strategy.displayName, 512);
  if (result.runId !== undefined && result.runId !== null) text(result.runId, 4096);
  check(Array.isArray(strategy.components) && strategy.components.length === 4);
  const expected = new Map([['stock', '510300'], ['bond', '511260'], ['gold', '518880'], ['cash', 'CNY_FIXED_1PCT']]);
  const components = strategy.components.map(value => {
    const c = record(value); check(typeof c.assetClass === 'string' && expected.get(c.assetClass) === c.symbol
      && c.targetWeightPercent === 25, 'IDENTITY_MISMATCH'); expected.delete(c.assetClass);
    const keys = ['assetClass', 'symbol', 'name', 'targetWeightPercent', 'evidenceRefs', ...(c.assetClass === 'cash' ? [] : ['proxySymbol', 'proxyReason'])]; object(c, keys);
    text(c.symbol, 128); text(c.name, 512); strings(c.evidenceRefs);
    if (c.assetClass !== 'cash') { check(c.proxySymbol === c.symbol); text(c.proxyReason, 4096); }
    return { ...c, evidenceRefs: strings(c.evidenceRefs) };
  });
  check(expected.size === 0, 'IDENTITY_MISMATCH');
  const assumptions = object(study.executionAssumptions, ['signalTime', 'executionPrice', 'lotSize', 'feeRate', 'minCommissionCny', 'slippageRate', 'stampDutyRate', 'cashAssetId', 'cashAnnualRate']);
  check(assumptions.signalTime === 'previous_close' && assumptions.executionPrice === 'next_open'
    && assumptions.cashAssetId === 'CNY_FIXED_1PCT' && assumptions.stampDutyRate === 0);
  for (const k of ['lotSize', 'feeRate', 'minCommissionCny', 'slippageRate', 'cashAnnualRate']) number(assumptions[k]);
  check(Number.isSafeInteger(assumptions.lotSize) && (assumptions.lotSize as number) > 0);
  check(Array.isArray(strategy.scenarios) && strategy.scenarios.length === PP_SCENARIOS.length);
  check(exactEqual(strategy.scenarios.map(v => record(v).scenarioId).sort(), [...PP_SCENARIOS].sort()), 'IDENTITY_MISMATCH');
  const scenarios = strategy.scenarios.map(value => {
    const s = record(value); text(s.scenarioLabel, 512); check(s.status === 'completed' || s.status === 'insufficient');
    const blockedReasons = strings(s.blockedReasons); const warnings = strings(s.warnings);
    check(Array.isArray(s.equityCurve) && s.equityCurve.length <= 10000);
    let previous = '';
    const storedCurve = s.equityCurve.map(v => {
      const p = object(v, curveKeys); const d = date(p.date);
      check(d > previous && d >= (actual.startDate as string) && d <= (actual.endDate as string)); previous = d;
      for (const k of curveKeys.filter(k => k !== 'date')) number(p[k]); check((p.netValue as number) >= 0 && (p.drawdownPercent as number) <= 0);
      return { date: d, netValue: p.netValue as number, cumulativeReturnPercent: p.cumulativeReturnPercent as number,
        dailyReturnPercent: p.dailyReturnPercent as number, drawdownPercent: p.drawdownPercent as number };
    });
    if (s.status === 'completed') check(storedCurve.length === actual.tradingDays && storedCurve[0]?.date === actual.startDate
      && storedCurve.at(-1)?.date === actual.endDate);
    else check(storedCurve.length === 0 && blockedReasons.length > 0);
    return { scenarioId: s.scenarioId as string, scenarioLabel: s.scenarioLabel, sourceStatus: s.status,
      storedMetrics: metrics(s.metrics), storedValidationMetrics: metrics(s.validationMetrics), storedCurve, blockedReasons, warnings };
  });
  check(strategy.preferredScenarioId === null || PP_SCENARIOS.includes(strategy.preferredScenarioId as typeof PP_SCENARIOS[number]));
  const audit = record(study.dataTruthAudit); check(audit.status === 'passed' || audit.status === 'blocked');
  const sourceDataTruthAudit = { status: audit.status, independentlyReverified: false, blockers: strings(audit.blockers), warnings: strings(audit.warnings) };
  const sourceGlobalCaveats = strings(record(study.conclusion).caveats);
  return { sourceReported: { inputSchema: input.schemaVersion, resultSchema: result.schemaVersion, studySchema: study.schemaVersion,
    generatedAt: study.generatedAt as string, runId: (result.runId ?? null) as string | null },
    requestedPeriod: { ...requested }, actualPeriod: { ...actual }, initialCapital,
    selectedStrategy: { strategyId: 'permanent_portfolio', displayName: strategy.displayName }, components,
    executionAssumptions: { ...assumptions }, sourceReportedPreferredScenarioId: strategy.preferredScenarioId as string | null,
    scenarios, sourceDataTruthAudit, sourceGlobalCaveats };
}
export function ppFacts(p: ReturnType<typeof projectPp>) {
  return { sourceReported: p.sourceReported, requestedPeriod: p.requestedPeriod, actualPeriod: p.actualPeriod, initialCapital: p.initialCapital,
    components: p.components, executionAssumptions: p.executionAssumptions, preferredScenarioId: p.sourceReportedPreferredScenarioId,
    scenarios: p.scenarios.map(s => ({ scenarioId: s.scenarioId, metrics: s.storedMetrics, validationMetrics: s.storedValidationMetrics,
      curveCount: s.storedCurve.length, firstPoint: s.storedCurve[0] ?? null, lastPoint: s.storedCurve.at(-1) ?? null })) };
}
export function assertPpExpected(p: ReturnType<typeof projectPp>, expected: unknown) {
  check(exactEqual(ppFacts(p), expected), 'IDENTITY_MISMATCH');
}
export function readPp(request: LegacyRequest) {
  const source = loadPp(request); check(source.activation.phase === 'final', 'AUTHORIZATION_INVALID');
  const p = projectPp(source.raw);
  const expected = readPpRequired('/repo/docs/p1-pp-control/expected-facts.json', 65536, source.activation.expectedFactsSha256 as string);
  assertPpExpected(p, parseControlJson(expected.bytes)); source.verifyStamps(); verifyLegacyStamps([expected.stamp]);
  const blockers = ['LEGACY_SOURCE_ACCEPTANCE_UNVERIFIED', 'CLASSIC_TEMPLATE_NOT_ACCOUNT_POLICY', 'HISTORICAL_ONLY_NOT_CURRENT_ADVICE', 'P1_READ_ONLY_SCOPE', 'SOURCE_DATA_TRUTH_NOT_REVERIFIED'];
  if (p.sourceDataTruthAudit.status === 'blocked') blockers.push('SOURCE_DATA_AUDIT_BLOCKED');
  if (p.scenarios.some(s => s.sourceStatus === 'insufficient')) blockers.push('SCENARIO_INSUFFICIENT');
  if (p.scenarios.some(s => s.warnings.some(w => w.includes('qfq_factor_used_to_infer_cash_distributions')))) blockers.push('SOURCE_DISTRIBUTION_METHOD_WARNING');
  const dto = { schemaVersion: 'fams.p1.legacy-pp-history.v1', strategyKey: 'permanent_portfolio', sourceKind: 'legacy_classic_template',
    consumptionMode: 'historical_read_only', identityStatus: 'unverified', isActualAccountPolicy: false,
    provenance: { logicalSourcePath: 'backend/data/gpt-audit/classic-portfolio-three-year-study/latest-study.json', sandboxCopyPath: PP_INPUT.path,
      bytes: PP_INPUT.bytes, sha256: PP_INPUT.sha256, originalAcceptedManifestSha256: null, originalAcceptanceReceipt: null, originalAttestedRunId: null },
    ...p, ...permissionBoundary(), eligibleForCurrentAdvice: false, blockers };
  check(Buffer.byteLength(JSON.stringify(dto)) <= 2097152, 'INTEGRITY_INVALID');
  return { dto, runtime: { observedAt: new Date().toISOString(), sourceSetSha256: source.activation.sourceSetSha256,
    inputHashesVerified: true, expectedFactsMatched: true, consumptionAuthorizationValidNow: true, strictSealedReleaseT01Passed: false } };
}
