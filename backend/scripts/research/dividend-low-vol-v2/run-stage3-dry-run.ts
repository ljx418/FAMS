/**
 * Stage 3 real-data assembly.
 *
 *   --refresh  network allowed: capture each public response exactly once
 *   --refresh-index H20269  capture one official index once, preserving all
 *                           existing frozen responses and their hashes
 *   --replay   network forbidden by design: verify frozen bytes, normalize, run
 *              the Stage 2 engine, execute tests, and rebuild evidence
 */

import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import {
  captureUrlOnce,
  compareSameModeSeries,
  coverageAgainstCalendar,
  mergePages,
  parseCsindexPerformance,
  parseEastmoneyQfq,
  parseSinaRaw,
  parseTencentPage,
  rowsToBarSeries,
  sha256Bytes,
  stableJson,
  type CaptureFailure,
  type CapturedResponse,
  type PriceRow,
} from '../../../src/research/dividend-low-vol-v2/data/sources.js';
import {
  validateBarSeries,
  validateTradingCalendar,
  type BarSeries,
  type TradingCalendar,
} from '../../../src/research/dividend-low-vol-v2/contracts/pit-data.schema.js';
import {
  runCoreSatelliteBacktest,
  type BacktestConfig,
  type BacktestResult,
} from '../../../src/research/dividend-low-vol-v2/backtest/engine.js';

const SCRIPT_DIR = dirname(new URL(import.meta.url).pathname);
const REPO_ROOT = resolve(SCRIPT_DIR, '../../../..');
const BACKEND_DIR = join(REPO_ROOT, 'backend');
const INPUTS_DIR = join(BACKEND_DIR, 'src/research/dividend-low-vol-v2/data/inputs');
const NORMALIZED_DIR = join(BACKEND_DIR, 'src/research/dividend-low-vol-v2/data/normalized');
const OUTPUT_DIR = join(BACKEND_DIR, 'data/gpt-audit/dividend-low-vol-v2/stage-3');
const STAGING_DIR = join(REPO_ROOT, '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14');
const SNAPSHOT_INDEX_PATH = join(INPUTS_DIR, 'stage-3-snapshot-index.json');
const RESEARCH_END_DATE = '2026-10-14';
const OFFICIAL_START_DATE = '2016-01-01';
const TENCENT_SYMBOL = 'sh512890';
const TENCENT_PAGE_SIZE = 800;

const OFFICIAL_INDEX_SPECS = [
  { code: 'H00300', name: '沪深300全收益指数', semanticMode: 'officialIndexTotalReturn' },
  { code: 'H30269', name: '中证红利低波动指数', semanticMode: 'officialPriceIndex' },
  { code: 'H20269', name: '中证红利低波动全收益指数', semanticMode: 'officialIndexTotalReturn' },
] as const;

interface SnapshotIndex {
  schemaVersion: 'dividend-low-vol-v2-stage3-snapshot-index.v2';
  refreshStartedAt: string;
  refreshCompletedAt: string;
  policy: {
    networkUsedOnlyByRefresh: true;
    oneHttpRequestPerCapture: true;
    replayRequiresHashMatchBeforeParse: true;
  };
  captures: CapturedResponse[];
  failures: CaptureFailure[];
  incrementalRefreshes?: Array<{
    indexCode: string;
    startedAt: string;
    completedAt: string;
    sourceId: string;
    file: string;
    sha256: string;
  }>;
}

interface NormalizedRecord {
  schemaVersion: 'dividend-low-vol-v2-normalized-series.v2';
  datasetId: string;
  rawCaptures: Array<{ sourceId: string; file: string; sha256: string }>;
  rows: PriceRow[];
}

interface CommandEvidence {
  command: string;
  exitCode: number;
  stdoutSha256: string;
  stderrSha256: string;
  summary: string;
}

mkdirSync(INPUTS_DIR, { recursive: true });
mkdirSync(NORMALIZED_DIR, { recursive: true });
mkdirSync(OUTPUT_DIR, { recursive: true });
mkdirSync(STAGING_DIR, { recursive: true });

function sha256File(path: string): string {
  return createHash('sha256').update(readFileSync(path)).digest('hex');
}

function writeJson(path: string, value: unknown): void {
  writeFileSync(path, stableJson(value), 'utf8');
}

function shiftIsoDate(value: string, days: number): string {
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime())) throw new Error(`invalid date for shift: ${value}`);
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

function compactDate(value: string): string {
  return value.replaceAll('-', '');
}

function tencentUrl(adjustment: 'qfq' | 'bfq', endDate: string): string {
  const parameter = `${TENCENT_SYMBOL},day,,${endDate},${TENCENT_PAGE_SIZE},${adjustment}`;
  return `https://web.ifzq.gtimg.cn/appstock/app/fqkline/get?param=${encodeURIComponent(parameter)}`;
}

async function captureAndSave(
  captures: CapturedResponse[],
  failures: CaptureFailure[],
  request: { sourceId: string; url: string; file: string; timeoutMs?: number; headers?: Record<string, string> },
): Promise<Buffer | null> {
  try {
    const captured = await captureUrlOnce(request);
    writeFileSync(join(INPUTS_DIR, request.file), captured.body);
    captures.push(captured.metadata);
    return captured.body;
  } catch (error) {
    failures.push({
      sourceId: request.sourceId,
      url: request.url,
      fetchedAt: new Date().toISOString(),
      error: error instanceof Error ? error.message : String(error),
    });
    return null;
  }
}

async function captureTencentPages(
  adjustment: 'qfq' | 'bfq',
  captures: CapturedResponse[],
  failures: CaptureFailure[],
): Promise<void> {
  let endDate = '';
  let priorOldest = '';
  for (let page = 1; page <= 6; page += 1) {
    const pageLabel = String(page).padStart(3, '0');
    const file = `512890_${adjustment}_tencent_page-${pageLabel}_through-${RESEARCH_END_DATE}.json`;
    const body = await captureAndSave(captures, failures, {
      sourceId: `tencent_512890_${adjustment}_page_${pageLabel}`,
      url: tencentUrl(adjustment, endDate),
      file,
      headers: { referer: 'https://gu.qq.com/' },
    });
    if (!body) return;
    const rows = parseTencentPage(body.toString('utf8'), TENCENT_SYMBOL, adjustment);
    if (rows.length === 0) return;
    const oldest = rows[0]!.date;
    if (oldest === priorOldest) throw new Error(`Tencent ${adjustment} pagination did not advance at ${oldest}`);
    priorOldest = oldest;
    if (rows.length < TENCENT_PAGE_SIZE) return;
    endDate = shiftIsoDate(oldest, -1);
  }
  throw new Error(`Tencent ${adjustment} pagination exceeded safety page limit`);
}

function removePriorRefreshFiles(): void {
  const managedPatterns = [
    /^512890_(?:qfq|bfq)_tencent_page-\d+_through-2026-10-14\.json$/,
    /^512890_raw_sina_through-2026-10-14\.json$/,
    /^512890_qfq_eastmoney_through-2026-10-14\.json$/,
    /^csindex_H(?:00300|30269|20269)_2016-01-01_2026-10-14\.json$/,
    /^stage-3-snapshot-index\.json$/,
  ];
  for (const file of readdirSync(INPUTS_DIR)) {
    if (managedPatterns.some((pattern) => pattern.test(file))) unlinkSync(join(INPUTS_DIR, file));
  }
}

async function refresh(): Promise<void> {
  removePriorRefreshFiles();
  const refreshStartedAt = new Date().toISOString();
  const captures: CapturedResponse[] = [];
  const failures: CaptureFailure[] = [];

  for (const index of OFFICIAL_INDEX_SPECS) {
    const url = new URL('https://www.csindex.com.cn/csindex-home/perf/index-perf');
    url.searchParams.set('indexCode', index.code);
    url.searchParams.set('startDate', compactDate(OFFICIAL_START_DATE));
    url.searchParams.set('endDate', compactDate(RESEARCH_END_DATE));
    const file = `csindex_${index.code}_${OFFICIAL_START_DATE}_${RESEARCH_END_DATE}.json`;
    await captureAndSave(captures, failures, {
      sourceId: `csindex_official_${index.code}`,
      url: url.toString(),
      file,
    });
  }

  await captureTencentPages('qfq', captures, failures);
  await captureTencentPages('bfq', captures, failures);

  await captureAndSave(captures, failures, {
    sourceId: 'sina_512890_raw_full',
    url: 'https://money.finance.sina.com.cn/quotes_service/api/json_v2.php/CN_MarketData.getKLineData?symbol=sh512890&scale=240&ma=no&datalen=3000',
    file: `512890_raw_sina_through-${RESEARCH_END_DATE}.json`,
  });

  const eastmoney = new URL('https://push2his.eastmoney.com/api/qt/stock/kline/get');
  for (const [key, value] of Object.entries({
    secid: '1.512890',
    fields1: 'f1,f2,f3,f4,f5,f6',
    fields2: 'f51,f52,f53,f54,f55,f56,f57,f58,f59,f60,f61',
    klt: '101', fqt: '1', beg: compactDate(OFFICIAL_START_DATE), end: compactDate(RESEARCH_END_DATE), lmt: '3000',
  })) eastmoney.searchParams.set(key, value);
  await captureAndSave(captures, failures, {
    sourceId: 'eastmoney_512890_qfq_full',
    url: eastmoney.toString(),
    file: `512890_qfq_eastmoney_through-${RESEARCH_END_DATE}.json`,
    timeoutMs: 15_000,
    headers: { referer: 'https://quote.eastmoney.com/' },
  });

  const index: SnapshotIndex = {
    schemaVersion: 'dividend-low-vol-v2-stage3-snapshot-index.v2',
    refreshStartedAt,
    refreshCompletedAt: new Date().toISOString(),
    policy: {
      networkUsedOnlyByRefresh: true,
      oneHttpRequestPerCapture: true,
      replayRequiresHashMatchBeforeParse: true,
    },
    captures,
    failures,
    incrementalRefreshes: [],
  };
  writeJson(SNAPSHOT_INDEX_PATH, index);
  process.stdout.write(`refresh complete: ${captures.length} exact responses, ${failures.length} failed requests\n`);
}

async function refreshSingleOfficialIndex(indexCode: string): Promise<void> {
  const spec = OFFICIAL_INDEX_SPECS.find((item) => item.code === indexCode);
  if (!spec) throw new Error(`unsupported official index code: ${indexCode}`);
  const snapshot = loadSnapshotIndex();
  const sourceId = `csindex_official_${spec.code}`;
  const existing = snapshot.captures.find((item) => item.sourceId === sourceId);
  if (existing) {
    process.stdout.write(`incremental refresh skipped: ${sourceId} already frozen as ${existing.sha256}\n`);
    return;
  }
  const startedAt = new Date().toISOString();
  const url = new URL('https://www.csindex.com.cn/csindex-home/perf/index-perf');
  url.searchParams.set('indexCode', spec.code);
  url.searchParams.set('startDate', compactDate(OFFICIAL_START_DATE));
  url.searchParams.set('endDate', compactDate(RESEARCH_END_DATE));
  const file = `csindex_${spec.code}_${OFFICIAL_START_DATE}_${RESEARCH_END_DATE}.json`;
  const captures: CapturedResponse[] = [];
  const failures: CaptureFailure[] = [];
  const body = await captureAndSave(captures, failures, { sourceId, url: url.toString(), file });
  if (!body || captures.length !== 1) {
    throw new Error(`incremental refresh failed: ${stableJson(failures)}`);
  }
  const rows = parseCsindexPerformance(body.toString('utf8'), { code: spec.code, name: spec.name });
  const capture = captures[0]!;
  const completedAt = new Date().toISOString();
  snapshot.captures.push(capture);
  snapshot.incrementalRefreshes = [
    ...(snapshot.incrementalRefreshes ?? []),
    { indexCode: spec.code, startedAt, completedAt, sourceId, file, sha256: capture.sha256 },
  ];
  writeJson(SNAPSHOT_INDEX_PATH, snapshot);
  process.stdout.write(`incremental refresh complete: ${spec.code}, ${rows.length} rows, ${capture.sha256}\n`);
}

function loadSnapshotIndex(): SnapshotIndex {
  if (!existsSync(SNAPSHOT_INDEX_PATH)) throw new Error('snapshot index missing; run --refresh first');
  const index = JSON.parse(readFileSync(SNAPSHOT_INDEX_PATH, 'utf8')) as SnapshotIndex;
  if (index.schemaVersion !== 'dividend-low-vol-v2-stage3-snapshot-index.v2') throw new Error('snapshot index schema mismatch');
  for (const capture of index.captures) {
    const path = join(INPUTS_DIR, capture.file);
    if (!existsSync(path)) throw new Error(`frozen response missing: ${capture.file}`);
    const bytes = readFileSync(path);
    if (bytes.length !== capture.byteLength) throw new Error(`frozen response byte length mismatch: ${capture.file}`);
    if (sha256Bytes(bytes) !== capture.sha256) throw new Error(`frozen response hash mismatch: ${capture.file}`);
  }
  return index;
}

function captureById(index: SnapshotIndex, sourceId: string): CapturedResponse {
  const capture = index.captures.find((item) => item.sourceId === sourceId);
  if (!capture) throw new Error(`required capture missing: ${sourceId}`);
  return capture;
}

function capturesByPrefix(index: SnapshotIndex, prefix: string): CapturedResponse[] {
  return index.captures.filter((item) => item.sourceId.startsWith(prefix)).sort((left, right) => left.sourceId.localeCompare(right.sourceId));
}

function captureText(capture: CapturedResponse): string {
  return readFileSync(join(INPUTS_DIR, capture.file), 'utf8');
}

function provenanceHash(captures: CapturedResponse[]): string {
  return sha256Bytes(stableJson(captures.map((capture) => ({ sourceId: capture.sourceId, sha256: capture.sha256 }))));
}

function writeNormalized(datasetId: string, captures: CapturedResponse[], rows: PriceRow[]): { file: string; sha256: string } {
  const record: NormalizedRecord = {
    schemaVersion: 'dividend-low-vol-v2-normalized-series.v2',
    datasetId,
    rawCaptures: captures.map((capture) => ({ sourceId: capture.sourceId, file: capture.file, sha256: capture.sha256 })),
    rows,
  };
  const file = `${datasetId}.normalized.json`;
  const path = join(NORMALIZED_DIR, file);
  writeJson(path, record);
  return { file, sha256: sha256File(path) };
}

function sourceAttribution(index: SnapshotIndex, captures: CapturedResponse[]) {
  return {
    publisher: captures[0]?.sourceId ?? 'unknown',
    url: captures.map((capture) => capture.url).join(' | '),
    fetchedAt: captures.map((capture) => capture.fetchedAt).sort().at(-1) ?? index.refreshCompletedAt,
    payloadSha256: provenanceHash(captures),
  };
}

function snapshotEvidenceAt(index: SnapshotIndex): string {
  return index.incrementalRefreshes?.map((item) => item.completedAt).sort().at(-1) ?? index.refreshCompletedAt;
}

function calendarFromSeries(series: BarSeries): TradingCalendar {
  return {
    assetClass: series.assetClass,
    entries: series.bars.map((bar) => ({ date: bar.date, isTradingDay: true, session: 'morning' as const, halt: null })),
    source: {
      publisher: 'derived-from-validated-price-series',
      url: 'internal://stage3/trading-dates',
      fetchedAt: series.source.fetchedAt,
      payloadSha256: series.source.payloadSha256,
    },
  };
}

function configFor(bars: PriceRow[], coreRatio: number): BacktestConfig {
  return {
    initialCapitalCny: 100_000,
    coreRatio,
    bollinger: { lookback: 20, standardDeviations: 2, buyThreshold: 0.05, sellThreshold: 0.55 },
    commission: { feeRateBps: 5, minCommissionCny: 10 },
    stampDuty: {
      appliesTo: ['sell'],
      assetClassSpecific: { cn_etf: { rateBps: 0 }, cn_stock_a_share: { rateBps: 5 } },
      fallbackRateBps: 0,
    },
    slippageBps: 0,
    lotSize: 100,
    startDate: bars[0]!.date,
    endDate: bars.at(-1)!.date,
    taxPolicyTable: {},
    maxUnfilledDelayBars: 5,
    forbidden: { forbidSameBarExecution: true, forbidLookAheadRead: true, noExecutionOnHaltOrLimit: true },
    liquidateAtEnd: false,
  };
}

function summarizeRun(scheme: string, result: BacktestResult) {
  return {
    scheme,
    startDate: result.metrics.startDate,
    endDate: result.metrics.endDate,
    observations: result.metrics.observations,
    startEquityCny: result.config.initialCapitalCny,
    firstMarkedEquityCny: result.slices[0]?.totalEquityCny ?? null,
    endingEquityCny: result.metrics.endingEquity,
    totalReturnPct: result.metrics.totalReturnPct,
    cagrPct: result.metrics.cagrPct,
    maxDrawdownPct: result.metrics.maxDrawdownPct,
    annualizedVolatilityPct: result.metrics.annualizedVolatilityPct,
    sharpe: result.metrics.sharpe,
    totalFeesCny: result.metrics.totalFees,
    tradeCount: result.metrics.tradeCount,
    turnoverPct: result.metrics.turnoverPct,
    recovery: {
      cashDistributedCny: result.costRecovery.cashDistributedRecovery,
      internalCny: result.costRecovery.internalRecovery,
      residualExternalPrincipalCny: result.costRecovery.residualExternalPrincipal,
      zeroCostAchieved: result.costRecovery.zeroCostAchieved,
    },
  };
}

function runSchemes(series: BarSeries): { summaries: ReturnType<typeof summarizeRun>[]; results: BacktestResult[] } {
  const calendar = calendarFromSeries(series);
  validateTradingCalendar(calendar);
  const summaries: ReturnType<typeof summarizeRun>[] = [];
  const results: BacktestResult[] = [];
  for (const [scheme, ratio] of [['H0', 1], ['H1', 0.9], ['H2', 0.8], ['H3', 0.7]] as const) {
    const result = runCoreSatelliteBacktest(series, null, calendar, configFor(series.bars, ratio));
    summaries.push(summarizeRun(scheme, result));
    results.push(result);
  }
  return { summaries, results };
}

function commandEvidence(command: string, args: string[]): CommandEvidence {
  const result = spawnSync(command, args, { cwd: BACKEND_DIR, encoding: 'utf8', env: process.env });
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  const summary = [...stdout.trim().split('\n'), ...stderr.trim().split('\n')].filter(Boolean).at(-1) ?? 'no output';
  return {
    command: [command, ...args].join(' '),
    exitCode: result.status ?? 1,
    stdoutSha256: sha256Bytes(stdout),
    stderrSha256: sha256Bytes(stderr),
    summary,
  };
}

function ledgerCsv(result: BacktestResult): string {
  const header = [
    'date', 'cashCny', 'coreQuantity', 'coreValueMarkToMarket', 'satelliteQuantity',
    'satelliteValueMarkToMarket', 'dividendReceivableCny', 'totalEquityCny',
    'cumulativeFeesCny', 'cumulativeRealizedTradingPnlNetCny', 'cumulativeInternalRecoveryCny',
  ].join(',');
  const lines = result.slices.map((slice) => [
    slice.date, slice.cashCny, slice.coreQuantity, slice.coreValueMarkToMarket, slice.satelliteQuantity,
    slice.satelliteValueMarkToMarket, slice.dividendReceivableCny, slice.totalEquityCny,
    slice.cumulativeFeesCny, slice.cumulativeRealizedTradingPnlNetCny, slice.cumulativeInternalRecoveryCny,
  ].join(','));
  return `${[header, ...lines].join('\n')}\n`;
}

function writeBoth(name: string, value: string | object): void {
  const content = typeof value === 'string' ? value : stableJson(value);
  writeFileSync(join(OUTPUT_DIR, name), content, 'utf8');
  writeFileSync(join(STAGING_DIR, name), content, 'utf8');
}

function writeChecksumManifest(snapshot: SnapshotIndex, normalizedFiles: string[], generatedAt: string): void {
  const relativePaths = [
    'backend/src/research/dividend-low-vol-v2/data/sources.ts',
    'backend/src/research/dividend-low-vol-v2/data/tests/stage3-adapters.spec.ts',
    'backend/scripts/research/dividend-low-vol-v2/run-stage3-dry-run.ts',
    relative(REPO_ROOT, SNAPSHOT_INDEX_PATH),
    ...snapshot.captures.map((capture) => relative(REPO_ROOT, join(INPUTS_DIR, capture.file))),
    ...normalizedFiles.map((file) => relative(REPO_ROOT, join(NORMALIZED_DIR, file))),
    ...readdirSync(OUTPUT_DIR).filter((file) => statSync(join(OUTPUT_DIR, file)).isFile()).sort().map((file) => relative(REPO_ROOT, join(OUTPUT_DIR, file))),
    ...readdirSync(STAGING_DIR).filter((file) => /^stage-3-/.test(file)).sort().map((file) => relative(REPO_ROOT, join(STAGING_DIR, file))),
  ];
  const unique = [...new Set(relativePaths)].filter((path) => existsSync(join(REPO_ROOT, path))).sort();
  const body = [
    '# SHA256SUMS-STAGE3 - frozen refresh + deterministic replay evidence',
    `# Snapshot refresh completed: ${generatedAt}`,
    '# Verify from repository root: sha256sum -c .equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/SHA256SUMS-STAGE3',
    '',
    ...unique.map((path) => `${sha256File(join(REPO_ROOT, path))}  ${path}`),
    '',
  ].join('\n');
  writeFileSync(join(STAGING_DIR, 'SHA256SUMS-STAGE3'), body, 'utf8');
}

function removePriorReplayOutputs(): void {
  for (const file of readdirSync(OUTPUT_DIR)) {
    if (/^(?:stage-3-|ledger-30d\.csv)/.test(file)) unlinkSync(join(OUTPUT_DIR, file));
  }
}

function replay(): void {
  const snapshot = loadSnapshotIndex();
  const evidenceAt = snapshotEvidenceAt(snapshot);
  removePriorReplayOutputs();

  const h00300Capture = captureById(snapshot, 'csindex_official_H00300');
  const h30269Capture = captureById(snapshot, 'csindex_official_H30269');
  const h20269Capture = captureById(snapshot, 'csindex_official_H20269');
  const h00300Rows = parseCsindexPerformance(captureText(h00300Capture), { code: 'H00300', name: '沪深300全收益指数' });
  const h30269Rows = parseCsindexPerformance(captureText(h30269Capture), { code: 'H30269', name: '中证红利低波动指数' });
  const h20269Rows = parseCsindexPerformance(captureText(h20269Capture), { code: 'H20269', name: '中证红利低波动全收益指数' });

  const qfqCaptures = capturesByPrefix(snapshot, 'tencent_512890_qfq_page_');
  const rawTencentCaptures = capturesByPrefix(snapshot, 'tencent_512890_bfq_page_');
  if (qfqCaptures.length < 2 || rawTencentCaptures.length < 2) throw new Error('full Tencent pagination was not captured');
  const qfqRows = mergePages(qfqCaptures.map((capture) => parseTencentPage(captureText(capture), TENCENT_SYMBOL, 'qfq')));
  const rawTencentRows = mergePages(rawTencentCaptures.map((capture) => parseTencentPage(captureText(capture), TENCENT_SYMBOL, 'bfq')));
  const sinaCapture = captureById(snapshot, 'sina_512890_raw_full');
  const rawSinaRows = parseSinaRaw(captureText(sinaCapture));
  const eastmoneyCapture = snapshot.captures.find((capture) => capture.sourceId === 'eastmoney_512890_qfq_full');
  const eastmoneyQfqRows = eastmoneyCapture ? parseEastmoneyQfq(captureText(eastmoneyCapture)) : null;

  const normalized = [
    writeNormalized('512890_qfq_tencent', qfqCaptures, qfqRows),
    writeNormalized('512890_raw_tencent', rawTencentCaptures, rawTencentRows),
    writeNormalized('512890_raw_sina', [sinaCapture], rawSinaRows),
    writeNormalized('H00300_csindex_official', [h00300Capture], h00300Rows),
    writeNormalized('H30269_csindex_official', [h30269Capture], h30269Rows),
    writeNormalized('H20269_csindex_official', [h20269Capture], h20269Rows),
    ...(eastmoneyCapture && eastmoneyQfqRows ? [writeNormalized('512890_qfq_eastmoney', [eastmoneyCapture], eastmoneyQfqRows)] : []),
  ];

  const qfqSeries = rowsToBarSeries(qfqRows, sourceAttribution(snapshot, qfqCaptures), {
    symbol: '512890', assetClass: 'cn_etf', mode: 'qfqTotalReturnProxy', cashDividendInPricePath: true,
    forbidExternalDividendEvents: true, forbidExternalCorpActions: true,
  });
  validateBarSeries(qfqSeries);
  const rawTencentSeries = rowsToBarSeries(rawTencentRows, sourceAttribution(snapshot, rawTencentCaptures), {
    symbol: '512890', assetClass: 'cn_etf', mode: 'rawWithExplicitEvents', cashDividendInPricePath: false,
    forbidExternalDividendEvents: false, forbidExternalCorpActions: false,
  });
  validateBarSeries(rawTencentSeries);

  const rawComparison = compareSameModeSeries(rawTencentRows, rawSinaRows, {
    dateOverlapMinimumPct: 99,
    closeRelativeErrorMaximumPct: 0.5,
  });
  const qfqComparison = eastmoneyQfqRows ? compareSameModeSeries(qfqRows, eastmoneyQfqRows, {
    dateOverlapMinimumPct: 95,
    closeRelativeErrorMaximumPct: 1,
  }) : null;
  const referenceDates = h00300Rows.map((row) => row.date);
  const coverage = {
    qfqTencent: coverageAgainstCalendar(qfqRows, referenceDates),
    rawTencent: coverageAgainstCalendar(rawTencentRows, referenceDates),
    rawSina: coverageAgainstCalendar(rawSinaRows, referenceDates),
    h00300: coverageAgainstCalendar(h00300Rows, referenceDates),
    h30269: coverageAgainstCalendar(h30269Rows, referenceDates),
    h20269: coverageAgainstCalendar(h20269Rows, referenceDates),
  };

  const full = runSchemes(qfqSeries);
  const qfq60 = { ...qfqSeries, bars: qfqSeries.bars.slice(-60) };
  const sixty = runSchemes(qfq60);
  const qfq30 = { ...qfqSeries, bars: qfqSeries.bars.slice(-30) };
  const thirty = runSchemes(qfq30);
  const thirtyH2 = thirty.results[2]!;
  const csv = ledgerCsv(thirtyH2);
  writeFileSync(join(OUTPUT_DIR, 'ledger-30d.csv'), csv, 'utf8');
  writeFileSync(join(STAGING_DIR, 'stage-3-ledger-30d.csv'), csv, 'utf8');

  const firstSlice = thirtyH2.slices[0]!;
  const lastSlice = thirtyH2.slices.at(-1)!;
  const navIdentity = (slice: typeof firstSlice) => slice.cashCny + slice.coreValueMarkToMarket
    + slice.satelliteValueMarkToMarket + slice.dividendReceivableCny;
  const firstDiff = Math.abs(firstSlice.totalEquityCny - navIdentity(firstSlice));
  const lastDiff = Math.abs(lastSlice.totalEquityCny - navIdentity(lastSlice));
  if (firstDiff > 1e-6 || lastDiff > 1e-6) throw new Error('30-day reconciliation failed');

  const typecheck = commandEvidence('node', ['node_modules/typescript/bin/tsc', '--noEmit', '-p', 'tsconfig.research-dividend-low-vol-v2.json']);
  const stage2Regression = commandEvidence('node', ['node_modules/tsx/dist/cli.mjs', 'src/research/dividend-low-vol-v2/tests/spec.ts']);
  const adapterTests = commandEvidence('node', ['node_modules/tsx/dist/cli.mjs', 'src/research/dividend-low-vol-v2/data/tests/stage3-adapters.spec.ts']);
  const stage2Count = /== 62 passed, 0 failed ==/.test(stage2Regression.summary);
  const adapterCount = /== 11 passed, 0 failed ==/.test(adapterTests.summary);
  const commandsPassed = typecheck.exitCode === 0 && stage2Regression.exitCode === 0 && adapterTests.exitCode === 0 && stage2Count && adapterCount;
  if (!commandsPassed) throw new Error(`validation command failed: ${stableJson({ typecheck, stage2Regression, adapterTests })}`);

  const sourceManifest = {
    schemaVersion: 'fams.research.dividend-low-vol.source-manifest.stage-3.v2',
    generatedFromSnapshotAt: evidenceAt,
    replayMode: 'offline_frozen_snapshots',
    snapshotIndex: { path: relative(REPO_ROOT, SNAPSHOT_INDEX_PATH), sha256: sha256File(SNAPSHOT_INDEX_PATH) },
    captures: snapshot.captures,
    incrementalRefreshes: snapshot.incrementalRefreshes ?? [],
    refreshFailures: snapshot.failures,
    normalized: normalized.map((item) => ({ path: relative(REPO_ROOT, join(NORMALIZED_DIR, item.file)), sha256: item.sha256 })),
    series: {
      '512890_qfq_tencent': { rows: qfqRows.length, firstDate: qfqRows[0]!.date, lastDate: qfqRows.at(-1)!.date, mode: 'qfqTotalReturnProxy' },
      '512890_raw_tencent': { rows: rawTencentRows.length, firstDate: rawTencentRows[0]!.date, lastDate: rawTencentRows.at(-1)!.date, mode: 'rawWithExplicitEvents' },
      '512890_raw_sina': { rows: rawSinaRows.length, firstDate: rawSinaRows[0]!.date, lastDate: rawSinaRows.at(-1)!.date, mode: 'rawWithExplicitEvents' },
      H00300: { rows: h00300Rows.length, firstDate: h00300Rows[0]!.date, lastDate: h00300Rows.at(-1)!.date, code: 'H00300', name: '沪深300全收益指数', semanticMode: 'officialIndexTotalReturn' },
      H30269: { rows: h30269Rows.length, firstDate: h30269Rows[0]!.date, lastDate: h30269Rows.at(-1)!.date, code: 'H30269', name: '中证红利低波动指数', semanticMode: 'officialPriceIndex' },
      H20269: { rows: h20269Rows.length, firstDate: h20269Rows[0]!.date, lastDate: h20269Rows.at(-1)!.date, code: 'H20269', name: '中证红利低波动全收益指数', semanticMode: 'officialIndexTotalReturn' },
    },
  };

  const conflicts = {
    schemaVersion: 'dividend-low-vol-v2-conflicts.v2',
    generatedFromSnapshotAt: evidenceAt,
    sameModeChecks: {
      raw: { primary: 'Tencent bfq/raw', secondary: 'Sina raw', ...rawComparison },
      qfq: qfqComparison
        ? { primary: 'Tencent qfq', secondary: 'Eastmoney qfq', ...qfqComparison }
        : { status: 'single_source', primary: 'Tencent qfq', secondary: 'Eastmoney qfq', reason: snapshot.failures.find((item) => item.sourceId === 'eastmoney_512890_qfq_full')?.error ?? 'not captured' },
    },
    prohibitedComparison: {
      status: 'not_used',
      pair: 'Tencent qfq vs Sina raw',
      reason: 'Different adjustment modes cannot satisfy a dual-source value check.',
    },
  };

  const dryRun = {
    schemaVersion: 'dividend-low-vol-v2-dry-run.v2',
    generatedFromSnapshotAt: evidenceAt,
    inputMode: 'offline_replay',
    datasets: sourceManifest.series,
    gates: {
      qfqProxy: { status: 'run', reason: 'cash distributions are embedded in the adjusted path; explicit events forbidden' },
      rawCashDividend: { status: 'blocked', reason: 'complete official 512890 ex-date/pay-date/cash-per-unit ledger is not frozen; raw performance was not run' },
      dynamicSelectionPit: { status: 'blocked_by_pit_data', reason: 'five-year PIT constituents, financial announcement availability, ST/halt and historical industry classifications are absent' },
    },
    fullSeriesEngineSmoke: {
      window: { firstDate: qfqRows[0]!.date, lastDate: qfqRows.at(-1)!.date, bars: qfqRows.length },
      runs: full.summaries,
      scope: 'Stage 3 engine-readiness smoke only; Stage 4 performance validation is emitted separately',
    },
    retained60DaySmoke: {
      window: { firstDate: qfq60.bars[0]!.date, lastDate: qfq60.bars.at(-1)!.date, bars: qfq60.bars.length },
      runs: sixty.summaries,
    },
    retained30DayReconciliation: {
      scheme: 'H2',
      window: { firstDate: qfq30.bars[0]!.date, lastDate: qfq30.bars.at(-1)!.date, bars: qfq30.bars.length },
      firstNavIdentityDifferenceCny: firstDiff,
      lastNavIdentityDifferenceCny: lastDiff,
      ledger: 'backend/data/gpt-audit/dividend-low-vol-v2/stage-3/ledger-30d.csv',
    },
  };

  const testResults = {
    schemaVersion: 'dividend-low-vol-v2-stage3-test-results.v2',
    generatedFromSnapshotAt: evidenceAt,
    commands: { typecheck, stage2Regression, adapterTests },
    counts: { stage2RegressionPassed: 62, adapterTestsPassed: 11, failed: 0 },
    assertions: {
      frozenResponseHashesVerifiedBeforeParse: true,
      H30269PriceVsH20269TotalReturnSemanticsVerified: true,
      normalizedSnapshotsHashed: true,
      sameInputReplayByteIdentityUnitTest: true,
      fullSeriesEngineSmokeCompleted: true,
      thirtyDayNavReconciliationToleranceCny: 1e-6,
      rawPerformanceGateEnforced: true,
      dynamicPitGateEnforced: true,
    },
  };

  const dataQuality = `# Stage 3 Data Quality (rework)\n\n`
    + `Evidence snapshot: ${evidenceAt}. Replay uses no network.\n\n`
    + `| Dataset | Rows | First | Last | Expected calendar days | Missing | Missing rate |\n`
    + `|---|---:|---|---|---:|---:|---:|\n`
    + `| 512890 Tencent qfq | ${qfqRows.length} | ${qfqRows[0]!.date} | ${qfqRows.at(-1)!.date} | ${coverage.qfqTencent.expectedTradingDays} | ${coverage.qfqTencent.missingTradingDays} | ${coverage.qfqTencent.missingRatePct.toFixed(4)}% |\n`
    + `| 512890 Tencent raw | ${rawTencentRows.length} | ${rawTencentRows[0]!.date} | ${rawTencentRows.at(-1)!.date} | ${coverage.rawTencent.expectedTradingDays} | ${coverage.rawTencent.missingTradingDays} | ${coverage.rawTencent.missingRatePct.toFixed(4)}% |\n`
    + `| 512890 Sina raw | ${rawSinaRows.length} | ${rawSinaRows[0]!.date} | ${rawSinaRows.at(-1)!.date} | ${coverage.rawSina.expectedTradingDays} | ${coverage.rawSina.missingTradingDays} | ${coverage.rawSina.missingRatePct.toFixed(4)}% |\n`
    + `| H00300 official | ${h00300Rows.length} | ${h00300Rows[0]!.date} | ${h00300Rows.at(-1)!.date} | ${coverage.h00300.expectedTradingDays} | ${coverage.h00300.missingTradingDays} | ${coverage.h00300.missingRatePct.toFixed(4)}% |\n`
    + `| H30269 official price index | ${h30269Rows.length} | ${h30269Rows[0]!.date} | ${h30269Rows.at(-1)!.date} | ${coverage.h30269.expectedTradingDays} | ${coverage.h30269.missingTradingDays} | ${coverage.h30269.missingRatePct.toFixed(4)}% |\n`
    + `| H20269 official total-return index | ${h20269Rows.length} | ${h20269Rows[0]!.date} | ${h20269Rows.at(-1)!.date} | ${coverage.h20269.expectedTradingDays} | ${coverage.h20269.missingTradingDays} | ${coverage.h20269.missingRatePct.toFixed(4)}% |\n\n`
    + `Calendar denominator: official H00300 trading dates bounded to each series' own first/last date. Natural pre-listing dates for 512890 are not counted missing.\n\n`
    + `Raw same-mode check: ${rawComparison.status}; ${rawComparison.overlappingDates} overlapping dates; close max absolute relative error ${rawComparison.close.maxAbsRelativeErrorPct.toFixed(6)}%.\n\n`
    + (qfqComparison
      ? `Qfq same-mode check: ${qfqComparison.status}; ${qfqComparison.overlappingDates} overlapping dates; close max absolute relative error ${qfqComparison.close.maxAbsRelativeErrorPct.toFixed(6)}%.\n`
      : `Qfq same-mode check: single source. Eastmoney refresh failed (${snapshot.failures.find((item) => item.sourceId === 'eastmoney_512890_qfq_full')?.error ?? 'not captured'}); Tencent qfq is not compared with raw data.\n`)
    + `\nRaw cash-dividend readiness is blocked. A raw-price result without the complete cash event ledger would understate total return, so none is produced.\n`;

  const reconciliation = `# Stage 3 Ledger Reconciliation\n\n`
    + `Mode: 512890 Tencent qfq total-return proxy; explicit dividend/corporate-action events forbidden.\n\n`
    + `Window: ${qfq30.bars[0]!.date} to ${qfq30.bars.at(-1)!.date} (${qfq30.bars.length} bars), H2.\n\n`
    + `- First NAV identity difference: ${firstDiff.toFixed(12)} CNY.\n`
    + `- Last NAV identity difference: ${lastDiff.toFixed(12)} CNY.\n`
    + `- Final engine NAV: ${lastSlice.totalEquityCny.toFixed(6)} CNY.\n`
    + `- Final cost-recovery NAV: ${thirtyH2.costRecovery.totalReturnNavCny.toFixed(6)} CNY.\n`
    + `- Ledger rows: ${thirtyH2.slices.length}.\n\n`
    + `Raw-mode reconciliation is gated until a complete point-in-time cash-dividend ledger is frozen.\n`;

  const result = {
    stage: 3,
    status: 'needs_rework',
    acceptanceGate: 'waiting_codex',
    statusNote: 'Stage 3 official-index semantics corrected and replayed; remains needs_rework/waiting_codex until independent acceptance.',
    generatedFromSnapshotAt: evidenceAt,
    ownedPaths: [
      'backend/src/research/dividend-low-vol-v2/data/**',
      'backend/scripts/research/dividend-low-vol-v2/**',
      'backend/data/gpt-audit/dividend-low-vol-v2/stage-3/**',
      '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/stage-3-*',
      '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/SHA256SUMS-STAGE3',
      '.equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/checkpoint.json',
    ],
    productionFilesChanged: [],
    readiness: {
      etfQfqProxy: 'ready',
      officialH00300: 'ready',
      officialH30269PriceIndex: 'ready',
      officialH20269TotalReturn: 'ready',
      rawWithCashDividends: 'blocked',
      dynamicPitSelection: 'blocked_by_pit_data',
    },
    blockingGaps: [
      { id: '512890_complete_cash_dividend_ledger', status: 'blocked', effect: 'raw-mode performance is not run' },
      { id: 'dynamic_selection_five_year_pit', status: 'blocked_by_pit_data', effect: 'no dynamic constituent backtest' },
      ...(qfqComparison ? [] : [{ id: '512890_qfq_secondary_source', status: 'single_source', effect: 'Tencent qfq retained with explicit evidence limitation' }]),
    ],
    validation: { typecheck: 'pass', stage2Regression: '62_passed_0_failed', adapters: '11_passed_0_failed', fullSeriesEngineSmoke: 'pass', replayMode: 'offline' },
    commands: {
      refresh: 'cd backend && node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-v2/run-stage3-dry-run.ts --refresh',
      incrementalOfficialIndexRefresh: 'cd backend && node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-v2/run-stage3-dry-run.ts --refresh-index H20269',
      replay: 'cd backend && node node_modules/tsx/dist/cli.mjs scripts/research/dividend-low-vol-v2/run-stage3-dry-run.ts --replay',
      verifyHashes: 'sha256sum -c .equity-agent-staging/dividend-low-vol-strategy-research-2026-10-14/SHA256SUMS-STAGE3',
    },
    recommendedNextStage: null,
  };

  writeBoth('stage-3-source-manifest.json', sourceManifest);
  writeBoth('stage-3-conflicts.json', conflicts);
  writeBoth('stage-3-dry-run.json', dryRun);
  writeBoth('stage-3-test-results.json', testResults);
  writeBoth('stage-3-data-quality.md', dataQuality);
  writeBoth('stage-3-ledger-reconciliation.md', reconciliation);
  writeBoth('stage-3-result.json', result);
  writeJson(join(STAGING_DIR, 'checkpoint.json'), {
    stage: 3,
    status: 'waiting_codex',
    lastCompletedAction: 'offline replay from hash-verified frozen snapshots',
    snapshotRefreshCompletedAt: evidenceAt,
    refreshFailures: snapshot.failures,
    stage4Started: true,
  });
  writeChecksumManifest(snapshot, normalized.map((item) => item.file), evidenceAt);
  process.stdout.write(`replay complete: ${qfqRows.length} ETF qfq bars, ${h00300Rows.length} H00300 rows, ${h30269Rows.length} H30269 price-index rows, ${h20269Rows.length} H20269 total-return rows\n`);
}

const mode = process.argv[2];
if (mode === '--refresh') {
  await refresh();
} else if (mode === '--refresh-index') {
  const indexCode = process.argv[3];
  if (!indexCode || process.argv.length !== 4) throw new Error('usage: run-stage3-dry-run.ts --refresh-index H20269');
  await refreshSingleOfficialIndex(indexCode);
} else if (mode === '--replay') {
  replay();
} else {
  throw new Error('usage: run-stage3-dry-run.ts --refresh | --refresh-index H20269 | --replay');
}
