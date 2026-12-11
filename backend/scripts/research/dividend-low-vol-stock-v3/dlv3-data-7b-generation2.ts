#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { deriveDailyLimitStates } from '../../../src/research/dividend-low-vol-stock-v3/data/contracts.js';
import { freezeStrategyRelease } from '../../../src/research/dividend-low-vol-stock-v3/release/strategy-release.js';
import { classifyRegimes, exposureDiagnostics, fullWindowUncertainty, pairedFullWindowUncertainty, pairedWindowDeltas, regimePerformance, type DatedValue } from '../../../src/research/dividend-low-vol-stock-v3/studies/analytics.js';
import { buildCounterfactualSelection, type ReplayClassification, type ReplaySnapshot } from '../../../src/research/dividend-low-vol-stock-v3/studies/counterfactual-replay.js';
import { canonicalJson, STAGE7B_CONTRACT_VERSION, STAGE7B_RISK_FREE_POLICY, type StudyArm } from '../../../src/research/dividend-low-vol-stock-v3/studies/contracts.js';
import { buildOneAtATimeStressDenominator, buildParameterDenominator, buildTimeDenominators } from '../../../src/research/dividend-low-vol-stock-v3/studies/denominators.js';
import { createStage7bInputAdapter, type AuthorizedStudyFile } from '../../../src/research/dividend-low-vol-stock-v3/studies/input-adapter.js';
import { deflatedSharpeRatio, sharpeMoments } from '../../../src/research/dividend-low-vol-stock-v3/studies/statistics.js';
import { computeWindowStudy, summarizeWindowMetric, type LedgerRow, type WindowStudyResult } from '../../../src/research/dividend-low-vol-stock-v3/studies/window-study.js';
import {
  replayP4ResearchCell,
  type P4ReplayActionRow,
  type P4ReplayBar,
  type P4ReplayCellResult,
  type P4ReplayFacts,
} from './dlv3-data-6-p4-run-engine.js';

const argv = process.argv.slice(2);
const arg = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const root = resolve(arg('root'));
const runId = arg('run-id');
const stage7aRoot = resolve(arg('stage7a-root'));
const stage7a1Root = resolve(arg('stage7a1-root'));
const gate6Root = resolve(arg('gate6-root'));
const parentArtifactHash = arg('parent-artifact-hash');
if (!/^DLV3-STAGE7B-C0-\d{8}T\d{6}Z-[A-Z0-9]+$/u.test(basename(root))) throw new Error(`STAGE7B_OUTPUT_PATH_UNSAFE: ${root}`);
if (!/^[a-f0-9]{64}$/u.test(parentArtifactHash)) throw new Error('STAGE7B_PARENT_ARTIFACT_HASH_INVALID');

const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const readMetadata = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const writeJson = (path: string, value: unknown): void => writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');
const toFen = (value: unknown): number => Math.round(Number(value) * 100);
mkdirSync(root, { recursive: false });
mkdirSync(join(root, 'evidence'), { recursive: false });
const out = join(root, 'studies', runId, 'generation-0002');
mkdirSync(out, { recursive: true });

type Stage7Manifest = { domains: Array<{ domain: string; partitions: Array<{ path: string; sha256: string; minDate: string; maxDate: string; rowCount: number; state: string; partitionKey: string }> }> };
const stage7Manifest = readMetadata<Stage7Manifest>(join(stage7aRoot, 'manifest.json'));
const domain = (name: string) => stage7Manifest.domains.find((item) => item.domain === name)?.partitions ?? [];
const purposeFile = (partition: Stage7Manifest['domains'][number]['partitions'][number], purpose: string): AuthorizedStudyFile => ({
  relativePath: partition.path, sha256: partition.sha256, minDate: partition.minDate, maxDate: partition.maxDate, rowCount: partition.rowCount, purpose,
});
const stage7Files: AuthorizedStudyFile[] = [
  ...domain('raw_ohlc').filter((item) => item.state === 'valid').map((item) => purposeFile(item, 'research_raw_ohlc')),
  ...domain('benchmark').filter((item) => ['benchmark|H00300', 'benchmark|H20269'].includes(item.partitionKey)).map((item) => purposeFile(item, item.partitionKey.endsWith('H00300') ? 'formal_benchmark_B0' : 'formal_benchmark_B1')),
  ...domain('proxy_series').map((item) => purposeFile(item, 'proxy_only_P0')),
  { relativePath: 'derived/corporate-action-events.json', sha256: '15f4028b95036d8bbd7ff45cddd7ed11f358138e3d69ec2ca13f8f4d5ef54d4d', minDate: '2018-01-01', maxDate: '2024-09-30', rowCount: 3192, purpose: 'execution_corporate_actions' },
  { relativePath: 'derived/industry-intervals.json', sha256: 'b263c1701e5e7829b05d9701b983b043af26ae02dc59330ac16bfa903160b770', minDate: '1990-01-01', maxDate: '2024-09-30', rowCount: 524, purpose: 'pit_industry_intervals' },
];
const stage7 = createStage7bInputAdapter({ root: stage7aRoot, rootTreeDigest: '7854d56aabe2b857856ab6af21ed3fae820751dceacdff4440bab4c84f6a52df', latestAllowedDate: '2024-09-30', files: stage7Files });
const stage7a1Files: AuthorizedStudyFile[] = [
  { relativePath: 'derived/cashflow-semantics-addon.json', sha256: '237cd9a0a15fdc4b083b020e8e83364b5a2fb7f9e5017ae369655d32b8a59462', minDate: '2018-01-01', maxDate: '2024-09-30', rowCount: 2952, purpose: 'cashflow_semantics', rowArrayField: 'rows' },
  { relativePath: 'derived/dividend-report-lineage-addon.json', sha256: '6d6c84176ff3a4d9c4e4c1adf5d1fbbe5c4bc60041c5a4481b9089d5b7dfda3b', minDate: '2018-01-01', maxDate: '2024-09-30', rowCount: 3192, purpose: 'dividend_report_lineage', rowArrayField: 'rows' },
  { relativePath: 'derived/full-selection-replay.json', sha256: '57c48ec50a8afc0edc3a1dbd98a41913126702d07a31cc31e0fe1d50fb1c833c', minDate: '2021-10-01', maxDate: '2024-09-30', rowCount: 10800, purpose: 'full_selection_replay', rowArrayField: 'classificationRows' },
];
const stage7a1Seal = readFileSync(join(stage7a1Root, 'SHA256SUMS'), 'utf8').trim().split('\n').map((line) => {
  const [hash, relativePath] = line.split(/\s+/u);
  return { hash, relativePath };
});
const tradeStateFiles: AuthorizedStudyFile[] = stage7a1Seal
  .filter((entry) => entry.relativePath?.startsWith('raw/trade-state/') && entry.relativePath.endsWith('.json'))
  .map((entry) => ({ relativePath: entry.relativePath!, sha256: entry.hash!, minDate: '2020-10-01', maxDate: '2024-09-30', purpose: 'supplemental_trade_state' }));
if (tradeStateFiles.length !== 508) throw new Error(`STAGE7B_TRADE_STATE_PARTITION_MISMATCH: ${tradeStateFiles.length}`);
stage7a1Files.push(...tradeStateFiles);
const stage7a1 = createStage7bInputAdapter({ root: stage7a1Root, rootTreeDigest: 'ebcf4c07adbb7eeacead38bffdd014aa2f8052b4f8c55911e77a3728d47c2e46', latestAllowedDate: '2024-09-30', files: stage7a1Files });
const gate6Files: AuthorizedStudyFile[] = ([
  ['R0', '37b1f3907abcac4c63631891eba5d2298a9334351e46f9b762f61d6343df1003'],
  ['R1', '10fd57fe9cd52155eab46d7ce2d486fa3965630799b7dd3969b973383d91b1d7'],
  ['R2', '3406286e54f78177693518423f635a3fb88cd21a674c852e07dd48b3cd0d8813'],
] as const).map(([arm, hash]) => ({ relativePath: `evidence/daily-ledger-${arm}-300000-0.json`, sha256: hash, minDate: '2021-10-08', maxDate: '2024-09-30', rowCount: 726, purpose: `baseline_daily_ledger_${arm}` }));
gate6Files.push(
  { relativePath: 'evidence/dividend-tax-R0-300000-0.json', sha256: '1e938d51ea4ab6e604e97375f3cc194146a8594ba2429d1596610eb1be8bfe79', minDate: '2021-10-08', maxDate: '2024-09-30', rowCount: 5, rowArrayField: 'events', purpose: 'baseline_dividend_tax_R0' },
  { relativePath: 'evidence/dividend-tax-R1-300000-0.json', sha256: '838550a241ef343c26dd9ca954cc8170dfb296bfd2170259e125c95aac87b0ac', minDate: '2021-10-08', maxDate: '2024-09-30', rowCount: 12, rowArrayField: 'events', purpose: 'baseline_dividend_tax_R1' },
  { relativePath: 'evidence/dividend-tax-R2-300000-0.json', sha256: 'ace5c64d7e90d8049ec5a8816e004165bb58acfbc945c323f54060030c4df76b', minDate: '2021-10-08', maxDate: '2024-09-30', rowCount: 13, rowArrayField: 'events', purpose: 'baseline_dividend_tax_R2' },
  { relativePath: 'evidence/journal-R0-300000-0.json', sha256: 'a1d329e388c95a2450d1dc70b695a3e578a6df8f4e6220230bbb778cd6ab32d1', minDate: '2021-10-08', maxDate: '2024-09-30', rowCount: 826, rowArrayField: 'events', purpose: 'baseline_journal_R0' },
  { relativePath: 'evidence/journal-R1-300000-0.json', sha256: 'e00f317227becb30c9ad88f82484185c1ee08404088c63a59cb6893f07a93a67', minDate: '2021-10-08', maxDate: '2024-09-30', rowCount: 939, rowArrayField: 'events', purpose: 'baseline_journal_R1' },
  { relativePath: 'evidence/journal-R2-300000-0.json', sha256: '91f7326323f2241e7dd6aeb3367e00f83a7c08923389b44379e99759d001337a', minDate: '2021-10-08', maxDate: '2024-09-30', rowCount: 1205, rowArrayField: 'events', purpose: 'baseline_journal_R2' },
);
const gate6 = createStage7bInputAdapter({ root: gate6Root, rootTreeDigest: '35ff4380dc95dcd9eca89ab6e055bd44c345cb3b6ff5c547e2feb9c11fd90018', latestAllowedDate: '2024-09-30', files: gate6Files });

type BenchmarkPayload = { rows: Array<{ tradeDate: string; close: number }> };
const b0Partition = domain('benchmark').find((item) => item.partitionKey === 'benchmark|H00300')!;
const b1Partition = domain('benchmark').find((item) => item.partitionKey === 'benchmark|H20269')!;
const b0 = stage7.readJson<BenchmarkPayload>(b0Partition.path, 'formal_benchmark_B0');
const b1 = stage7.readJson<BenchmarkPayload>(b1Partition.path, 'formal_benchmark_B1');
const proxyPartition = domain('proxy_series')[0]!;
const p0 = stage7.readJson<{ rows: Array<{ date: string; close: string }> }>(proxyPartition.path, 'proxy_only_P0');
const cashflow = stage7a1.readJson<{ rows: Array<{ usable: boolean }> }>(stage7a1Files[0]!.relativePath, 'cashflow_semantics');
const lineage = stage7a1.readJson<{ rows: Array<{ status: string }> }>(stage7a1Files[1]!.relativePath, 'dividend_report_lineage');
const replay = stage7a1.readJson<{ classificationRows: ReplayClassification[]; snapshots: ReplaySnapshot[] }>(stage7a1Files[2]!.relativePath, 'full_selection_replay');

const tradeState = new Map<string, Map<string, { tradestatus: string; isST: string }>>();
for (const file of tradeStateFiles) {
  const payload = stage7a1.readJson<{ symbol: string; rows: Array<{ date: string; tradestatus: string; isST: string }> }>(file.relativePath, file.purpose);
  tradeState.set(payload.symbol, new Map(payload.rows.map((row) => [row.date, { tradestatus: row.tradestatus, isST: row.isST }])));
}

const b0Dates = new Set(b0.rows.filter((row) => row.tradeDate >= '2021-10-01' && row.tradeDate <= '2024-09-30').map((row) => row.tradeDate));
const b1Dates = new Set(b1.rows.filter((row) => row.tradeDate >= '2021-10-01' && row.tradeDate <= '2024-09-30').map((row) => row.tradeDate));
const calendar = [...b0Dates].filter((date) => b1Dates.has(date)).sort();
if (calendar.length !== 726 || calendar[0] !== '2021-10-08' || calendar.at(-1) !== '2024-09-30') throw new Error(`STAGE7B_CALENDAR_MISMATCH: ${calendar.length} ${calendar[0]} ${calendar.at(-1)}`);

const bars = new Map<string, Map<string, P4ReplayBar>>();
for (const partition of domain('raw_ohlc').filter((item) => item.state === 'valid')) {
  const payload = stage7.readJson<{ rows: Array<Record<string, unknown>> }>(partition.path, 'research_raw_ohlc');
  const symbol = partition.partitionKey.split('|')[1]!;
  const perSymbol = bars.get(symbol) ?? new Map<string, P4ReplayBar>();
  for (const row of payload.rows) {
    const date = String(row['date']);
    if (date > '2024-09-30') throw new Error(`STAGE7B_HOLDOUT_READ_FORBIDDEN: ${partition.path} ${date}`);
    const supplemental = tradeState.get(symbol)?.get(date);
    const status = supplemental?.tradestatus ?? String(row['tradestatus']);
    const isST = supplemental?.isST ?? String(row['isST']);
    const limit = deriveDailyLimitStates({ symbol, tradeDate: date, open: Number(row['open']), high: Number(row['high']), low: Number(row['low']), close: Number(row['close']), preclose: Number(row['preclose']), tradestatus: Number(status), isST: Number(isST) });
    const derivedTradeState = status === '0' ? 'suspended' : status !== '1' || limit.atOpenLimitUpState === 'unknown' || limit.atOpenLimitDownState === 'unknown' ? 'unknown' : limit.atOpenLimitUpState === 'true' ? 'limit_up_locked' : limit.atOpenLimitDownState === 'true' ? 'limit_down_locked' : 'normal';
    perSymbol.set(date, { date, openFen: toFen(row['open']), highFen: toFen(row['high']), lowFen: toFen(row['low']), closeFen: toFen(row['close']), amountFen: toFen(row['amount']), tradeState: derivedTradeState, tradeStatusObserved: status === '0' || status === '1', limitStateObserved: limit.atOpenLimitUpState !== 'unknown' && limit.atOpenLimitDownState !== 'unknown' });
  }
  bars.set(symbol, perSymbol);
}
const actionPayload = stage7.readJson<{ rows: Array<Record<string, unknown>> }>('derived/corporate-action-events.json', 'execution_corporate_actions');
const scoringActions = new Map<string, Array<{ announceDate: string; dividendPerShare: number }>>();
const actions = new Map<string, P4ReplayActionRow[]>();
for (const row of actionPayload.rows) {
  if (!row['conflict'] && row['announcementDate'] && Number(row['cashDividendPerShare'] ?? 0) >= 0) {
    const symbol = String(row['symbol']);
    scoringActions.set(symbol, [...(scoringActions.get(symbol) ?? []), { announceDate: String(row['announcementDate']), dividendPerShare: Number(row['cashDividendPerShare'] ?? 0) }]);
  }
  if (row['conflict'] || !row['exDate'] || !row['payDate'] || String(row['exDate']) > '2024-09-30' || String(row['payDate']) > '2024-09-30') continue;
  const action: P4ReplayActionRow = { symbol: String(row['symbol']), exDate: String(row['exDate']), recordDate: String(row['recordDate'] ?? row['exDate']), payDate: String(row['payDate']), dividendPerShare: Number(row['cashDividendPerShare'] ?? 0), stockDividendPerShare: Number(row['stockDividendPerShare'] ?? 0) + Number(row['reserveToStockPerShare'] ?? 0), announceDate: String(row['announcementDate']), sourceRef: String((row['lineage'] as string[] | undefined)?.join(',') ?? '') };
  actions.set(action.symbol, [...(actions.get(action.symbol) ?? []), action]);
}
for (const rows of actions.values()) rows.sort((left, right) => left.exDate.localeCompare(right.exDate));
const industryPayload = stage7.readJson<{ rows: Array<{ symbol: string; industryCode: string; industryName: string; effectiveFrom: string; effectiveTo: string | null; publishedAt: string }> }>('derived/industry-intervals.json', 'pit_industry_intervals');
const industryAt = (symbol: string, decisionAt: string): { industryCode: string | null; industryName: string | null } => {
  const rows = industryPayload.rows.filter((row) => row.symbol === symbol && row.effectiveFrom <= decisionAt && (row.effectiveTo === null || decisionAt < row.effectiveTo) && row.publishedAt <= decisionAt).sort((left, right) => right.effectiveFrom.localeCompare(left.effectiveFrom));
  return rows.length === 1 ? { industryCode: rows[0]!.industryCode, industryName: rows[0]!.industryName } : { industryCode: null, industryName: null };
};
const benchmarkMap = (payload: BenchmarkPayload) => new Map(payload.rows.filter((row) => row.tradeDate <= '2024-09-30').map((row) => [row.tradeDate, Math.round(row.close * 100)]));
const proxyMap = new Map(p0.rows.filter((row) => row.date <= '2024-09-30').map((row) => [row.date, toFen(row.close)]));

const timeDenominators = buildTimeDenominators(calendar);
const parameterDenominator = buildParameterDenominator();
const stressDenominator = buildOneAtATimeStressDenominator();
const denominator = { schemaVersion: 'dlv3.stage7b-denominator.v2', artifactGeneration: 'generation-0002', parentArtifactHash, calendar: { count: calendar.length, first: calendar[0], last: calendar.at(-1), sha256: sha(canonicalJson(calendar)) }, families: [...timeDenominators, parameterDenominator, stressDenominator].map(({ identities, ...summary }) => summary) };
writeJson(join(out, 'denominator.json'), denominator);

const ledgerRows = new Map<StudyArm, LedgerRow[]>();
const gate6Oracle = new Map<StudyArm, { journalHash: string; journalEvents: number; dividendTaxFen: number; contingentDividendTaxFen: number }>();
for (const arm of ['R0', 'R1', 'R2'] as const) {
  const file = gate6Files.find((item) => item.relativePath.includes(`-${arm}-`))!;
  const payload = gate6.readJson<{ rows: LedgerRow[] }>(file.relativePath, file.purpose);
  ledgerRows.set(arm, payload.rows);
  const journalFile = gate6Files.find((item) => item.relativePath === `evidence/journal-${arm}-300000-0.json`)!;
  const taxFile = gate6Files.find((item) => item.relativePath === `evidence/dividend-tax-${arm}-300000-0.json`)!;
  const journal = gate6.readJson<{ journalHash: string; events: unknown[] }>(journalFile.relativePath, journalFile.purpose);
  const tax = gate6.readJson<{ chargedDividendTaxFen: number; contingentDividendTaxFen: number; events: unknown[] }>(taxFile.relativePath, taxFile.purpose);
  gate6Oracle.set(arm, { journalHash: journal.journalHash, journalEvents: journal.events.length, dividendTaxFen: tax.chargedDividendTaxFen, contingentDividendTaxFen: tax.contingentDividendTaxFen });
}
const windowResults: WindowStudyResult[] = timeDenominators.flatMap((set) => set.identities.flatMap((identity) => ['weekly', 'rolling', 'calendar', 'boundary_shift'].includes(identity.family)
  ? computeWindowStudy(identity, ledgerRows.get(identity.arm)!)
  : []));

const baseFacts = (selection: P4ReplayFacts['selection'], classifications: P4ReplayFacts['classifications']): P4ReplayFacts => ({ bars, selection, classifications, actions, benchmarkB0: benchmarkMap(b0), benchmarkB1: benchmarkMap(b1), proxyP0: proxyMap });
const selectionCache = new Map<string, ReturnType<typeof buildCounterfactualSelection>>();
const selectionFor = (arm: StudyArm, ttm: number, average3y: number, extra: Omit<Parameters<typeof buildCounterfactualSelection>[0], 'arm' | 'ttmDividendYieldPct' | 'average3yDividendYieldPct' | 'classifications' | 'snapshots' | 'industryAt'> = {}) => {
  const key = canonicalJson({ arm, ttm, average3y, excludedSymbols: [...(extra.excludedSymbols ?? [])].sort(), excludedIndustries: [...(extra.excludedIndustries ?? [])].sort(), unavailable: [...(extra.unavailableIdentities ?? [])].sort(), delay: extra.availabilityDelayDays ?? 0, custom: extra.excludeIdentity ? 'custom' : null });
  if (!extra.excludeIdentity && selectionCache.has(key)) return selectionCache.get(key)!;
  const value = buildCounterfactualSelection({ arm, ttmDividendYieldPct: ttm, average3yDividendYieldPct: average3y, classifications: replay.classificationRows, snapshots: replay.snapshots, industryAt, tradingCalendar: calendar, scoreInputAt: (record) => {
    const bar = bars.get(record.symbol)?.get(record.decisionAt);
    const visible = (scoringActions.get(record.symbol) ?? []).filter((action) => action.announceDate <= record.decisionAt);
    const byYear = new Map<number, number>();
    for (const action of visible) { const year = Number(action.announceDate.slice(0, 4)); byYear.set(year, (byYear.get(year) ?? 0) + action.dividendPerShare); }
    const from = new Date(Date.parse(`${record.decisionAt}T00:00:00Z`) - 365 * 86400000).toISOString().slice(0, 10);
    const ttmDividendPerShare = visible.filter((action) => action.announceDate > from).reduce((sum, action) => sum + action.dividendPerShare, 0);
    return { price: bar ? bar.closeFen / 100 : undefined, ttmDividendPerShare: visible.length ? ttmDividendPerShare : undefined, dividendRecords: [...byYear].map(([year, dividendPerShare]) => ({ year, dividendPerShare })).sort((left, right) => left.year - right.year), history: [], isST: false, isSuspended: bar?.tradeState === 'suspended', isDelisted: false };
  }, ...extra });
  if (!extra.excludeIdentity) selectionCache.set(key, value);
  return value;
};
const cellCache = new Map<string, P4ReplayCellResult>();
const runCell = (arm: StudyArm, selectionResult: ReturnType<typeof buildCounterfactualSelection>, options: { capitalCny?: number; slippageBps?: number; executionDelayDays?: number; costMultiplier?: number; researchCoreWeight?: 0.6 | 0.7 | 0.8; researchSatelliteSellThreshold?: 0.5 | 0.55 | 0.6 } = {}) => {
  const key = canonicalJson({ arm, selection: selectionResult.contentIdentity, capital: options.capitalCny ?? 300000, slippage: options.slippageBps ?? 0, delay: options.executionDelayDays ?? 1, cost: options.costMultiplier ?? 1, core: options.researchCoreWeight ?? null, satelliteSell: options.researchSatelliteSellThreshold ?? null });
  const cached = cellCache.get(key); if (cached) return cached;
  const cell = replayP4ResearchCell({ arm, capitalFen: (options.capitalCny ?? 300000) * 100, slippageBps: options.slippageBps ?? 0, executionDelayDays: options.executionDelayDays ?? 1, costMultiplier: options.costMultiplier ?? 1, researchCoreWeight: options.researchCoreWeight, researchSatelliteSellThreshold: options.researchSatelliteSellThreshold, facts: baseFacts(selectionResult.selection, selectionResult.classifications), calendar });
  if (cell.errors.length) throw new Error(`STAGE7B_REPLAY_CELL_FAILED: ${arm} ${cell.errors.join(';')}`);
  cellCache.set(key, cell); return cell;
};
const returnsOf = (cell: P4ReplayCellResult): number[] => cell.dailyLedger.slice(1).map((row, index) => Number(row['totalEquityFen']) / Number(cell.dailyLedger[index]!['totalEquityFen']) - 1);
const asLedgerRows = (cell: P4ReplayCellResult): LedgerRow[] => cell.dailyLedger.map((row) => ({
  date: String(row['date']),
  totalEquityFen: Number(row['totalEquityFen']),
  cashFen: Number(row['cashFen']),
  marketValueFen: Number(row['marketValueFen']),
  feesFen: Number(row['feesFen']),
}));
const compact = (cell: P4ReplayCellResult) => ({ arm: cell.arm, capitalCny: cell.capitalCny, slippageBps: cell.slippageBps, journalHash: cell.journalHash, ledgerHash: cell.ledgerHash, metrics: cell.metrics, turnover: cell.turnover, averageCashWeight: cell.averageCashWeight, fills: cell.fills, orders: cell.orders, fees: cell.fees, maxConservationErrorFen: cell.maxConservationErrorFen, endCashFen: cell.endCashFen, endMarketValueFen: cell.endMarketValueFen, concentration: cell.concentration });

for (const identity of timeDenominators.find((set) => set.family === 'execution_delay')!.identities) {
  const selectionResult = selectionFor(identity.arm, 4, 3.5);
  const cell = runCell(identity.arm, selectionResult, { executionDelayDays: Number(identity.parameters!['days']) });
  windowResults.push(computeWindowStudy(identity, asLedgerRows(cell)));
}

const parameterResults: Array<Record<string, unknown>> = [];
for (const identity of parameterDenominator.identities) {
  const parameters = identity.parameters!;
  const selectionResult = selectionFor(identity.arm, Number(parameters['ttmDividendYieldPct']), Number(parameters['average3yDividendYieldPct']));
  const cell = runCell(identity.arm, selectionResult, identity.arm === 'R2' ? { researchCoreWeight: Number(parameters['corePct']) / 100 as 0.6 | 0.7 | 0.8, researchSatelliteSellThreshold: Number(parameters['satelliteSell']) as 0.5 | 0.55 | 0.6 } : {});
  const returns = returnsOf(cell);
  parameterResults.push({ identity: identity.identity, arm: identity.arm, status: 'computed', parameters, selectionIdentity: selectionResult.contentIdentity, selectedIdentityCount: selectionResult.selectedIdentityCount, result: compact(cell), dailySharpe: sharpeMoments(returns)?.dailySharpe ?? null });
}
const familyDsr = Object.fromEntries((['R0', 'R1', 'R2'] as const).map((arm) => {
  const family = parameterResults.filter((row) => row['arm'] === arm);
  const selectionResult = selectionFor(arm, 4, 3.5);
  const moments = sharpeMoments(returnsOf(runCell(arm, selectionResult)))!;
  return [arm, deflatedSharpeRatio({ familyDailySharpes: family.map((row) => row['dailySharpe'] as number | null), candidateMoments: moments, trials: arm === 'R2' ? 81 : 9 })];
}));
const allSharpes = parameterResults.map((row) => row['dailySharpe'] as number | null);
const omnibusMoments = sharpeMoments(returnsOf(runCell('R2', selectionFor('R2', 4, 3.5))))!;
const omnibusDsr = deflatedSharpeRatio({ familyDailySharpes: allSharpes, candidateMoments: omnibusMoments, trials: 99 });

const unavailableFor = (pct: number): Set<string> => {
  const identities = replay.classificationRows.map((row) => `${row.decisionAt}|${row.symbol}`).sort((left, right) => sha(left).localeCompare(sha(right)));
  return new Set(identities.slice(0, Math.ceil(identities.length * pct / 100)));
};
const stressResults: Array<Record<string, unknown>> = [];
for (const identity of stressDenominator.identities) {
  const dimension = String(identity.parameters!['dimension']); const value = identity.parameters!['value'];
  let selectionResult = selectionFor(identity.arm, 4, 3.5); const options: { capitalCny?: number; slippageBps?: number; executionDelayDays?: number; costMultiplier?: number } = {};
  if (dimension === 'slippageBps') options.slippageBps = Number(value);
  else if (dimension === 'capitalCny') options.capitalCny = Number(value);
  else if (dimension === 'executionDelayDays') options.executionDelayDays = Number(value);
  else if (dimension === 'costMultiplier') options.costMultiplier = value === '2x' ? 2 : 1;
  else if (dimension === 'missingnessPct') selectionResult = selectionFor(identity.arm, 4, 3.5, { unavailableIdentities: unavailableFor(Number(value)) });
  else if (dimension === 'delayedDataDays') selectionResult = selectionFor(identity.arm, 4, 3.5, { availabilityDelayDays: Number(value) });
  const cell = runCell(identity.arm, selectionResult, options);
  stressResults.push({ identity: identity.identity, arm: identity.arm, status: 'computed', parameters: identity.parameters, selectionIdentity: selectionResult.contentIdentity, selectedIdentityCount: selectionResult.selectedIdentityCount, result: compact(cell) });
}

const centerSelections = new Map<StudyArm, ReturnType<typeof buildCounterfactualSelection>>();
const centerCells = new Map<StudyArm, P4ReplayCellResult>();
for (const arm of ['R0', 'R1', 'R2'] as const) { const selectionResult = selectionFor(arm, 4, 3.5); centerSelections.set(arm, selectionResult); centerCells.set(arm, runCell(arm, selectionResult)); }
const selectedUnion = [...new Set([...centerSelections.values()].flatMap((value) => [...value.selection.values()].flatMap((rows) => rows.map((row) => row.symbol))))].sort();
const industryUnion = [...new Set([...centerSelections.values()].flatMap((value) => [...value.selection.values()].flatMap((rows) => rows.map((row) => row.industryCode).filter(Boolean))))].sort();
const structureResults: Array<Record<string, unknown>> = [];
for (const arm of ['R0', 'R1', 'R2'] as const) {
  for (const symbol of selectedUnion) { const selectionResult = selectionFor(arm, 4, 3.5, { excludedSymbols: new Set([symbol]) }); structureResults.push({ identity: `leave_one_out|${arm}|${symbol}`, status: 'computed', result: compact(runCell(arm, selectionResult)) }); }
  const largest = centerCells.get(arm)!.concentration?.largestPositiveKey?.split('|')[0] ?? null;
  if (largest) { const selectionResult = selectionFor(arm, 4, 3.5, { excludedSymbols: new Set([largest]) }); structureResults.push({ identity: `largest_contributor_removal|${arm}|${largest}`, status: 'computed', postHocDiagnostic: true, result: compact(runCell(arm, selectionResult)) }); }
  for (const code of industryUnion) { const selectionResult = selectionFor(arm, 4, 3.5, { excludedIndustries: new Set([code]) }); structureResults.push({ identity: `industry_exclusion|${arm}|${code}`, status: 'computed', result: compact(runCell(arm, selectionResult)) }); }
  for (const fieldId of ['E09', 'E10']) for (let quartile = 0; quartile < 4; quartile += 1) {
    const keep = new Set<string>();
    const byDate = new Map<string, ReplayClassification[]>(); for (const row of replay.classificationRows) byDate.set(row.decisionAt, [...(byDate.get(row.decisionAt) ?? []), row]);
    for (const [decisionAt, records] of byDate) { const ranked = records.map((row) => ({ row, value: row.evaluations.find((item) => item.identity.fieldId === fieldId)?.value })).filter((item): item is { row: ReplayClassification; value: number } => typeof item.value === 'number' && Number.isFinite(item.value)).sort((left, right) => left.value - right.value || left.row.symbol.localeCompare(right.row.symbol)); const from = Math.floor(ranked.length * quartile / 4); const to = Math.floor(ranked.length * (quartile + 1) / 4); for (const item of ranked.slice(from, to)) keep.add(`${decisionAt}|${item.row.symbol}`); }
    const selectionResult = selectionFor(arm, 4, 3.5, { excludeIdentity: (record) => !keep.has(`${record.decisionAt}|${record.symbol}`) });
    structureResults.push({ identity: `${fieldId === 'E09' ? 'liquidity' : 'size'}_quartile|${arm}|Q${quartile + 1}`, status: 'computed', result: compact(runCell(arm, selectionResult)) });
  }
}

const performance = (['R0', 'R1', 'R2'] as const).map((arm) => ({ arm, center: compact(centerCells.get(arm)!), uncertainty: fullWindowUncertainty(asLedgerRows(centerCells.get(arm)!)), exposure: exposureDiagnostics(asLedgerRows(centerCells.get(arm)!), b0.rows.map((row) => ({ date: row.tradeDate, value: row.close }))) }));
const summary = Object.fromEntries((['R0', 'R1', 'R2'] as const).map((arm) => { const rows = windowResults.filter((row) => row.arm === arm); return [arm, { totalReturn: summarizeWindowMetric(rows, (row) => row.metrics?.totalReturn ?? null), sharpe: summarizeWindowMetric(rows, (row) => row.metrics?.sharpe ?? null), maxDrawdown: summarizeWindowMetric(rows, (row) => row.metrics?.maxDrawdown ?? null) }]; }));
const paired = [pairedWindowDeltas(windowResults.filter((row) => row.arm === 'R1'), windowResults.filter((row) => row.arm === 'R0'), 'R1_minus_R0'), pairedWindowDeltas(windowResults.filter((row) => row.arm === 'R2'), windowResults.filter((row) => row.arm === 'R1'), 'R2_minus_R1')];
const b0Research: DatedValue[] = b0.rows.filter((row) => calendar.includes(row.tradeDate)).map((row) => ({ date: row.tradeDate, value: row.close }));
const b1Research: DatedValue[] = b1.rows.filter((row) => calendar.includes(row.tradeDate)).map((row) => ({ date: row.tradeDate, value: row.close }));
const regimes = classifyRegimes(b0Research);
const regimeResults = (['R0', 'R1', 'R2'] as const).map((arm) => regimePerformance({ arm, rows: asLedgerRows(centerCells.get(arm)!), regimes, b0: b0Research, b1: b1Research }));
const release = freezeStrategyRelease({ strategyType: 'dividend_low_vol_stock_v3', version: '3.0.0-research', protocolHash: '5b9e690c63b5972097401f0ee2c16c9f5af9e114188015a776e824a57f6ad9bd', researchContractHash: 'd2ac07a186d4c9cf11ae1306f7fc909f9a2296f099835bb88e0c39f99bd2090e', inputTreeDigest: 'ebcf4c07adbb7eeacead38bffdd014aa2f8052b4f8c55911e77a3728d47c2e46', bundle: { riskFreePolicy: STAGE7B_RISK_FREE_POLICY, center: { ttmDividendYieldPct: 4, average3yDividendYieldPct: 3.5, corePct: 70, satelliteSell: 0.55 }, parameterResearchIsDiagnosticOnly: true } });

writeJson(join(out, 'study.json'), { schemaVersion: STAGE7B_CONTRACT_VERSION, studyId: runId, artifactGeneration: 'generation-0002', parentArtifactHash, status: 'completed', promotionDecision: 'not_permitted_from_diagnostic_research' });
writeJson(join(out, 'strategy-release.json'), release);
writeJson(join(out, 'input-snapshot.json'), { stage7a: { runId: 'DLV3-STAGE7A-R1-CODEX-20261027T090841Z', treeDigest: '7854d56aabe2b857856ab6af21ed3fae820751dceacdff4440bab4c84f6a52df' }, stage7a1: { runId: 'DLV3-STAGE7A1-CODEX-20261027T112056Z', sealSha256: 'ebcf4c07adbb7eeacead38bffdd014aa2f8052b4f8c55911e77a3728d47c2e46' }, gate6: { runId: 'P4-RUN-G6-CODEX-20261026T080500Z', payloadTreeDigest: '35ff4380dc95dcd9eca89ab6e055bd44c345cb3b6ff5c547e2feb9c11fd90018' }, openTrace: [...stage7.trace(), ...stage7a1.trace(), ...gate6.trace()] });
writeJson(join(out, 'data-coverage.json'), { calendarDays: calendar.length, rawOhlcSymbols: bars.size, cashflowRows: cashflow.rows.length, usableCashflowRows: cashflow.rows.filter((row) => row.usable).length, dividendActions: lineage.rows.length, linkedDividendActions: lineage.rows.filter((row) => row.status === 'linked').length, replayIdentities: replay.classificationRows.length, parameterCells: parameterResults.length, stressCells: stressResults.length, structureCells: structureResults.length, counters: { stage7a: stage7.counters(), stage7a1: stage7a1.counters(), gate6: gate6.counters() }, holdoutReads: stage7.counters().holdoutReads + stage7a1.counters().holdoutReads + gate6.counters().holdoutReads });
writeJson(join(out, 'variants.json'), { centerReleaseAuditHash: release.auditHash, parameters: parameterResults.map((row) => ({ identity: row['identity'], status: row['status'], parameters: row['parameters'] })), stress: stressResults.map((row) => ({ identity: row['identity'], status: row['status'], parameters: row['parameters'] })) });
writeFileSync(join(out, 'daily-equity.csv'), ['date,R0,R1,R2', ...calendar.map((date, index) => [date, ...(['R0', 'R1', 'R2'] as const).map((arm) => centerCells.get(arm)!.dailyLedger[index]?.['totalEquityFen'] ?? '')].join(','))].join('\n') + '\n');
writeJson(join(out, 'performance.json'), performance);
writeJson(join(out, 'rolling-metrics.json'), { allResults: windowResults, rolling: windowResults.filter((row) => row.family === 'rolling'), calendar: windowResults.filter((row) => row.family === 'calendar'), summary });
writeJson(join(out, 'start-date-sensitivity.json'), { weekly: windowResults.filter((row) => row.family === 'weekly'), boundary: windowResults.filter((row) => row.family === 'boundary_shift') });
writeJson(join(out, 'parameter-neighborhood.json'), { status: 'computed', denominator: parameterDenominator, results: parameterResults, dsr: { family: familyDsr, omnibus: omnibusDsr } });
writeJson(join(out, 'regime-stability.json'), { status: 'computed', rule: 'B0 126d return and 60d volatility against lagged expanding median', dailyLabels: regimes, arms: regimeResults });
writeJson(join(out, 'execution-stress.json'), { status: 'computed', denominator: stressDenominator, results: stressResults });
writeJson(join(out, 'concentration-and-attribution.json'), { status: 'computed', pairedWindowDeltas: paired, pairedFullWindowBootstrap: { R1_minus_R0: pairedFullWindowUncertainty(asLedgerRows(centerCells.get('R1')!), asLedgerRows(centerCells.get('R0')!)), R2_minus_R1: pairedFullWindowUncertainty(asLedgerRows(centerCells.get('R2')!), asLedgerRows(centerCells.get('R1')!)) }, structures: structureResults });
writeJson(join(out, 'failed-windows.json'), { failed: windowResults.filter((row) => row.status !== 'computed'), parameterFailed: parameterResults.filter((row) => row['status'] !== 'computed'), stressFailed: stressResults.filter((row) => row['status'] !== 'computed') });
writeJson(join(out, 'narrative.json'), { status: 'complete', disclosures: ['Sharpe does not imply high absolute return', 'cash can reduce volatility and inflate Sharpe', 'R2 satellite effects are separated from selection and shared execution facts', 'overlapping windows, start-date dependence, survivorship and multiple testing remain disclosed', 'historical research is not a promise or trading advice'], promotion: 'parameter and robustness results are diagnostic and cannot rewrite the frozen center release' });
writeJson(join(root, 'STATUS.json'), { schemaVersion: 'dlv3.stage7b-status.v2', runId, attempt: 'C0', artifactGeneration: 'generation-0002', parentArtifactHash, status: 'DLV3_STAGE7_GATE7_CANDIDATE_AWAITING_CODEX', complete: true, holdoutReads: 0, performanceRuns: cellCache.size, parameterCells: parameterResults.length, stressCells: stressResults.length, structureCells: structureResults.length });
process.stdout.write(`${JSON.stringify({ runId, status: 'candidate', artifactGeneration: 'generation-0002', calendarDays: calendar.length, timeWindows: windowResults.length, parameterCells: parameterResults.length, stressCells: stressResults.length, structureCells: structureResults.length, replayCells: cellCache.size, holdoutReads: 0 })}\n`);
