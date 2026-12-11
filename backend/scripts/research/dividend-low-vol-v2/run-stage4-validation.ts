/**
 * Stage 4 strict validation on the Stage 3 frozen snapshots.
 *
 * This runner is deliberately offline: it verifies the exact normalized input
 * hashes, executes the pre-frozen grid, emits every slice, and applies only the
 * mechanical acceptance rules frozen before this run.
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { runCoreSatelliteBacktest, type BacktestConfig } from '../../../src/research/dividend-low-vol-v2/backtest/engine.js';
import { validateBarSeries, validateTradingCalendar, type BarSeries, type TradingCalendar } from '../../../src/research/dividend-low-vol-v2/contracts/pit-data.schema.js';
import { rowsToBarSeries, stableJson, type PriceRow } from '../../../src/research/dividend-low-vol-v2/data/sources.js';
import {
  decideOverlays,
  metricsFromBacktest,
  metricsFromIndex,
  monthlyFiveYearWindows,
  phaseReturnLabel,
  recordsToCsv,
  yearlyWindows,
  type DateWindow,
  type IndexMetrics,
  type EvaluationMetricRow,
  type OverlayDecision,
  type ValidationMetrics,
} from '../../../src/research/dividend-low-vol-v2/validation/analytics.js';

const SCRIPT_DIR = dirname(new URL(import.meta.url).pathname);
const REPO_ROOT = resolve(SCRIPT_DIR, '../../../..');
const BACKEND_DIR = join(REPO_ROOT, 'backend');
const SOURCE_DIR = join(BACKEND_DIR, 'src/research/dividend-low-vol-v2');
const DEFAULT_OUTPUT_DIR = join(BACKEND_DIR, 'data/gpt-audit/dividend-low-vol-v2/stage-4');
const RUNS_DIR = join(BACKEND_DIR, 'data/gpt-audit/dividend-low-vol-v2/runs');
const STAGING_DIR = join(REPO_ROOT, '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14');
const CONFIG_PATH = join(SOURCE_DIR, 'validation/stage4.config.v1.json');
const CHECKSUM_PATH = join(STAGING_DIR, 'SHA256SUMS-STAGE4');

interface RunMode {
  outputDir: string;
  isolatedJob: boolean;
}

function parseRunMode(args: string[]): RunMode {
  if (args.length === 0) return { outputDir: DEFAULT_OUTPUT_DIR, isolatedJob: false };
  if (args.length !== 2 || args[0] !== '--run-output-dir') {
    throw new Error('usage: run-stage4-validation.ts [--run-output-dir <runs/job-id>]');
  }
  const outputDir = resolve(args[1]!);
  const relativeJob = relative(RUNS_DIR, outputDir);
  if (!/^[a-z0-9][a-z0-9-]{15,95}$/.test(relativeJob) || dirname(outputDir) !== RUNS_DIR) {
    throw new Error('isolated output must be one server-generated job directory below the research runs root');
  }
  return { outputDir, isolatedJob: true };
}

const RUN_MODE = parseRunMode(process.argv.slice(2));
const OUTPUT_DIR = RUN_MODE.outputDir;

type Scheme = 'H0' | 'H1' | 'H2' | 'H3';
type BenchmarkId = 'H00300' | 'H30269' | 'H20269';

const INDEX_SEMANTICS: Record<BenchmarkId, 'officialIndexTotalReturn' | 'officialPriceIndex'> = {
  H00300: 'officialIndexTotalReturn',
  H30269: 'officialPriceIndex',
  H20269: 'officialIndexTotalReturn',
};

interface BollingerVariant {
  id: string;
  lookback: number;
  standardDeviations: number;
  buyThreshold: number;
  sellThreshold: number;
}

interface Stage4Config {
  schemaVersion: string;
  frozenAt: string;
  semanticCorrectionAt: string;
  purpose: string;
  inputs: Record<string, { path: string; sha256: string; indexCode?: string; semanticMode?: 'officialIndexTotalReturn' | 'officialPriceIndex' }>;
  execution: {
    initialCapitalCny: number;
    lotSize: number;
    liquidateAtEnd: boolean;
    executionTiming: string;
    calendar: string;
    price: string;
    riskFreeConvention: string;
  };
  schemes: Array<{ id: Scheme; coreRatio: number }>;
  baseline: {
    feeRateBps: number;
    minCommissionCny: number;
    slippageBps: number;
    bollinger: BollingerVariant;
  };
  fixedWindows: DateWindow[];
  benchmarkOnlyWindows: DateWindow[];
  walkForward: {
    selectionPolicy: string;
    segments: Array<DateWindow & { role: string }>;
    preFrozenNonOverlappingHoldoutWindows: DateWindow[];
  };
  marketPhases: Array<DateWindow & { labelPolicy: string }>;
  sensitivity: {
    method: string;
    feeRateBps: number[];
    slippageBps: number[];
    bollingerVariants: BollingerVariant[];
    blocked: Array<{ dimension: string; status: string; requestedLevelsPct?: number[]; requestedLevelsTradingDays?: number[]; requestedSources?: string[] }>;
  };
  acceptance: {
    earningsEnhanced: {
      minimumHoldoutBeatRatePct: number;
      minimumMedianExcessTotalReturnPctPoints: number;
    };
    riskControlled: {
      aggregation: string;
      minimumMedianMaxDrawdownImprovementPctPoints: number;
      maximumMedianCagrGiveUpPctPoints: number;
      annualizedTurnoverLimitPct: number | null;
      turnoverLimitStatus: string;
    };
  };
}

interface NormalizedRecord {
  schemaVersion: string;
  datasetId: string;
  rawCaptures: Array<{ sourceId: string; file: string; sha256: string }>;
  rows: PriceRow[];
}

interface Scenario {
  id: string;
  axis: 'baseline' | 'fee' | 'slippage' | 'bollinger';
  feeRateBps: number;
  slippageBps: number;
  bollinger: BollingerVariant;
}

interface CommandEvidence {
  command: string;
  exitCode: number;
  stdoutSha256: string;
  stderrSha256: string;
  summary: string;
}

interface StrategyRow extends Record<string, unknown> {
  windowGroup: string;
  windowId: string;
  requestedStartDate: string;
  requestedEndDate: string;
  scheme: Scheme;
  coreRatio: number;
  scenarioId: string;
  sensitivityAxis: string;
  feeRateBps: number;
  minCommissionCny: number;
  slippageBps: number;
  bollingerId: string;
  bollingerLookback: number;
  bollingerStandardDeviations: number;
  bollingerBuyThreshold: number;
  bollingerSellThreshold: number;
  excessVsH0TotalReturnPctPoints: number;
  excessVsH00300TotalReturnPctPoints: number;
  excessVsH20269TotalReturnPctPoints: number;
  excessVsH30269PriceIndexPctPoints: number;
  phaseLabel?: string;
  phaseReferenceReturnPct?: number;
  segmentRole?: string;
  metrics: never;
}

mkdirSync(OUTPUT_DIR, { recursive: true });
if (!RUN_MODE.isolatedJob) mkdirSync(STAGING_DIR, { recursive: true });

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function sha256File(path: string): string {
  return sha256(readFileSync(path));
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, stableJson(value), 'utf8');
}

function writeBoth(name: string, value: string | object): void {
  const content = typeof value === 'string' ? value : stableJson(value);
  writeFileSync(join(OUTPUT_DIR, name), content, 'utf8');
  if (!RUN_MODE.isolatedJob) writeFileSync(join(STAGING_DIR, name), content, 'utf8');
}

function removePriorOutputs(): void {
  for (const file of readdirSync(OUTPUT_DIR)) {
    if (file.startsWith('stage-4-')) unlinkSync(join(OUTPUT_DIR, file));
  }
  if (!RUN_MODE.isolatedJob) {
    for (const file of readdirSync(STAGING_DIR)) {
      if (file.startsWith('stage-4-')) unlinkSync(join(STAGING_DIR, file));
    }
  }
}

function loadConfig(): Stage4Config {
  const config = JSON.parse(readFileSync(CONFIG_PATH, 'utf8')) as Stage4Config;
  if (config.schemaVersion !== 'dividend-low-vol-v2-stage4-validation.v1') throw new Error('Stage 4 config schema mismatch');
  if (config.schemes.map((item) => `${item.id}:${item.coreRatio}`).join('|') !== 'H0:1|H1:0.9|H2:0.8|H3:0.7') {
    throw new Error('Stage 4 scheme grid differs from H0/H1/H2/H3=100/0,90/10,80/20,70/30');
  }
  return config;
}

function loadFrozen(config: Stage4Config, inputId: string): NormalizedRecord {
  const input = config.inputs[inputId];
  if (!input) throw new Error(`input not configured: ${inputId}`);
  const path = join(BACKEND_DIR, input.path);
  if (!existsSync(path)) throw new Error(`frozen input missing: ${input.path}`);
  const actualHash = sha256File(path);
  if (actualHash !== input.sha256) throw new Error(`frozen input hash mismatch: ${input.path}: ${actualHash}`);
  const parsed = JSON.parse(readFileSync(path, 'utf8')) as NormalizedRecord;
  if (!Array.isArray(parsed.rows) || parsed.rows.length < 2) throw new Error(`frozen input rows invalid: ${input.path}`);
  return parsed;
}

function verifyProtocol(config: Stage4Config): void {
  const input = config.inputs.protocol;
  if (!input) throw new Error('protocol input not configured');
  const path = join(BACKEND_DIR, input.path);
  if (sha256File(path) !== input.sha256) throw new Error('frozen protocol hash mismatch');
}

function calendarFromSeries(series: BarSeries): TradingCalendar {
  return {
    assetClass: series.assetClass,
    entries: series.bars.map((bar) => ({ date: bar.date, isTradingDay: true, session: 'morning' as const, halt: null })),
    source: {
      publisher: 'derived-from-frozen-512890-qfq',
      url: 'internal://stage4/observed-qfq-dates',
      fetchedAt: series.source.fetchedAt,
      payloadSha256: series.source.payloadSha256,
    },
  };
}

function slicedSeries(series: BarSeries, window: DateWindow): BarSeries {
  const bars = series.bars.filter((bar) => bar.date >= window.startDate && bar.date <= window.endDate);
  if (bars.length < 2) throw new Error(`${window.id}: insufficient ETF bars`);
  return { ...series, bars };
}

function backtestConfig(config: Stage4Config, bars: PriceRow[], coreRatio: number, scenario: Scenario): BacktestConfig {
  return {
    initialCapitalCny: config.execution.initialCapitalCny,
    coreRatio,
    bollinger: {
      lookback: scenario.bollinger.lookback,
      standardDeviations: scenario.bollinger.standardDeviations,
      buyThreshold: scenario.bollinger.buyThreshold,
      sellThreshold: scenario.bollinger.sellThreshold,
    },
    commission: { feeRateBps: scenario.feeRateBps, minCommissionCny: config.baseline.minCommissionCny },
    stampDuty: {
      appliesTo: ['sell'],
      assetClassSpecific: { cn_etf: { rateBps: 0 }, cn_stock_a_share: { rateBps: 5 } },
      fallbackRateBps: 0,
    },
    slippageBps: scenario.slippageBps,
    lotSize: config.execution.lotSize,
    startDate: bars[0]!.date,
    endDate: bars.at(-1)!.date,
    taxPolicyTable: {},
    maxUnfilledDelayBars: 5,
    forbidden: { forbidSameBarExecution: true, forbidLookAheadRead: true, noExecutionOnHaltOrLimit: true },
    liquidateAtEnd: config.execution.liquidateAtEnd,
  };
}

function baselineScenario(config: Stage4Config): Scenario {
  return {
    id: 'baseline',
    axis: 'baseline',
    feeRateBps: config.baseline.feeRateBps,
    slippageBps: config.baseline.slippageBps,
    bollinger: config.baseline.bollinger,
  };
}

function sensitivityScenarios(config: Stage4Config): Scenario[] {
  return [
    ...config.sensitivity.feeRateBps.map((feeRateBps) => ({
      id: `fee_${feeRateBps}bps`, axis: 'fee' as const, feeRateBps,
      slippageBps: config.baseline.slippageBps, bollinger: config.baseline.bollinger,
    })),
    ...config.sensitivity.slippageBps.map((slippageBps) => ({
      id: `slippage_${slippageBps}bps`, axis: 'slippage' as const,
      feeRateBps: config.baseline.feeRateBps, slippageBps, bollinger: config.baseline.bollinger,
    })),
    ...config.sensitivity.bollingerVariants.map((bollinger) => ({
      id: `bollinger_${bollinger.id}`, axis: 'bollinger' as const,
      feeRateBps: config.baseline.feeRateBps, slippageBps: config.baseline.slippageBps, bollinger,
    })),
  ];
}

function indexSet(rowsById: Record<BenchmarkId, PriceRow[]>, group: string, window: DateWindow): IndexMetrics[] {
  return (['H00300', 'H20269', 'H30269'] as const).map((benchmarkId) => ({
    ...metricsFromIndex(rowsById[benchmarkId], benchmarkId, INDEX_SEMANTICS[benchmarkId], window),
    windowId: `${group}:${window.id}`,
  }));
}

function indexOnlyWindows(
  rowsById: Record<BenchmarkId, PriceRow[]>,
  windows: DateWindow[],
): Array<Record<string, unknown>> {
  return windows.flatMap((window) => indexSet(rowsById, 'benchmark_only', window).map((row) => ({
    windowGroup: 'benchmark_only',
    requestedStartDate: window.startDate,
    requestedEndDate: window.endDate,
    ...row,
  })));
}

function runWindow(
  config: Stage4Config,
  fullSeries: BarSeries,
  indexes: Record<BenchmarkId, PriceRow[]>,
  group: string,
  window: DateWindow,
  scenario: Scenario,
  additions: Record<string, unknown> = {},
): { strategyRows: Array<Record<string, unknown>>; indexRows: Array<Record<string, unknown>> } {
  const series = slicedSeries(fullSeries, window);
  const calendar = calendarFromSeries(series);
  validateTradingCalendar(calendar);
  const benchmarkRows = indexSet(indexes, group, window);
  const benchmarkReturn = new Map(benchmarkRows.map((row) => [row.benchmarkId, row.periodReturnPct]));
  const completed = config.schemes.map(({ id, coreRatio }) => {
    const result = runCoreSatelliteBacktest(series, null, calendar, backtestConfig(config, series.bars, coreRatio, scenario));
    return { id, coreRatio, metrics: metricsFromBacktest(result, series.bars) };
  });
  const h0 = completed.find((item) => item.id === 'H0')?.metrics;
  if (!h0) throw new Error(`${group}/${window.id}: H0 missing`);
  const strategyRows = completed.map(({ id, coreRatio, metrics }) => ({
    windowGroup: group,
    windowId: window.id,
    requestedStartDate: window.startDate,
    requestedEndDate: window.endDate,
    scheme: id,
    coreRatio,
    scenarioId: scenario.id,
    sensitivityAxis: scenario.axis,
    feeRateBps: scenario.feeRateBps,
    minCommissionCny: config.baseline.minCommissionCny,
    slippageBps: scenario.slippageBps,
    bollingerId: scenario.bollinger.id,
    bollingerLookback: scenario.bollinger.lookback,
    bollingerStandardDeviations: scenario.bollinger.standardDeviations,
    bollingerBuyThreshold: scenario.bollinger.buyThreshold,
    bollingerSellThreshold: scenario.bollinger.sellThreshold,
    ...metrics,
    excessVsH0TotalReturnPctPoints: metrics.totalReturnPct - h0.totalReturnPct,
    excessVsH00300TotalReturnPctPoints: metrics.totalReturnPct - (benchmarkReturn.get('H00300') ?? Number.NaN),
    excessVsH20269TotalReturnPctPoints: metrics.totalReturnPct - (benchmarkReturn.get('H20269') ?? Number.NaN),
    excessVsH30269PriceIndexPctPoints: metrics.totalReturnPct - (benchmarkReturn.get('H30269') ?? Number.NaN),
    ...additions,
  }));
  return {
    strategyRows,
    indexRows: benchmarkRows.map((row) => ({ windowGroup: group, requestedStartDate: window.startDate, requestedEndDate: window.endDate, ...row })),
  };
}

function runWindows(
  config: Stage4Config,
  series: BarSeries,
  indexes: Record<BenchmarkId, PriceRow[]>,
  group: string,
  windows: DateWindow[],
  scenario: Scenario,
  additionsForWindow: (window: DateWindow) => Record<string, unknown> = () => ({}),
): { strategyRows: Array<Record<string, unknown>>; indexRows: Array<Record<string, unknown>> } {
  const strategyRows: Array<Record<string, unknown>> = [];
  const indexRows: Array<Record<string, unknown>> = [];
  for (const window of windows) {
    const result = runWindow(config, series, indexes, group, window, scenario, additionsForWindow(window));
    strategyRows.push(...result.strategyRows);
    indexRows.push(...result.indexRows);
  }
  return { strategyRows, indexRows };
}

function assertNonOverlapping(windows: DateWindow[], label: string): void {
  const sorted = [...windows].sort((left, right) => left.startDate.localeCompare(right.startDate));
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index]!.startDate <= sorted[index - 1]!.endDate) throw new Error(`${label}: overlapping windows`);
  }
}

function commandEvidence(command: string, args: string[]): CommandEvidence {
  const result = spawnSync(command, args, { cwd: BACKEND_DIR, encoding: 'utf8', env: process.env });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const summary = [...stdout.trim().split('\n'), ...stderr.trim().split('\n')].filter(Boolean).at(-1) ?? 'no output';
  return {
    command: [command, ...args].join(' '),
    exitCode: result.status ?? 1,
    stdoutSha256: sha256(stdout),
    stderrSha256: sha256(stderr),
    summary,
  };
}

function escapeHtml(value: unknown): string {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function decisionTable(decisions: OverlayDecision[]): string {
  return `<table><thead><tr><th>Scheme</th><th>Evaluation windows</th><th>Beat H0</th><th>Beat rate</th><th>Median excess</th><th>Median DD improvement</th><th>Median CAGR give-up</th><th>Median annual turnover</th><th>Earnings</th><th>Risk</th><th>Accepted</th></tr></thead><tbody>${decisions.map((item) => `<tr><td>${item.scheme}</td><td>${item.evaluationWindowCount}</td><td>${item.beatH0Count}</td><td>${item.beatRatePct.toFixed(2)}%</td><td>${item.medianExcessTotalReturnPctPoints.toFixed(4)} pp</td><td>${item.medianMaxDrawdownImprovementPctPoints.toFixed(4)} pp</td><td>${item.medianCagrGiveUpPctPoints.toFixed(4)} pp</td><td>${item.medianAnnualizedTurnoverPct.toFixed(4)}%</td><td>${item.earningsEnhanced.pass ? 'PASS' : 'FAIL'}</td><td>${item.riskControlled.pass ? 'PASS' : 'FAIL-CLOSED'}</td><td>${item.accepted ? 'YES' : 'NO'}</td></tr>`).join('')}</tbody></table>`;
}

function fixedTable(rows: Array<Record<string, unknown>>): string {
  return `<table><thead><tr><th>Window</th><th>Scheme</th><th>Ending equity</th><th>Total return</th><th>CAGR</th><th>DD</th><th>Vol</th><th>Sharpe</th><th>Sortino</th><th>Calmar</th><th>Trades</th><th>Fees</th></tr></thead><tbody>${rows.map((row) => `<tr><td>${escapeHtml(row.windowId)}</td><td>${escapeHtml(row.scheme)}</td><td>${Number(row.endingEquityCny).toFixed(2)}</td><td>${Number(row.totalReturnPct).toFixed(3)}%</td><td>${Number(row.cagrPct).toFixed(3)}%</td><td>${Number(row.maxDrawdownPct).toFixed(3)}%</td><td>${Number(row.annualizedVolatilityPct).toFixed(3)}%</td><td>${row.sharpe === null ? 'n/a' : Number(row.sharpe).toFixed(3)}</td><td>${row.sortino === null ? 'n/a' : Number(row.sortino).toFixed(3)}</td><td>${row.calmar === null ? 'n/a' : Number(row.calmar).toFixed(3)}</td><td>${row.tradeCount}</td><td>${Number(row.totalFeesCny).toFixed(2)}</td></tr>`).join('')}</tbody></table>`;
}

function writeChecksumManifest(config: Stage4Config): void {
  const paths = [
    'backend/src/research/dividend-low-vol-v2/validation/analytics.ts',
    'backend/src/research/dividend-low-vol-v2/validation/stage4.config.v1.json',
    'backend/src/research/dividend-low-vol-v2/validation/tests/stage4-validation-tests.ts',
    'backend/scripts/research/dividend-low-vol-v2/run-stage4-validation.ts',
    ...Object.values(config.inputs).map((input) => `backend/${input.path}`),
    ...readdirSync(OUTPUT_DIR).filter((file) => statSync(join(OUTPUT_DIR, file)).isFile()).sort().map((file) => relative(REPO_ROOT, join(OUTPUT_DIR, file))),
    ...readdirSync(STAGING_DIR).filter((file) => file.startsWith('stage-4-')).sort().map((file) => relative(REPO_ROOT, join(STAGING_DIR, file))),
  ];
  const unique = [...new Set(paths)].filter((path) => existsSync(join(REPO_ROOT, path))).sort();
  const body = [
    '# SHA256SUMS-STAGE4 - offline strict-validation evidence',
    `# Frozen grid timestamp: ${config.frozenAt}`,
    '# Verify from repository root: sha256sum -c .equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/SHA256SUMS-STAGE4',
    '',
    ...unique.map((path) => `${sha256File(join(REPO_ROOT, path))}  ${path}`),
    '',
  ].join('\n');
  writeFileSync(CHECKSUM_PATH, body, 'utf8');
}

function run(): void {
  const config = loadConfig();
  verifyProtocol(config);
  const etf = loadFrozen(config, 'etfQfq');
  const h00300 = loadFrozen(config, 'h00300');
  const h30269 = loadFrozen(config, 'h30269');
  const h20269 = loadFrozen(config, 'h20269');
  if (config.inputs.h30269?.indexCode !== 'H30269' || config.inputs.h30269.semanticMode !== 'officialPriceIndex') {
    throw new Error('H30269 must be configured as the official price index');
  }
  if (config.inputs.h20269?.indexCode !== 'H20269' || config.inputs.h20269.semanticMode !== 'officialIndexTotalReturn') {
    throw new Error('H20269 must be configured as the official total-return index');
  }
  removePriorOutputs();

  const fullSeries = rowsToBarSeries(etf.rows, {
    publisher: 'Tencent frozen normalized qfq snapshot',
    url: config.inputs.etfQfq!.path,
    fetchedAt: config.frozenAt,
    payloadSha256: config.inputs.etfQfq!.sha256,
  }, {
    symbol: '512890', assetClass: 'cn_etf', mode: 'qfqTotalReturnProxy', cashDividendInPricePath: true,
    forbidExternalDividendEvents: true, forbidExternalCorpActions: true,
  });
  validateBarSeries(fullSeries);
  const indexes: Record<BenchmarkId, PriceRow[]> = { H00300: h00300.rows, H30269: h30269.rows, H20269: h20269.rows };
  const baseline = baselineScenario(config);

  const fixed = runWindows(config, fullSeries, indexes, 'fixed', config.fixedWindows, baseline);
  const rollingWindows = monthlyFiveYearWindows(etf.rows);
  if (rollingWindows.length !== 34) throw new Error(`expected 34 feasible monthly rolling windows, found ${rollingWindows.length}`);
  const rolling = runWindows(config, fullSeries, indexes, 'rolling_five_year', rollingWindows, baseline);

  const walkForward = runWindows(
    config, fullSeries, indexes, 'walk_forward', config.walkForward.segments, baseline,
    (window) => ({ segmentRole: config.walkForward.segments.find((item) => item.id === window.id)?.role ?? 'unknown' }),
  );
  assertNonOverlapping(config.walkForward.preFrozenNonOverlappingHoldoutWindows, 'pre-frozen holdout');
  const holdout = runWindows(
    config, fullSeries, indexes, 'pre_frozen_non_overlapping_holdout',
    config.walkForward.preFrozenNonOverlappingHoldoutWindows, baseline,
  );

  assertNonOverlapping(config.marketPhases, 'market phases');
  const phaseLabels = new Map(config.marketPhases.map((window) => {
    const reference = metricsFromIndex(h20269.rows, 'H20269', 'officialIndexTotalReturn', window);
    return [window.id, { phaseLabel: phaseReturnLabel(reference.periodReturnPct), phaseReferenceIndex: 'H20269', phaseReferenceReturnPct: reference.periodReturnPct }];
  }));
  const phases = runWindows(
    config, fullSeries, indexes, 'market_phase', config.marketPhases, baseline,
    (window) => phaseLabels.get(window.id) ?? {},
  );

  const years = runWindows(config, fullSeries, indexes, 'yearly', yearlyWindows(etf.rows), baseline);
  const benchmarkOnlyRows = indexOnlyWindows(indexes, config.benchmarkOnlyWindows);
  const sensitivityRows: Array<Record<string, unknown>> = [];
  const sensitivityIndexRows: Array<Record<string, unknown>> = [];
  const fullWindow = config.fixedWindows.find((window) => window.id === 'full_etf_history');
  if (!fullWindow) throw new Error('full_etf_history window missing');
  for (const scenario of sensitivityScenarios(config)) {
    const result = runWindow(config, fullSeries, indexes, 'sensitivity_full_history', fullWindow, scenario);
    sensitivityRows.push(...result.strategyRows);
    sensitivityIndexRows.push(...result.indexRows.map((row) => ({ ...row, scenarioId: scenario.id, sensitivityAxis: scenario.axis })));
  }

  const holdoutMetricRows: EvaluationMetricRow[] = holdout.strategyRows.map((row) => ({
    windowId: String(row.windowId),
    scheme: row.scheme as Scheme,
    totalReturnPct: Number(row.totalReturnPct),
    cagrPct: Number(row.cagrPct),
    maxDrawdownPct: Number(row.maxDrawdownPct),
    annualizedTurnoverPct: Number(row.annualizedTurnoverPct),
  }));
  const decisionThresholds = {
    minimumEvaluationBeatRatePct: config.acceptance.earningsEnhanced.minimumHoldoutBeatRatePct,
    minimumMedianExcessTotalReturnPctPoints: config.acceptance.earningsEnhanced.minimumMedianExcessTotalReturnPctPoints,
    minimumMedianMaxDrawdownImprovementPctPoints: config.acceptance.riskControlled.minimumMedianMaxDrawdownImprovementPctPoints,
    maximumMedianCagrGiveUpPctPoints: config.acceptance.riskControlled.maximumMedianCagrGiveUpPctPoints,
    annualizedTurnoverLimitPct: config.acceptance.riskControlled.annualizedTurnoverLimitPct,
  };
  const holdoutDecisions = decideOverlays(holdoutMetricRows, decisionThresholds);
  const finalTestWindowIds = new Set(['holdout_2024', 'holdout_2025', 'holdout_2026_partial']);
  const finalTestMetricRows = holdoutMetricRows.filter((row) => finalTestWindowIds.has(row.windowId));
  const finalTestDecisions = decideOverlays(finalTestMetricRows, decisionThresholds);

  const typecheck = commandEvidence('node', ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.research-dividend-low-vol-v2.json']);
  const runnerTypecheck = commandEvidence('node', [
    'node_modules/typescript/bin/tsc', '--noEmit', '--target', 'ES2022', '--module', 'NodeNext',
    '--moduleResolution', 'NodeNext', '--types', 'node', '--skipLibCheck',
    'scripts/research/dividend-low-vol-v2/run-stage4-validation.ts',
  ]);
  const stage2 = commandEvidence('node', ['node_modules/tsx/dist/cli.mjs', 'src/research/dividend-low-vol-v2/tests/spec.ts']);
  const stage3 = commandEvidence('node', ['node_modules/tsx/dist/cli.mjs', 'src/research/dividend-low-vol-v2/data/tests/stage3-adapters.spec.ts']);
  const stage4 = commandEvidence('node', ['node_modules/tsx/dist/cli.mjs', 'src/research/dividend-low-vol-v2/validation/tests/stage4-validation-tests.ts']);
  const commandPass = typecheck.exitCode === 0 && runnerTypecheck.exitCode === 0
    && stage2.exitCode === 0 && stage3.exitCode === 0 && stage4.exitCode === 0
    && /== 62 passed, 0 failed ==/.test(stage2.summary)
    && /== 11 passed, 0 failed ==/.test(stage3.summary)
    && /== 17 passed, 0 failed ==/.test(stage4.summary);
  if (!commandPass) throw new Error(`Stage 4 validation command failure:\n${stableJson({ typecheck, stage2, stage3, stage4 })}`);

  const allIndexRows = [...benchmarkOnlyRows, ...fixed.indexRows, ...rolling.indexRows, ...walkForward.indexRows, ...holdout.indexRows, ...phases.indexRows, ...years.indexRows, ...sensitivityIndexRows];
  const allParameters = {
    schemaVersion: 'dividend-low-vol-v2-stage4-parameters.v1',
    frozenAt: config.frozenAt,
    indexSemanticCorrectionAt: config.semanticCorrectionAt,
    noPostResultSelection: true,
    schemes: config.schemes,
    baseline,
    sensitivityMethod: config.sensitivity.method,
    sensitivityScenarios: sensitivityScenarios(config),
    fixedWindows: config.fixedWindows,
    benchmarkOnlyWindows: config.benchmarkOnlyWindows,
    rollingFiveYearWindows: rollingWindows,
    walkForward: config.walkForward,
    marketPhases: config.marketPhases,
    blockedSensitivityDimensions: config.sensitivity.blocked,
  };
  const thresholdDecision = {
    schemaVersion: 'dividend-low-vol-v2-stage4-threshold-decision.v1',
    generatedFromFrozenGridAt: config.frozenAt,
    indexSemanticCorrectionAt: config.semanticCorrectionAt,
    evidenceBasis: 'five_pre_frozen_non_overlapping_holdout_windows_2022_through_2026_partial_net_of_engine_fees',
    thresholds: config.acceptance,
    primaryHoldout: {
      label: 'pre_frozen_non_overlapping_holdout_evaluation_not_synonymous_with_final_test',
      windowIds: config.walkForward.preFrozenNonOverlappingHoldoutWindows.map((window) => window.id),
      decisions: holdoutDecisions,
      acceptedSchemes: holdoutDecisions.filter((item) => item.accepted).map((item) => item.scheme),
    },
    finalTestAnnualWindows: {
      label: 'walk_forward_final_test_annual_windows_2024_through_2026_partial',
      parentSegment: 'final_test',
      windowIds: [...finalTestWindowIds],
      decisions: finalTestDecisions,
      acceptedSchemes: finalTestDecisions.filter((item) => item.accepted).map((item) => item.scheme),
    },
    caveat: 'Risk-control decisions fail closed because the frozen protocol contains no numeric turnover ceiling.',
  };
  const fullRows = fixed.strategyRows.filter((row) => row.windowId === 'full_etf_history');
  const recentRows = fixed.strategyRows.filter((row) => row.windowId === 'recent_five_year');
  const summary = {
    schemaVersion: 'dividend-low-vol-v2-stage4-summary.v1',
    generatedFromFrozenGridAt: config.frozenAt,
    indexSemanticCorrectionAt: config.semanticCorrectionAt,
    inputMode: 'offline_hash_verified_frozen_normalized_snapshots',
    inputHashes: Object.fromEntries(Object.entries(config.inputs).map(([id, item]) => [id, item.sha256])),
    data: {
      etf: { rows: etf.rows.length, firstDate: etf.rows[0]!.date, lastDate: etf.rows.at(-1)!.date, mode: 'qfqTotalReturnProxy' },
      H00300: { rows: h00300.rows.length, firstDate: h00300.rows[0]!.date, lastDate: h00300.rows.at(-1)!.date, mode: 'officialIndexTotalReturn' },
      H30269: { rows: h30269.rows.length, firstDate: h30269.rows[0]!.date, lastDate: h30269.rows.at(-1)!.date, mode: 'officialPriceIndex', name: '中证红利低波动指数' },
      H20269: { rows: h20269.rows.length, firstDate: h20269.rows[0]!.date, lastDate: h20269.rows.at(-1)!.date, mode: 'officialIndexTotalReturn', name: '中证红利低波动全收益指数' },
    },
    rowCounts: {
      fixed: fixed.strategyRows.length,
      rollingFiveYear: rolling.strategyRows.length,
      rollingFiveYearWindows: rollingWindows.length,
      walkForward: walkForward.strategyRows.length,
      preFrozenNonOverlappingHoldout: holdout.strategyRows.length,
      finalTestAnnual: finalTestMetricRows.length,
      marketPhases: phases.strategyRows.length,
      yearly: years.strategyRows.length,
      sensitivity: sensitivityRows.length,
      indexBenchmarks: allIndexRows.length,
    },
    fixed: { fullHistory: fullRows, recentFiveYear: recentRows },
    officialIndexFixed: benchmarkOnlyRows,
    mechanicalAcceptance: thresholdDecision,
    observability: {
      netCashDividends: 'not_observable_qfq_proxy',
      zeroCostTarget: 'not_observable_qfq_proxy',
      cashDividendHaircutSensitivity: 'blocked_not_observable_qfq',
      cashDividendPaymentDelaySensitivity: 'blocked_not_observable_qfq',
      dynamicPit: 'blocked_by_pit_data',
      qfqSecondarySource: 'blocked_secondary_qfq_source_unavailable',
      riskFreeRate: 'not_observed_zero_daily_target_convention',
    },
  };
  const tests = {
    schemaVersion: 'dividend-low-vol-v2-stage4-test-results.v1',
    generatedFromFrozenGridAt: config.frozenAt,
    indexSemanticCorrectionAt: config.semanticCorrectionAt,
    commands: { typecheck, runnerTypecheck, stage2Regression: stage2, stage3AdaptersReplay: stage3, stage4Validation: stage4 },
    counts: { stage2Passed: 62, stage3Passed: 11, stage4Passed: 17, failed: 0 },
    assertions: {
      offlineOnly: true,
      frozenInputHashesVerifiedBeforeParse: true,
      noPostResultParameterSelection: true,
      monthlyRollingWindowCount: rollingWindows.length,
      preFrozenNonOverlappingHoldoutWindows: true,
      finalTestAnnualWindowsReportedSeparately: true,
      H30269SemanticMode: 'officialPriceIndex',
      H20269SemanticMode: 'officialIndexTotalReturn',
      nonOverlappingMarketPhases: true,
      rawCashDividendGateEnforced: true,
      dynamicPitGateEnforced: true,
    },
  };
  const runManifest = {
    schemaVersion: 'dividend-low-vol-v2-stage4-run-manifest.v1',
    generatedFromFrozenGridAt: config.frozenAt,
    indexSemanticCorrectionAt: config.semanticCorrectionAt,
    runner: 'backend/scripts/research/dividend-low-vol-v2/run-stage4-validation.ts',
    networkAccess: 'none',
    inputs: Object.fromEntries(Object.entries(config.inputs).map(([id, item]) => [id, { ...item, verified: true }])),
    outputs: [
      'stage-4-fixed-windows.csv', 'stage-4-rolling-five-year.csv', 'stage-4-walk-forward.csv',
      'stage-4-market-phases.csv', 'stage-4-yearly-slices.csv', 'stage-4-sensitivity.csv',
      'stage-4-index-benchmarks.csv', 'stage-4-all-parameters.json', 'stage-4-threshold-decision.json',
      'stage-4-summary.json', 'stage-4-test-results.json', 'stage-4-failure-modes.md',
      'stage-4-conclusion.md', 'stage-4-report.html', 'stage-4-result.json',
    ],
  };

  const limitations = [
    'The ETF path is Tencent 512890 qfq. It is a total-return proxy, not a raw-price-plus-cash-dividend backtest.',
    'Cash dividend amount, haircut and payment-delay sensitivities are blocked because qfq embeds distributions and the complete PIT cash-event ledger is not frozen.',
    'Net cash dividends and the zero-cost target are not observable from the qfq proxy.',
    'Dynamic constituent selection remains blocked because five years of PIT constituents/fundamentals/status/industry history are absent.',
    'Tencent qfq remains a single-source series because the secondary qfq refresh failed in Stage 3.',
    'Sharpe and Sortino use a zero daily target because no risk-free series was frozen; this is a calculation convention, not an observed rate.',
    'Only 34 monthly rolling five-year windows are feasible between the ETF listing history and 2026-10-14; no synthetic pre-listing windows were created.',
    'The risk-control rule cannot pass: the pre-registered protocol has no numeric turnover ceiling, so the required turnover test fails closed.',
    'H00300 and H20269 are official total-return indexes; H30269 is explicitly the official price index. All are close-to-close contextual levels without executable fees/slippage.',
    'Walk-forward validation (2022-2023) is not the final test. The final-test segment is 2024-2026-10-14, and its three annual decisions are reported separately.',
    'The five-window primary gate is a pre-frozen non-overlapping holdout evaluation. No parameter was fitted or selected in Stage 4.',
    'Industry, size and liquidity cross-sectional groups are not applicable to the single-ETF proxy; the dynamic constituent study needed for them remains PIT-blocked.',
  ];
  const failureModes = `# Stage 4 Failure Modes and Boundaries\n\n## Data and identification boundaries\n\n${limitations.map((item) => `- ${item}`).join('\n')}\n\n## Principal invalidation risks\n\n`
    + `- A same-mode independent qfq source may reveal vendor-adjustment drift or historical revisions.\n`
    + `- A complete raw cash-dividend ledger may produce materially different tax, payment-timing, recovery and zero-cost conclusions.\n`
    + `- ETF tracking difference, spread, market impact and suspension/limit metadata are not identified by official index levels or daily OHLC alone.\n`
    + `- The fixed Bollinger family may be regime-specific; future non-overlapping data can reverse the observed holdout ranking.\n`
    + `- Minimum commission makes results capital-size dependent; the CNY 100,000 result must not be scaled linearly without rerunning costs.\n\n`
    + `## Falsification conditions\n\n`
    + `The historical earnings-enhancement claim remains rejected unless a new, pre-registered set of non-overlapping holdout windows reaches both a >=60% H0 beat rate and a strictly positive median net excess return. The risk-control claim remains rejected unless drawdown improvement, CAGR give-up and a numeric pre-registered turnover ceiling all pass. Any future source reconciliation or raw-event reconstruction that changes these decisions invalidates this proxy conclusion and requires a new frozen run.\n\n`
    + `All fixed windows, all 34 feasible monthly five-year windows, all annual slices, the five-window primary holdout, the three final-test annual windows, all market phases, and every pre-frozen sensitivity row are retained in the machine-readable outputs.\n`;
  const holdoutAccepted = holdoutDecisions.filter((item) => item.accepted).map((item) => item.scheme);
  const finalTestAccepted = finalTestDecisions.filter((item) => item.accepted).map((item) => item.scheme);
  const fullByScheme = new Map(fullRows.map((row) => [String(row.scheme), row]));
  const recentByScheme = new Map(recentRows.map((row) => [String(row.scheme), row]));
  const conclusion = `# Stage 4 Strict Validation Conclusion\n\n`
    + `Status: **waiting_codex**. Stage 5 has not started.\n\n`
    + `## Question and design\n\n`
    + `This study tests whether a pre-registered Bollinger satellite overlay on 512890 improves net return or controls risk relative to the same ETF's H0 buy-and-hold line. It uses CNY 100,000, next-open execution, the observed ETF calendar, 100-unit lots, commission max(CNY 10, notional x 0.0005), no ETF stamp duty and no end liquidation. The run is offline on hash-verified Stage 3 inputs; no Stage 4 result was used to select a parameter.\n\n`
    + `## Fixed-window evidence\n\n`
    + `Over the ETF's full available qfq history, H0 returned ${Number(fullByScheme.get('H0')?.totalReturnPct).toFixed(4)}% with ${Number(fullByScheme.get('H0')?.maxDrawdownPct).toFixed(4)}% maximum drawdown. H1/H2/H3 returned ${(['H1', 'H2', 'H3'] as const).map((id) => `${id} ${Number(fullByScheme.get(id)?.totalReturnPct).toFixed(4)}% (DD ${Number(fullByScheme.get(id)?.maxDrawdownPct).toFixed(4)}%)`).join(', ')}. Over the recent five-year window, H0 returned ${Number(recentByScheme.get('H0')?.totalReturnPct).toFixed(4)}%; H1/H2/H3 returned ${(['H1', 'H2', 'H3'] as const).map((id) => `${id} ${Number(recentByScheme.get(id)?.totalReturnPct).toFixed(4)}%`).join(', ')}. These fixed windows are descriptive and do not replace the holdout gate.\n\n`
    + `Official H00300 and H20269 are total-return indexes. H30269 is the official price index and is retained only as price-index context. Their full official 2016-01-01 to 2026-10-14 and recent-five-year metrics are included in the benchmark CSV; index levels do not share the ETF's executable cost model.\n\n`
    + `## Pre-registered decision\n\n`
    + `Primary five-window pre-frozen holdout earnings decision: ${holdoutDecisions.map((item) => `${item.scheme}=${item.earningsEnhanced.pass ? 'PASS' : 'FAIL'} (${item.beatRatePct.toFixed(2)}%, ${item.medianExcessTotalReturnPctPoints.toFixed(4)} pp)`).join('; ')}.\n\n`
    + `Separately reported final-test annual-window earnings decision (2024, 2025, 2026 partial): ${finalTestDecisions.map((item) => `${item.scheme}=${item.earningsEnhanced.pass ? 'PASS' : 'FAIL'} (${item.beatRatePct.toFixed(2)}%, ${item.medianExcessTotalReturnPctPoints.toFixed(4)} pp)`).join('; ')}. The 2022-2023 walk-forward validation segment is not called final test.\n\n`
    + `Risk-control acceptance is fail-closed for both decision sets because the frozen protocol contains no numeric turnover ceiling. Drawdown and CAGR components remain reported rather than substituted for the missing gate.\n\n`
    + `Accepted by either route: primary holdout ${holdoutAccepted.length > 0 ? holdoutAccepted.join(', ') : 'none'}; final-test annual windows ${finalTestAccepted.length > 0 ? finalTestAccepted.join(', ') : 'none'}. This is historical proxy evidence, not a recommendation or guarantee.\n\n`
    + `## Observability, falsifiability and failure risk\n\n`
    + `Cash-dividend income and the zero-cost target remain **not observable** in qfq mode. Raw cash-dividend and dynamic PIT validations remain **blocked**. A future claim would require a newly frozen, non-overlapping holdout design meeting the same mechanical thresholds; a complete raw event ledger or an independent same-mode qfq source that changes the decision invalidates this proxy conclusion. Vendor adjustment revisions, ETF/index basis, market impact, regime change and capital-size-sensitive minimum commissions are principal failure risks.\n`;
  const reportHtml = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>FAMS Stage 4 Strict Validation</title><style>body{font-family:system-ui,sans-serif;max-width:1180px;margin:32px auto;padding:0 18px;color:#17212b;background:#f7f9fb}h1,h2{color:#123b5d}.card{background:#fff;border:1px solid #d7e0e8;border-radius:10px;padding:18px;margin:16px 0}table{border-collapse:collapse;width:100%;font-size:13px}th,td{border:1px solid #ccd6df;padding:7px;text-align:right}th:first-child,td:first-child,th:nth-child(2),td:nth-child(2){text-align:left}li{margin:6px 0}.warn{color:#8a3b12}</style></head><body><h1>Stage 4 Strict Validation</h1><div class="card"><p><strong>Status:</strong> waiting_codex · <strong>Input mode:</strong> offline, hash verified · <strong>Frozen grid:</strong> ${escapeHtml(config.frozenAt)}</p><p>512890 qfq proxy: ${etf.rows.length} rows (${etf.rows[0]!.date}–${etf.rows.at(-1)!.date}). H00300 and H20269 are official total-return indexes; H30269 is the official price index.</p></div><div class="card"><h2>Primary pre-frozen holdout decision (5 windows)</h2>${decisionTable(holdoutDecisions)}</div><div class="card"><h2>Final-test annual-window decision (2024–2026 partial)</h2>${decisionTable(finalTestDecisions)}<p>The 2022–2023 walk-forward validation segment is not the final test.</p><p class="warn">Risk-control is fail-closed because no numeric turnover ceiling was pre-registered.</p></div><div class="card"><h2>Fixed-window results</h2>${fixedTable(fixed.strategyRows)}</div><div class="card"><h2>Coverage</h2><ul><li>${rollingWindows.length} feasible monthly rolling five-year windows; every window is in the CSV.</li><li>${years.strategyRows.length / 4} yearly slices, ${config.marketPhases.length} non-overlapping phases, ${config.walkForward.preFrozenNonOverlappingHoldoutWindows.length} primary holdout windows and 3 final-test annual windows.</li><li>${sensitivityRows.length} strategy sensitivity rows, covering all pre-frozen fee, slippage and Bollinger variants for H0–H3.</li><li>Official-index full-history and recent-five-year metrics, plus every strategy-aligned comparison, are in the benchmark CSV.</li></ul></div><div class="card"><h2>Boundaries</h2><ul>${limitations.map((item) => `<li>${escapeHtml(item)}</li>`).join('')}</ul></div><div class="card"><h2>Falsifiability and failure risk</h2><p>A future earnings claim must meet both holdout thresholds on a newly frozen non-overlapping sample. A risk-control claim must additionally pass a numeric pre-registered turnover ceiling.</p><p>Material risks include vendor adjustment revision, ETF/index basis, daily-OHLC execution simplification, regime change and capital-size-sensitive minimum commissions.</p></div><div class="card"><h2>Interpretation</h2><p>This report is historical qfq-proxy validation, not a recommendation or guarantee. Cash dividends and the zero-cost target are not observable; raw cash-dividend and dynamic PIT tests remain blocked.</p></div></body></html>\n`;
  const result = {
    stage: 4,
    status: 'waiting_codex',
    acceptanceGate: 'waiting_codex',
    statusNote: 'Stage 4 strict validation completed offline and awaits independent Codex acceptance. Stage 5 not started.',
    generatedFromFrozenGridAt: config.frozenAt,
    indexSemanticCorrectionAt: config.semanticCorrectionAt,
    productionFilesChanged: [],
    mechanicalAcceptance: {
      primaryPreFrozenHoldout: holdoutDecisions,
      finalTestAnnualWindows: finalTestDecisions,
    },
    acceptedSchemes: { primaryPreFrozenHoldout: holdoutAccepted, finalTestAnnualWindows: finalTestAccepted },
    validation: { sourceTypecheck: 'pass', runnerTypecheck: 'pass', stage2Regression: '62_passed_0_failed', stage3AdaptersReplay: '11_passed_0_failed', stage4Validation: '17_passed_0_failed', frozenHashes: 'pass', offlineOnly: true },
    blockers: [
      { id: 'raw_cash_dividend_ledger', status: 'blocked', effect: 'cash-dividend income, haircut, payment delay and zero-cost target not observable' },
      { id: 'dynamic_selection_five_year_pit', status: 'blocked_by_pit_data', effect: 'no dynamic PIT validation' },
      { id: 'pre_registered_numeric_turnover_limit', status: 'missing_fail_closed', effect: 'risk-control route cannot pass' },
      { id: 'qfq_secondary_source', status: 'single_source', effect: 'source-difference sensitivity blocked' },
    ],
    commands: {
      run: 'cd backend && node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-v2/run-stage4-validation.ts',
      verifyHashes: 'sha256sum -c .equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/SHA256SUMS-STAGE4',
    },
    stage5Started: false,
    recommendedNextStage: null,
  };

  writeBoth('stage-4-fixed-windows.csv', recordsToCsv(fixed.strategyRows));
  writeBoth('stage-4-rolling-five-year.csv', recordsToCsv(rolling.strategyRows));
  writeBoth('stage-4-walk-forward.csv', recordsToCsv([...walkForward.strategyRows, ...holdout.strategyRows]));
  writeBoth('stage-4-market-phases.csv', recordsToCsv(phases.strategyRows));
  writeBoth('stage-4-yearly-slices.csv', recordsToCsv(years.strategyRows));
  writeBoth('stage-4-sensitivity.csv', recordsToCsv(sensitivityRows));
  writeBoth('stage-4-index-benchmarks.csv', recordsToCsv(allIndexRows));
  writeBoth('stage-4-all-parameters.json', allParameters);
  writeBoth('stage-4-threshold-decision.json', thresholdDecision);
  writeBoth('stage-4-summary.json', summary);
  writeBoth('stage-4-test-results.json', tests);
  writeBoth('stage-4-run-manifest.json', runManifest);
  writeBoth('stage-4-failure-modes.md', failureModes);
  writeBoth('stage-4-conclusion.md', conclusion);
  writeBoth('stage-4-report.html', reportHtml);
  writeBoth('stage-4-result.json', result);
  if (!RUN_MODE.isolatedJob) {
    writeJson(join(STAGING_DIR, 'checkpoint.json'), {
      stage: 4,
      status: 'waiting_codex',
      lastCompletedAction: 'offline strict validation from hash-verified Stage 3 normalized snapshots',
      generatedFromFrozenGridAt: config.frozenAt,
      stage5Started: false,
    });
    writeChecksumManifest(config);
  }
  process.stdout.write(`Stage 4 complete: ${rollingWindows.length} rolling windows, ${holdoutDecisions.length} holdout decisions, ${finalTestDecisions.length} final-test decisions\n`);
}

run();
