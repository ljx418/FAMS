import fs from 'node:fs';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { permissionBoundary, requireCondition as check, ReleaseError } from './contracts.js';
import { readBounded, object, parseControlJson, timestamp, exactEqual, text, type FileStamp } from './validate.js';

export const LEGACY_ETF_CONTRACT = 'fip.p1.legacy-etf-history.v1.5';
export const LEGACY_ETF_LIMITS = { expandedBytes: 128 * 1024 * 1024, depth: 32, objectKeys: 250000 } as const;
export const LEGACY_ETF_INPUTS = [
  { role: 'report', path: '/repo/docs/p1-etf-input/industry-etf-default.json.gz', bytes: 8073403, sha256: '55eeee0deede059dea7c11b76e9ec692923d1d545654163e9b07a9cca4e2668f' },
  { role: 'summary', path: '/repo/docs/p1-etf-input/industry-etf-default-summary.json', bytes: 1096, sha256: '6424d0a90a2d10ba3d9cedb40dc391e15408d62712076fca6e56ead7f00f1f7e' },
] as const;
export type JsonObject = Record<string, unknown>;
export interface LegacyRequest { activationPath: string; activationSha256: string; }
export function record(value: unknown): JsonObject {
  check(value !== null && typeof value === 'object' && !Array.isArray(value)); return value as JsonObject;
}

// A bounded, single-pass key/depth guard; native JSON.parse remains the grammar parser.
export function parseLegacyJson(bytes: Buffer): unknown {
  check(bytes.length <= LEGACY_ETF_LIMITS.expandedBytes, 'INTEGRITY_INVALID');
  let source: string;
  try { source = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes); }
  catch { throw new ReleaseError('CONTRACT_INVALID'); }
  check(source.charCodeAt(0) !== 0xfeff);
  const stack: { kind: string; expectingKey: boolean; keys: Set<string> }[] = [];
  for (let i = 0; i < source.length; i++) {
    const ch = source[i];
    if (ch === '"') {
      const start = i++;
      while (i < source.length) { if (source[i] === '\\') i += 2; else if (source[i] === '"') break; else i++; }
      check(i < source.length);
      const top = stack.at(-1);
      if (top?.kind === '{' && top.expectingKey) {
        let key: string; try { key = JSON.parse(source.slice(start, i + 1)) as string; } catch { throw new ReleaseError('CONTRACT_INVALID'); }
        check(typeof key === 'string' && key.length <= 4096 && !top.keys.has(key) && top.keys.size < LEGACY_ETF_LIMITS.objectKeys);
        top.keys.add(key); top.expectingKey = false;
      }
    } else if (ch === '{' || ch === '[') {
      check(stack.length < LEGACY_ETF_LIMITS.depth); stack.push({ kind: ch, expectingKey: ch === '{', keys: new Set() });
    } else if (ch === '}' || ch === ']') {
      const top = stack.pop(); check(top && top.kind === (ch === '}' ? '{' : '['));
    } else if (ch === ',' && stack.at(-1)?.kind === '{') stack.at(-1)!.expectingKey = true;
  }
  check(stack.length === 0);
  let result: unknown;
  try { result = JSON.parse(source, (_key, value: unknown) => { if (typeof value === 'number') check(Number.isFinite(value)); return value; }); }
  catch { throw new ReleaseError('CONTRACT_INVALID'); }
  return result;
}
export function expandLegacyReport(bytes: Buffer, maximum = LEGACY_ETF_LIMITS.expandedBytes): Buffer {
  check(Number.isSafeInteger(maximum) && maximum > 0 && maximum <= LEGACY_ETF_LIMITS.expandedBytes);
  try { return gunzipSync(bytes, { maxOutputLength: maximum }); }
  catch { throw new ReleaseError('INTEGRITY_INVALID'); }
}
function assertSandbox() {
  check(process.env.FAMS_RESEARCH_SANDBOX === 'offline-v1' && process.cwd() === '/repo/backend', 'AUTHORIZATION_INVALID');
  const mounts = fs.readFileSync('/proc/self/mountinfo', 'utf8').split('\n').map(line => line.split(' '));
  check(mounts.some(parts => parts[4] === '/repo/docs' && parts[5].split(',').includes('ro')), 'AUTHORIZATION_INVALID');
}
export function validateLegacyActivation(value: unknown, now: Date) {
  const a = object(value, ['schemaVersion', 'stageId', 'contractVersion', 'consumerPrincipal', 'userApprovalRef', 'scope', 'issuedAt', 'validUntil', 'inputs', 'phase', 'sourceSetSha256', 'jobId', 'expectedFactsSha256']);
  check(a.schemaVersion === 'fams.p1.legacy-etf-activation.v1' && a.stageId === 'FIP-P1-SEALED-RELEASE'
    && a.contractVersion === LEGACY_ETF_CONTRACT && a.consumerPrincipal === 'FAMS_PLATFORM_P1', 'AUTHORIZATION_INVALID');
  check(a.userApprovalRef === 'user-explicit-2026-11-22-etf-real-history-read-only', 'AUTHORIZATION_INVALID');
  check(exactEqual(a.scope, ['read_result', 'read_evidence']) && exactEqual(a.inputs, LEGACY_ETF_INPUTS), 'AUTHORIZATION_INVALID');
  check(Number.isFinite(now.getTime()) && timestamp(a.issuedAt) <= now.getTime() && timestamp(a.validUntil) > now.getTime(), 'AUTHORIZATION_INVALID');
  check(typeof a.sourceSetSha256 === 'string' && /^[a-f0-9]{64}$/.test(a.sourceSetSha256), 'IDENTITY_MISMATCH');
  check((a.phase === 'inspect' && a.jobId === 'fip-p1-etf-inspect-v15') || (a.phase === 'final' && a.jobId === 'fip-p1-etf-final-v15'), 'AUTHORIZATION_INVALID');
  check(a.phase === 'inspect' ? a.expectedFactsSha256 === null : typeof a.expectedFactsSha256 === 'string' && /^[a-f0-9]{64}$/.test(a.expectedFactsSha256), 'IDENTITY_MISMATCH');
  return a;
}
export function verifyLegacyStamps(stamps: FileStamp[]) {
  for (const stamp of stamps) {
    const s = fs.lstatSync(stamp.file, { bigint: true });
    const current = [s.dev, s.ino, s.size, s.mtimeNs, s.ctimeNs, s.nlink, s.mode].join(':');
    check(current === stamp.fingerprint, 'INPUT_CHANGED');
  }
}
export function loadLegacyEtf(request: LegacyRequest, now = new Date()) {
  assertSandbox();
  check(path.resolve(request.activationPath) === '/repo/docs/p1-etf-control/activation.json', 'AUTHORIZATION_INVALID');
  check(/^[a-f0-9]{64}$/.test(request.activationSha256), 'AUTHORIZATION_INVALID');
  const control = readBounded(request.activationPath, 65536, request.activationSha256);
  const activation = validateLegacyActivation(parseControlJson(control.bytes), now);
  const reportInput = readBounded(LEGACY_ETF_INPUTS[0].path, 8388608, LEGACY_ETF_INPUTS[0].sha256, LEGACY_ETF_INPUTS[0].bytes);
  const summaryInput = readBounded(LEGACY_ETF_INPUTS[1].path, 65536, LEGACY_ETF_INPUTS[1].sha256, LEGACY_ETF_INPUTS[1].bytes);
  const expanded = expandLegacyReport(reportInput.bytes);
  const report = record(parseLegacyJson(expanded)); const summary = record(parseControlJson(summaryInput.bytes));
  const verifyStamps = () => verifyLegacyStamps([control.stamp, reportInput.stamp, summaryInput.stamp]);
  verifyStamps();
  return { report, summary, activation, expandedBytes: expanded.length, verifyStamps };
}
function shape(value: unknown, depth = 0): unknown {
  if (Array.isArray(value)) return { type: 'array', length: value.length, first: depth < 3 && value.length ? shape(value[0], depth + 1) : null };
  if (value && typeof value === 'object') return { type: 'object', fields: Object.fromEntries(Object.entries(value).slice(0, 60).map(([k, v]) => [k, depth < 3 ? shape(v, depth + 1) : Array.isArray(v) ? 'array' : typeof v])) };
  return { type: value === null ? 'null' : typeof value };
}
export function inspectLegacyEtf(request: LegacyRequest) {
  const source = loadLegacyEtf(request);
  check(source.activation.phase === 'inspect', 'AUTHORIZATION_INVALID');
  const variants = Array.isArray(source.report.variants) ? source.report.variants : [];
  const selected = variants.filter(v => record(v).id === 'adaptive_main_wave_rrg');
  source.verifyStamps();
  return {
    schemaVersion: 'fams.p1.legacy-etf-inspection.v1', inputKind: 'real_pinned_historical_cache',
    expandedBytes: source.expandedBytes, reportShape: shape(source.report), summary: source.summary,
    sourceReported: Object.fromEntries(['schemaVersion', 'generatedAt', 'version', 'id', 'backtestId', 'runId'].filter(k => k in source.report).map(k => [k, source.report[k]])),
    variants: variants.slice(0, 20).map(v => ({ id: record(v).id ?? null, name: record(v).name ?? null, keys: Object.keys(record(v)) })),
    selectedCount: selected.length,
    selectedReference: selected.length === 1 ? { id: record(selected[0]).id, name: record(selected[0]).name, mainShape: shape(record(selected[0]).main),
      storedMetrics: record(record(selected[0]).main).metrics } : null,
    sourceIdentityStatus: 'unverified', originalAcceptedManifestSha256: null, originalAcceptanceReceipt: null,
    ...permissionBoundary(), strictSealedReleaseT01Passed: false,
  };
}

const metricKeys = ['startDate', 'endDate', 'tradingDays', 'initialCapital', 'finalCapital', 'totalReturnPercent',
  'annualizedReturnPercent', 'maxDrawdownPercent', 'maxProfitPercent', 'maxProfitDate', 'totalFees', 'totalSlippage',
  'tradeCount', 'buyCount', 'sellCount', 'rotationExitCount', 'skippedInsufficientCashCount', 'averageExposurePercent', 'emptyDays', 'longestEmptyStreak'];
const summaryMetricKeys = ['startDate', 'endDate', 'tradingDays', 'initialCapital', 'finalCapital', 'totalReturnPercent',
  'annualizedReturnPercent', 'maxDrawdownPercent', 'totalFees', 'totalSlippage', 'tradeCount', 'averageExposurePercent'];
function calendarDate(value: unknown): string {
  check(typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value)); timestamp(`${value}T00:00:00Z`); return value;
}
function finite(value: unknown): number { check(typeof value === 'number' && Number.isFinite(value)); return value; }
function sourceText(value: unknown): string | null { if (value === undefined || value === null) return null; text(value, 4096); return value; }
function sourceHash(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  check(typeof value === 'string' && /^[a-f0-9]{64}$/.test(value)); return value;
}
export function projectLegacyEtf(reportValue: unknown, summaryValue: unknown) {
  const report = record(reportValue); const summary = record(summaryValue);
  check(report.schemaVersion === 'fams.relative_rotation.industry_etf_backtest.v1'
    && summary.schemaVersion === 'fams.industry-etf-backtest-summary.v1');
  timestamp(report.generatedAt); timestamp(summary.generatedAt);
  check(report.generatedAt === summary.generatedAt && summary.sourceFile === 'industry-etf-default.json.gz', 'IDENTITY_MISMATCH');
  for (const key of ['formalTradingUnlocked', 'autoTradeUnlocked', 'canCreateOrder', 'orderCreateAllowed']) check(report[key] === false);
  const data = record(report.dataQuality); const summaryData = object(summary.dataQuality, ['dataSnapshotEndDate', 'analysisStartDate', 'analysisEndDate']);
  const period = { analysisStartDate: calendarDate(data.analysisStartDate), analysisEndDate: calendarDate(data.analysisEndDate), dataSnapshotEndDate: calendarDate(data.dataSnapshotEndDate) };
  check(period.analysisStartDate <= period.analysisEndDate && period.analysisEndDate <= period.dataSnapshotEndDate);
  check(exactEqual(period, summaryData), 'IDENTITY_MISMATCH');
  check(Array.isArray(report.variants) && report.variants.length <= 100);
  const matches = report.variants.map(record).filter(v => v.id === 'adaptive_main_wave_rrg');
  check(matches.length === 1, 'IDENTITY_MISMATCH'); const variant = matches[0]; const short = record(summary.variant);
  text(variant.name, 512); check(short.id === variant.id && short.name === variant.name, 'IDENTITY_MISMATCH');
  const main = record(variant.main); const metrics = object(main.metrics, metricKeys);
  for (const key of metricKeys) {
    if (['startDate', 'endDate', 'maxProfitDate'].includes(key)) calendarDate(metrics[key]);
    else if (key !== 'annualizedReturnPercent' || metrics[key] !== null) finite(metrics[key]);
  }
  for (const key of ['tradingDays', 'tradeCount', 'buyCount', 'sellCount', 'rotationExitCount', 'skippedInsufficientCashCount', 'emptyDays', 'longestEmptyStreak']) check(Number.isSafeInteger(metrics[key]) && (metrics[key] as number) >= 0);
  check(metrics.startDate === period.analysisStartDate && metrics.endDate === period.analysisEndDate, 'IDENTITY_MISMATCH');
  const shortMetrics = object(short.metrics, summaryMetricKeys);
  for (const key of summaryMetricKeys) check(exactEqual(shortMetrics[key], metrics[key]), 'IDENTITY_MISMATCH');
  check(Array.isArray(main.equityCurve) && main.equityCurve.length > 0 && main.equityCurve.length <= 10000
    && main.equityCurve.length === metrics.tradingDays);
  let previous = '';
  const storedCurve = main.equityCurve.map(value => {
    const point = object(value, ['date', 'equity', 'cash', 'investedValue', 'drawdownPercent']);
    const date = calendarDate(point.date); check(date > previous && date >= period.analysisStartDate && date <= period.analysisEndDate); previous = date;
    return { date, equity: finite(point.equity), cash: finite(point.cash), investedValue: finite(point.investedValue), drawdownPercent: finite(point.drawdownPercent) };
  });
  check(storedCurve[0].date === metrics.startDate && storedCurve.at(-1)!.date === metrics.endDate, 'IDENTITY_MISMATCH');
  const strategy = record(report.strategy); const research = report.adaptiveMainWaveResearch === undefined ? {} : record(report.adaptiveMainWaveResearch);
  const registry = research.registry === undefined ? {} : record(research.registry);
  check(Array.isArray(strategy.limitations) && strategy.limitations.length > 0 && strategy.limitations.length <= 100);
  for (const limitation of strategy.limitations) text(limitation, 4096);
  return {
    sourceGeneratedAt: report.generatedAt as string,
    sourceReported: { schemaVersion: report.schemaVersion, backtestId: sourceText(report.backtestId), strategyVersion: sourceText(strategy.version),
      researchVersion: sourceText(research.version), engineVersion: sourceText(research.implementationVersion), registryVersion: sourceText(registry.version),
      specificationHash: sourceHash(research.specificationHash), snapshotHash: sourceHash(data.snapshotHash) },
    dataPeriod: period, selectedVariant: { id: 'adaptive_main_wave_rrg', name: variant.name },
    storedMetrics: Object.fromEntries(metricKeys.map(k => [k, metrics[k]])), storedCurve,
    limitations: [...strategy.limitations] as string[],
  };
}
export function legacyEtfFacts(projection: ReturnType<typeof projectLegacyEtf>) {
  return { sourceSchemaVersion: projection.sourceReported.schemaVersion, sourceReportedBacktestId: projection.sourceReported.backtestId,
    baselineId: projection.selectedVariant.id, dataPeriod: projection.dataPeriod, curveCount: projection.storedCurve.length,
    summaryMetrics: Object.fromEntries(summaryMetricKeys.map(k => [k, projection.storedMetrics[k]])) };
}
export function readLegacyEtf(request: LegacyRequest, now = new Date()) {
  const source = loadLegacyEtf(request, now); check(source.activation.phase === 'final', 'AUTHORIZATION_INVALID');
  const projection = projectLegacyEtf(source.report, source.summary);
  const expected = readBounded('/repo/docs/p1-etf-control/expected-facts.json', 65536, source.activation.expectedFactsSha256 as string);
  const facts = object(parseControlJson(expected.bytes), ['sourceSchemaVersion', 'sourceReportedBacktestId', 'baselineId', 'dataPeriod', 'curveCount', 'summaryMetrics']);
  check(exactEqual(legacyEtfFacts(projection), facts), 'IDENTITY_MISMATCH'); source.verifyStamps();
  const dto = {
    schemaVersion: 'fams.p1.legacy-etf-history.v1', strategyKey: 'industry_etf_rotation_cn', sourceKind: 'legacy_historical_cache',
    consumptionMode: 'historical_read_only', identityStatus: 'unverified',
    provenance: { inputs: LEGACY_ETF_INPUTS.map(input => ({ role: input.role,
      logicalSourcePath: `backend/data/backtest-cache/${path.basename(input.path)}`, sandboxCopyPath: input.path,
      bytes: input.bytes, sha256: input.sha256 })),
      originalAcceptedManifestSha256: null, originalAcceptanceReceipt: null, originalAttestedRunId: null },
    ...projection, ...permissionBoundary(), eligibleForCurrentAdvice: false,
    blockers: ['LEGACY_SOURCE_ACCEPTANCE_UNVERIFIED', 'HISTORICAL_ONLY_NOT_CURRENT_ADVICE', 'P1_READ_ONLY_SCOPE'],
  };
  check(Buffer.byteLength(JSON.stringify(dto)) <= 1048576, 'INTEGRITY_INVALID');
  return { dto, runtime: { observedAt: now.toISOString(), expandedBytes: source.expandedBytes,
    consumptionAuthorizationValidNow: true, inputHashesVerified: true, expectedFactsMatched: true,
    strictSealedReleaseT01Passed: false, sourceSetSha256: source.activation.sourceSetSha256 } };
}
