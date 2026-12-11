import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { basename, resolve } from 'node:path';

import { MaintenanceError } from '../../research/dividend-low-vol-stock-v3/maintenance/index.js';
import { validateLong25ReplayArtifact } from '../../research/dividend-low-vol-stock-v3/long25-replay/artifact-validator.js';
import { simulateOverlay, type CorporateAction, type DailyRecord, type SimulationInput } from '../../research/dividend-low-vol-stock-v3/tail-risk/engine.js';
import type { TargetSnapshot } from '../../research/dividend-low-vol-stock-v3/tail-risk/contracts.js';

const RESULT_SHA256 = 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c';
const MANIFEST_SHA256 = '0e482a6d633df45a459d7d647f0f7e9fd8662b67bad0922ba580a729bddb5cc3';
const ACTION_SHA256 = '4e0772d3bac063ac5b318eecbcc5edc23da4229a9d709a834bcf0ca31b0e0f73';
const LONG25_READINESS_SHA256 = '2f548ae5889725dab2f0187ebdc3e3d268b93d7ff961c5b4dbc5462a56c1ee1e';
const LONG25_REPLAY_SHA256 = 'ff821d5e4bca15f2cbfc950e0263976554e8094e9e7f771c27aaae234472b3c4';
const WINDOW_FROM = '2021-10-08';
const WINDOW_TO = '2024-09-30';
const ARMS = ['U0', 'U1', 'U2', 'U3'] as const;
type Arm = typeof ARMS[number];

type ResultRecord = DailyRecord;
type Summary = {
  metrics: { totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpe: number; sortino: number; maxDrawdown: number; calmar: number };
  averageEquityExposure: number;
  annualizedTurnover: number;
  transactionCost: number;
  dividends: number;
  stockActionValue: number;
  pricePnl: number;
};
type FrozenResult = {
  schemaVersion: string;
  status: string;
  targetSurfaces: Record<Arm, TargetSnapshot[]>;
  mainRecords: Record<Arm, ResultRecord[]>;
  mainSummaries: Record<Arm, Summary>;
  startSensitivity: Record<Arm, Record<string, { heatmap: Array<{ startDate: string; anchor: string; annualizedReturn: number; sharpe: number; maxDrawdown: number }> }>>;
  technicalStates: Array<{ date: string; multiplier: number; applied: string; reason: string }>;
  cases: Array<{ case: Record<string, unknown>; terminal: string; metrics?: Record<string, number | null> }>;
  gates: Record<Arm, Array<{ id: number; pass: boolean; observed: unknown }>>;
};
type Manifest = { domains: Array<{ domain: string; partitions: Array<{ partitionKey: string; path: string; sha256: string; state: string; minDate: string; maxDate: string }> }> };
type InstrumentMetadata = {
  symbol: string;
  name: string;
  industries: Array<{ changeDate: string; industryCode: string; industryName: string; standardCode: string }>;
};
type Long25Readiness = {
  status: 'ADAPTER_IMPLEMENTATION_PENDING' | 'READY';
  officialPhysicalCoverage: { from: string; through: string };
  requestedReplayCoverage: { from: string; through: string };
  frozenBreakerSemanticAudit: { expectedAnnualPartitions: number; directRatioUsablePartitions: number; directRatioCoverage: number; sameProviderDerivedCandidatePartitions: number; sameProviderDerivedCandidateCoverage: number; globalCoverageThreshold: null; missingBehavior: string };
  blockers: Array<{ code: string; required: string; observed: string; effect: string }>;
  appendix: { from: string; through: string; status: string; promotionEligible: false };
};
type Long25Replay = {
  status: string;
  window: { requestedFrom: string; replayFrom: string; replayThrough: string; excludedPrefix: Record<string, unknown>; exposedDiagnosticWindow: string; sealedCurrentWindow: string; currentWindowPending: string };
  frozenStrategy: { arm: string; overlay: string; costBps: number; parameterSearches: number; futureFactsUsed: number };
  denominators: { tradingDays: number; targets: number; startCases: number; earlyBreakerCoverage: Record<string, number> };
  targetSurface: TargetSnapshot[];
  inputSurface: { calendar: string[]; closes: Record<string, Record<string, number>>; b1Close: Record<string, number>; actions: CorporateAction[]; verifiedTradeState: Record<string, boolean> };
  full: { records: ResultRecord[]; transactionCost: number; dividendCash: number; stockActionValue: number; pricePnl: number; conservationResidual: number; endingValue: number; summary: { totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpeZeroRate: number | null; maxDrawdown: number; averageEquityExposure: number }; annualResults: Array<{ year: string; return: number }>; riskSeries: Array<{ date: string; drawdown: number; recoveryTradingDays: number; rollingAnnualizedReturn: number | null }>; returnBlocks: Record<'61' | '122', Array<{ from: string; to: string; tradingDays: number; return: number }>>; grossContributions: Array<{ symbol: string; grossContribution: number; priceContribution: number; dividendContribution: number; stockActionContribution: number }> };
  starts: Array<{ startDate: string; endDate: string; tradingDays: number; startingValue: number; endingValue: number; totalReturn: number; annualizedReturn: number; maxConservationResidual: number }>;
  holdingPeriodStarts: Array<{ startDate: string; endDate: string; holdingDays: 126 | 252 | 504; totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpeZeroRate: number | null; maxDrawdown: number; endingValue: number; conservationResidual: number }>;
};
type Loaded = {
  result: FrozenResult;
  input: SimulationInput;
  closes: Map<string, Map<string, number>>;
  instrumentMetadata: Map<string, InstrumentMetadata>;
  long25Readiness: Long25Readiness;
  long25Replay: Long25Replay;
  longInput: SimulationInput;
  sourceIdentity: Record<string, string>;
};

const sha256 = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const requiredUser = (value: string): string => {
  const userId = value.trim();
  if (!userId) throw new MaintenanceError('MAINTENANCE_USER_SCOPE_REQUIRED', 'userId is required');
  return userId;
};
const returnMetrics = (values: number[]): { totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpe: number } => {
  let wealth = 1;
  for (const value of values) wealth *= 1 + value;
  const mean = values.reduce((sum, value) => sum + value, 0) / Math.max(1, values.length);
  const variance = values.length > 1 ? values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (values.length - 1) : 0;
  const volatility = Math.sqrt(variance) * Math.sqrt(252);
  return { totalReturn: wealth - 1, annualizedReturn: wealth ** (252 / Math.max(1, values.length)) - 1, annualizedVolatility: volatility, sharpe: volatility > 0 ? mean * 252 / volatility : 0 };
};
const annualReturns = (records: ResultRecord[]): Array<{ year: string; return: number }> => {
  const grouped = new Map<string, number[]>();
  for (const row of records) grouped.set(row.date.slice(0, 4), [...(grouped.get(row.date.slice(0, 4)) ?? []), row.dailyReturn]);
  return [...grouped].map(([year, returns]) => ({ year, return: returnMetrics(returns).totalReturn }));
};
const riskSeries = (records: ResultRecord[]): Array<{ date: string; drawdown: number; recoveryTradingDays: number; rollingAnnualizedReturn: number | null }> => {
  let runningPeak = Number.NEGATIVE_INFINITY;
  let recoveryTradingDays = 0;
  return records.map((row, index) => {
    if (row.value >= runningPeak) {
      runningPeak = row.value;
      recoveryTradingDays = 0;
    } else recoveryTradingDays += 1;
    const window = records.slice(Math.max(0, index - 251), index + 1);
    const rollingAnnualizedReturn = window.length === 252 ? returnMetrics(window.map((item) => item.dailyReturn)).annualizedReturn : null;
    return { date: row.date, drawdown: row.value / runningPeak - 1, recoveryTradingDays, rollingAnnualizedReturn };
  });
};
const blockReturns = (records: ResultRecord[], blockSize: 61 | 122): Array<{ from: string; to: string; tradingDays: number; return: number }> => {
  const output: Array<{ from: string; to: string; tradingDays: number; return: number }> = [];
  for (let index = 0; index < records.length; index += blockSize) {
    const block = records.slice(index, index + blockSize);
    if (block.length) output.push({ from: block[0]!.date, to: block.at(-1)!.date, tradingDays: block.length, return: returnMetrics(block.map((row) => row.dailyReturn)).totalReturn });
  }
  return output;
};

export class DividendLowVolV3BacktestDashboardService {
  private loaded: Loaded | undefined;

  constructor(private readonly workspaceRoot: string) {}

  private readPinned<T>(path: string, expectedSha256: string, code: string): T {
    const bytes = readFileSync(path);
    if (sha256(bytes) !== expectedSha256) throw new MaintenanceError(code, `sealed source hash drift: ${basename(path)}`);
    return JSON.parse(bytes.toString('utf8')) as T;
  }

  private load(): Loaded {
    if (this.loaded) return this.loaded;
    const resultPath = resolve(this.workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json');
    const manifestPath = resolve(this.workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE/manifest.json');
    const actionPath = resolve(this.workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE12-R1-CODEX-20261028T223000Z/bounded-actions-v2/payload.json');
    const long25ReadinessPath = resolve(this.workspaceRoot, 'backend/data/research/dividend-low-vol-stock-v3/long25/u2-replay-readiness.json');
    const long25ReplayPath = resolve(this.workspaceRoot, 'backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/u2-multistart-2006-2026.json');
    const result = this.readPinned<FrozenResult>(resultPath, RESULT_SHA256, 'DLV3_BACKTEST_RESULT_HASH_DRIFT');
    const manifest = this.readPinned<Manifest>(manifestPath, MANIFEST_SHA256, 'DLV3_BACKTEST_MANIFEST_HASH_DRIFT');
    const actionPayload = this.readPinned<{ ceiling: string; rows: CorporateAction[] }>(actionPath, ACTION_SHA256, 'DLV3_BACKTEST_ACTION_HASH_DRIFT');
    const long25Readiness = this.readPinned<Long25Readiness>(long25ReadinessPath, LONG25_READINESS_SHA256, 'DLV3_BACKTEST_LONG25_READINESS_HASH_DRIFT');
    const long25Replay = this.readPinned<Long25Replay>(long25ReplayPath, LONG25_REPLAY_SHA256, 'DLV3_BACKTEST_LONG25_REPLAY_HASH_DRIFT');
    validateLong25ReplayArtifact(long25Replay);
    const longInput: SimulationInput = {
      calendar: long25Replay.inputSurface.calendar,
      closes: new Map(Object.entries(long25Replay.inputSurface.closes).map(([symbol, rows]) => [symbol, new Map(Object.entries(rows))])),
      b1Close: new Map(Object.entries(long25Replay.inputSurface.b1Close)),
      targets: long25Replay.targetSurface,
      actions: long25Replay.inputSurface.actions,
      verifiedTradeState: new Map(Object.entries(long25Replay.inputSurface.verifiedTradeState)),
    };
    if (actionPayload.ceiling !== WINDOW_TO) throw new MaintenanceError('DLV3_BACKTEST_ACTION_BOUNDARY', 'corporate actions exceed the frozen research boundary');
    if (Object.keys(result.mainRecords).sort().join(',') !== [...ARMS].sort().join(',')) throw new MaintenanceError('DLV3_BACKTEST_ARM_SET', 'frozen result arm set is not exact');
    const calendar = result.mainRecords.U2.map((row) => row.date);
    if (calendar[0] !== WINDOW_FROM || calendar.at(-1) !== WINDOW_TO || new Set(calendar).size !== calendar.length) throw new MaintenanceError('DLV3_BACKTEST_CALENDAR', 'frozen calendar is invalid');
    const symbols = new Set([
      ...ARMS.flatMap((arm) => result.targetSurfaces[arm].flatMap((target) => target.allocations.map((row) => row.symbol))),
      ...Object.keys(long25Replay.inputSurface.closes),
    ]);
    const instrumentMetadata = new Map<string, InstrumentMetadata>();
    const masterParts = manifest.domains.find((row) => row.domain === 'security_master')?.partitions ?? [];
    const industryParts = manifest.domains.find((row) => row.domain === 'industry')?.partitions ?? [];
    for (const symbol of symbols) {
      const masterPart = masterParts.find((row) => row.partitionKey === `security_master|${symbol}`);
      const industryPart = industryParts.find((row) => row.partitionKey === `industry|${symbol}`);
      const master = masterPart ? this.readPinned<{ rows: Array<{ code_name?: string }> }>(resolve(this.workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE', masterPart.path), masterPart.sha256, 'DLV3_BACKTEST_MASTER_HASH_DRIFT') : { rows: [] };
      const industry = industryPart ? this.readPinned<{ rows: Array<{ changeDate: string; industryCode: string; level1Name?: string; level2Name?: string; classificationStandardCode?: string }> }>(resolve(this.workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE', industryPart.path), industryPart.sha256, 'DLV3_BACKTEST_INDUSTRY_HASH_DRIFT') : { rows: [] };
      instrumentMetadata.set(symbol, {
        symbol,
        name: master.rows[0]?.code_name || '名称待核验',
        industries: industry.rows.map((row) => ({ changeDate: row.changeDate, industryCode: row.industryCode, industryName: row.level1Name || row.level2Name || '行业待核验', standardCode: row.classificationStandardCode || '' })).sort((a, b) => a.changeDate.localeCompare(b.changeDate)),
      });
    }
    const closes = new Map<string, Map<string, number>>();
    const verifiedTradeState = new Map<string, boolean>();
    const rawParts = manifest.domains.find((row) => row.domain === 'raw_ohlc')?.partitions ?? [];
    for (const part of rawParts.filter((row) => row.state === 'valid' && symbols.has(row.partitionKey.split('|')[1] ?? '') && row.maxDate >= WINDOW_FROM && row.minDate <= WINDOW_TO)) {
      const symbol = part.partitionKey.split('|')[1]!;
      const payload = this.readPinned<{ rows: Array<Record<string, unknown>> }>(resolve(this.workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE', part.path), part.sha256, 'DLV3_BACKTEST_PRICE_HASH_DRIFT');
      const series = closes.get(symbol) ?? new Map<string, number>();
      for (const row of payload.rows) {
        const date = String(row['date']);
        const close = Number(row['close']);
        if (date >= WINDOW_FROM && date <= WINDOW_TO && Number.isFinite(close) && close > 0) {
          series.set(date, close);
          verifiedTradeState.set(`${symbol}|${date}`, true);
        }
      }
      closes.set(symbol, series);
    }
    for (const symbol of symbols) if (!closes.has(symbol)) throw new MaintenanceError('DLV3_BACKTEST_PRICE_MISSING', `missing sealed close series: ${symbol}`);
    const benchmarkPart = manifest.domains.find((row) => row.domain === 'benchmark')?.partitions.find((row) => row.partitionKey === 'benchmark|H20269');
    if (!benchmarkPart) throw new MaintenanceError('DLV3_BACKTEST_B1_MISSING', 'B1 partition is missing');
    const benchmark = this.readPinned<{ rows: Array<{ tradeDate: string; close: number }> }>(resolve(this.workspaceRoot, 'backend/data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE', benchmarkPart.path), benchmarkPart.sha256, 'DLV3_BACKTEST_B1_HASH_DRIFT');
    const b1Close = new Map(benchmark.rows.filter((row) => row.tradeDate >= WINDOW_FROM && row.tradeDate <= WINDOW_TO).map((row) => [row.tradeDate, Number(row.close)]));
    if (calendar.some((date) => !b1Close.has(date))) throw new MaintenanceError('DLV3_BACKTEST_B1_ALIGNMENT', 'B1 does not cover the frozen calendar');
    const actions = actionPayload.rows.filter((row) => row.exDate >= WINDOW_FROM && row.exDate <= WINDOW_TO && symbols.has(row.symbol));
    this.loaded = {
      result,
      input: { calendar, closes, b1Close, targets: result.targetSurfaces.U2, actions, verifiedTradeState },
      closes,
      instrumentMetadata,
      long25Readiness,
      long25Replay,
      longInput,
      sourceIdentity: { resultSha256: RESULT_SHA256, manifestSha256: MANIFEST_SHA256, actionSha256: ACTION_SHA256, long25ReadinessSha256: LONG25_READINESS_SHA256, long25ReplaySha256: LONG25_REPLAY_SHA256 },
    };
    return this.loaded;
  }

  private metadataAt(loaded: Loaded, symbol: string, date: string, industryCode?: string): { name: string; industryCode: string; industryName: string } {
    const metadata = loaded.instrumentMetadata.get(symbol);
    const visible = metadata?.industries.filter((row) => row.changeDate <= date) ?? [];
    const matched = [...visible].reverse().find((row) => row.industryCode === industryCode)
      ?? [...visible].reverse().find((row) => row.standardCode === '008003')
      ?? visible.at(-1);
    return { name: metadata?.name || '名称待核验', industryCode: industryCode || matched?.industryCode || 'UNKNOWN', industryName: matched?.industryName || '行业待核验' };
  }

  private instrumentStats(closes: Map<string, Map<string, number>>, calendar: string[]): Array<Record<string, unknown>> {
    return [...closes].map(([symbol, byDate]) => {
      const rows = calendar.flatMap((date) => byDate.has(date) ? [{ date, close: byDate.get(date)! }] : []);
      const returns = rows.slice(1).map((row, index) => row.close / rows[index]!.close - 1);
      return { symbol, ...returnMetrics(returns), points: rows.map((row) => ({ date: row.date, normalized: row.close / rows[0]!.close * 100 })) };
    }).sort((a, b) => String(a['symbol']).localeCompare(String(b['symbol'])));
  }

  private contributions(records: ResultRecord[], input: SimulationInput): Array<{ symbol: string; grossContribution: number; priceContribution: number; dividendContribution: number; stockActionContribution: number }> {
    const totals = new Map<string, { price: number; dividend: number; stock: number }>();
    const actions = new Map(input.actions.map((row) => [`${row.symbol}|${row.exDate}`, row]));
    for (let index = 1; index < records.length; index += 1) {
      const prior = records[index - 1]!;
      const current = records[index]!;
      for (const holding of prior.holdings) {
        const priorClose = input.closes.get(holding.symbol)?.get(prior.date);
        const currentClose = input.closes.get(holding.symbol)?.get(current.date);
        if (!priorClose || !currentClose) continue;
        const units = holding.value / priorClose;
        const action = actions.get(`${holding.symbol}|${current.date}`);
        const row = totals.get(holding.symbol) ?? { price: 0, dividend: 0, stock: 0 };
        row.price += units * (currentClose - priorClose);
        if (action) {
          row.dividend += units * action.cashDividendPerShare;
          row.stock += units * (action.stockDividendPerShare + action.reserveToStockPerShare) * currentClose;
        }
        totals.set(holding.symbol, row);
      }
    }
    return [...totals].map(([symbol, value]) => ({ symbol, grossContribution: value.price + value.dividend + value.stock, priceContribution: value.price, dividendContribution: value.dividend, stockActionContribution: value.stock })).sort((a, b) => Math.abs(b.grossContribution) - Math.abs(a.grossContribution));
  }

  getDashboard(userIdInput: string): Record<string, unknown> {
    const userId = requiredUser(userIdInput);
    const loaded = this.load();
    const instruments = this.instrumentStats(loaded.longInput.closes, loaded.longInput.calendar);
    const strategies = ARMS.map((arm) => {
      const records = loaded.result.mainRecords[arm];
      const summary = loaded.result.mainSummaries[arm];
      const symbols = [...new Set(records.flatMap((row) => row.holdings.map((holding) => holding.symbol)))].sort();
      return {
        arm,
        label: arm === 'U0' ? 'U0 原始目标' : arm === 'U1' ? 'U1 股息断路器' : arm === 'U2' ? 'U2 冻结研究基线' : 'U3 技术状态对照',
        role: arm === 'U2' ? 'research_baseline' : 'mechanism_comparator',
        summary,
        passedGates: loaded.result.gates[arm].filter((gate) => gate.pass).length,
        totalGates: loaded.result.gates[arm].length,
        symbols,
        curve: records.map((row) => ({ date: row.date, value: row.value, cumulativeReturn: row.value / records[0]!.value - 1, equityExposure: row.equityExposure, cashExposure: row.cashExposure, turnover: row.oneWayTurnover })),
        riskSeries: riskSeries(records),
        returnBlocks: { 61: blockReturns(records, 61), 122: blockReturns(records, 122) },
        annualReturns: annualReturns(records),
        grossContributions: this.contributions(records, loaded.input),
      };
    });
    const longRecords = loaded.long25Replay.full.records;
    const longMetrics = returnMetrics(longRecords.map((row) => row.dailyReturn));
    const longNegative = longRecords.map((row) => Math.min(0, row.dailyReturn));
    const longDownsideDeviation = Math.sqrt(longNegative.reduce((sum, value) => sum + value * value, 0) / Math.max(1, longNegative.length)) * Math.sqrt(252);
    const longStrategy = {
      arm: 'U2' as const,
      label: 'U2 冻结研究基线 · 2006—2026 长历史',
      role: 'research_baseline',
      summary: {
        metrics: {
          totalReturn: longMetrics.totalReturn,
          annualizedReturn: longMetrics.annualizedReturn,
          annualizedVolatility: longMetrics.annualizedVolatility,
          sharpe: longMetrics.sharpe,
          sortino: longDownsideDeviation > 0 ? longRecords.reduce((sum, row) => sum + row.dailyReturn, 0) / longRecords.length * 252 / longDownsideDeviation : 0,
          maxDrawdown: loaded.long25Replay.full.summary.maxDrawdown,
          calmar: loaded.long25Replay.full.summary.maxDrawdown < 0 ? longMetrics.annualizedReturn / Math.abs(loaded.long25Replay.full.summary.maxDrawdown) : 0,
        },
        averageEquityExposure: loaded.long25Replay.full.summary.averageEquityExposure,
        annualizedTurnover: longRecords.reduce((sum, row) => sum + row.oneWayTurnover, 0) * 252 / longRecords.length,
        transactionCost: loaded.long25Replay.full.transactionCost,
        dividends: loaded.long25Replay.full.dividendCash,
        stockActionValue: loaded.long25Replay.full.stockActionValue,
        pricePnl: loaded.long25Replay.full.pricePnl,
      },
      passedGates: 0,
      totalGates: 0,
      symbols: [...new Set(longRecords.flatMap((row) => row.holdings.map((holding) => holding.symbol)))].sort(),
      curve: longRecords.map((row) => ({ date: row.date, value: row.value, cumulativeReturn: row.value / 30_000_000 - 1, equityExposure: row.equityExposure, cashExposure: row.cashExposure, turnover: row.oneWayTurnover })),
      riskSeries: loaded.long25Replay.full.riskSeries,
      returnBlocks: loaded.long25Replay.full.returnBlocks,
      annualReturns: loaded.long25Replay.full.annualResults,
      grossContributions: loaded.long25Replay.full.grossContributions,
    };
    const rollingDistributions = ARMS.flatMap((arm) => loaded.result.cases.filter((row) => row.case['type'] === 'independentStart' && row.case['arm'] === arm && row.terminal === 'evaluated').map((row) => ({ arm, horizon: Number(row.case['horizon']), startDate: String(row.case['startDate']), annualizedReturn: row.metrics?.['annualizedReturn'] ?? null, sharpe: row.metrics?.['sharpe'] ?? null, maxDrawdown: row.metrics?.['maxDrawdown'] ?? null })));
    const entryHeatmap = ARMS.flatMap((arm) => Object.entries(loaded.result.startSensitivity[arm]).flatMap(([horizon, value]) => value.heatmap.map((row) => ({ arm, horizon: Number(horizon), ...row }))));
    return {
      schemaVersion: 'dlv3.u2-backtest-dashboard.v1',
      userId,
      status: 'research_evidence_only',
      sourceIdentity: loaded.sourceIdentity,
      scope: { from: WINDOW_FROM, to: WINDOW_TO, tradingDays: loaded.input.calendar.length, factMaximumDate: WINDOW_TO, holdoutReads: 0, startingCapitalCny: 30_000_000 },
      process: [
        { step: 1, title: '冻结输入与身份', detail: '校验 Stage 14、Gate 7A 与公司行动 SHA-256，先绑定分母再读值。' },
        { step: 2, title: 'PIT 目标与交易状态', detail: '仅使用决策时可见目标、未复权收盘、交易状态和物理有界公司行动。' },
        { step: 3, title: '逐日起点重放', detail: '指定起点从现金重新建仓；费用、现金、权益和仓位逐日守恒。' },
        { step: 4, title: '稳定性与归因', detail: '同时审阅起点、持有期、年度、风险收益及逐标的毛贡献。' },
      ],
      conclusion: { baseline: 'U2', productionEligible: false, text: 'U2 是冻结研究基线；收益和风险表现可研究，但尚未获得生产或资金授权。' },
      strategies,
      entryHeatmap,
      rollingDistributions,
      instrumentRiskReturn: instruments.map(({ points: _points, ...row }) => row),
      instrumentMetadata: [...loaded.instrumentMetadata.values()].map((row) => ({ ...this.metadataAt(loaded, row.symbol, WINDOW_TO), symbol: row.symbol })),
      longHorizon: {
        requestedFrom: '2001-01-01', requestedTo: '2026-10-30', status: 'ready',
        availableCompleteFrom: loaded.long25Replay.window.replayFrom, availableCompleteTo: loaded.long25Replay.window.replayThrough,
        physicalStatus: 'official_core_verified',
        physicalFrom: loaded.long25Readiness.officialPhysicalCoverage.from,
        physicalThrough: loaded.long25Readiness.officialPhysicalCoverage.through,
        replayStatus: 'ready',
        blockerCode: null,
        cashflowCoverage: loaded.long25Readiness.frozenBreakerSemanticAudit.directRatioCoverage,
        cashflowDerivedCandidateCoverage: loaded.long25Readiness.frozenBreakerSemanticAudit.sameProviderDerivedCandidateCoverage,
        appendix: loaded.long25Readiness.appendix,
        currentDelta: { from: '2026-10-29', through: '2026-10-30', status: 'pending_non_severe_delta' },
        verifiedReplay: {
          from: loaded.long25Replay.window.replayFrom,
          through: loaded.long25Replay.window.replayThrough,
          excludedPrefix: loaded.long25Replay.window.excludedPrefix,
          exposedDiagnosticWindow: loaded.long25Replay.window.exposedDiagnosticWindow,
          sealedCurrentWindow: loaded.long25Replay.window.sealedCurrentWindow,
          pendingCurrentDelta: loaded.long25Replay.window.currentWindowPending,
          strategy: loaded.long25Replay.frozenStrategy,
          denominators: loaded.long25Replay.denominators,
          totalReturn: loaded.long25Replay.full.endingValue / 30_000_000 - 1,
          annualizedReturn: (loaded.long25Replay.full.endingValue / 30_000_000) ** (252 / loaded.long25Replay.full.records.length) - 1,
          averageEquityExposure: loaded.long25Replay.full.records.reduce((sum, row) => sum + row.equityExposure, 0) / loaded.long25Replay.full.records.length,
          conservationResidual: loaded.long25Replay.full.conservationResidual,
          starts: loaded.long25Replay.starts,
        },
        strategy: longStrategy,
        holdingPeriodStarts: loaded.long25Replay.holdingPeriodStarts,
        reason: 'U2 已完成 2006-11-01..2026-10-28 的单向盲视、多起始点描述性重放。2006 年前九个决策月因历史成分含尚未上市证券而排除；2025-10..2026-09 是已暴露诊断区间，不能恢复为 hold-out 或晋升证据；2026-10-29/30 保留为非严重当前增量。',
      },
      availableEntryDates: loaded.longInput.calendar,
      capabilities: { production: false, scheduler: false, mcp: false, broker: false, orders: false, capital: false },
    };
  }

  getCohort(userIdInput: string, entryDateInput: string): Record<string, unknown> {
    const userId = requiredUser(userIdInput);
    const loaded = this.load();
    const entryDate = entryDateInput.trim();
    if (!loaded.longInput.calendar.includes(entryDate)) throw new MaintenanceError('DLV3_BACKTEST_ENTRY_DATE_INVALID', 'entryDate must be a frozen long-history trading day');
    const simulation = simulateOverlay(loaded.longInput, 'T3', {
      costBps: 5,
      delayDays: 0,
      dividendHaircut: 0,
      dividendDelayDays: 0,
      startDate: entryDate,
      endDate: loaded.long25Replay.window.replayThrough,
      acquireLatestTargetAtStart: true,
    });
    const simulations = [{
      arm: 'U2' as const,
      metrics: returnMetrics(simulation.records.map((row) => row.dailyReturn)),
      riskSeries: riskSeries(simulation.records),
      records: simulation.records.map((row) => ({ ...row, holdings: row.holdings.map((holding) => ({ ...holding, ...this.metadataAt(loaded, holding.symbol, row.date, holding.industryCode) })), event: row.oneWayTurnover >= 0.02 || row.reason === 'scheduled_target' })),
    }];
    const calendar = simulation.records.map((row) => row.date);
    return { schemaVersion: 'dlv3.u2-backtest-cohort.v3', userId, entryDate, through: loaded.long25Replay.window.replayThrough, startingCapitalCny: 30_000_000, sourceIdentity: loaded.sourceIdentity, simulations, analytics: { annualReturns: annualReturns(simulation.records), returnBlocks: { 61: blockReturns(simulation.records, 61), 122: blockReturns(simulation.records, 122) }, grossContributions: this.contributions(simulation.records, loaded.longInput), instrumentRiskReturn: this.instrumentStats(loaded.longInput.closes, calendar).map(({ points: _points, ...row }) => row) } };
  }

  getInstrumentSeries(userIdInput: string, symbolInput: string): Record<string, unknown> {
    const userId = requiredUser(userIdInput);
    const loaded = this.load();
    const symbol = symbolInput.trim();
    const byDate = loaded.longInput.closes.get(symbol) ?? loaded.closes.get(symbol);
    if (!byDate) throw new MaintenanceError('DLV3_BACKTEST_SYMBOL_UNKNOWN', `symbol is outside the frozen target surface: ${symbol}`);
    const rows = loaded.longInput.calendar.flatMap((date) => byDate.has(date) ? [{ date, close: byDate.get(date)! }] : []);
    if (!rows.length) throw new MaintenanceError('DLV3_BACKTEST_SYMBOL_SERIES_EMPTY', `symbol has no frozen close series: ${symbol}`);
    return { schemaVersion: 'dlv3.u2-backtest-instrument.v1', userId, symbol, ...this.metadataAt(loaded, symbol, WINDOW_TO), sourceIdentity: loaded.sourceIdentity, points: rows.map((row) => ({ date: row.date, close: row.close, normalized: row.close / rows[0]!.close * 100 })) };
  }
}

let singleton: DividendLowVolV3BacktestDashboardService | undefined;
export function configuredDividendLowVolV3BacktestDashboardService(): DividendLowVolV3BacktestDashboardService {
  if (singleton) return singleton;
  const workspaceRoot = basename(process.cwd()) === 'backend' ? resolve(process.cwd(), '..') : process.cwd();
  singleton = new DividendLowVolV3BacktestDashboardService(workspaceRoot);
  return singleton;
}
