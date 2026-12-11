#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workspace = resolve(import.meta.dirname, '../../../..');
const backend = resolve(workspace, 'backend');
const root = resolve(backend, 'data/research/dividend-low-vol-stock-v3/long25');
const replayPath = resolve(root, 'replay-work/u2-multistart-2006-2026.json');
const earlyPath = resolve(root, 'replay-work/early-selection-2006-2017.json');
const midPath = resolve(root, 'replay-work/mid-selection-2018-2021.json');
const continuationPath = resolve(root, 'replay-work/continuation-u2-2024-2026.json');
const stage14Path = resolve(backend, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json');
const stage7ManifestPath = resolve(backend, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE7A-R1-20261027T090841Z-ACCEPTCANDIDATE/manifest.json');
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const replay = JSON.parse(readFileSync(replayPath, 'utf8')) as any;
const early = JSON.parse(readFileSync(earlyPath, 'utf8')) as any;
const continuation = JSON.parse(readFileSync(continuationPath, 'utf8')) as any;
const findings: string[] = [];
const assert = (condition: unknown, code: string): void => { if (!condition) findings.push(code); };
const closeEnough = (a: number, b: number, tolerance = 1e-8): boolean => Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) <= tolerance;

assert(replay.identities.earlyReplaySha256 === sha(readFileSync(earlyPath)), 'EARLY_SOURCE_HASH_DRIFT');
assert(replay.identities.midReplaySha256 === sha(readFileSync(midPath)), 'MID_SOURCE_HASH_DRIFT');
assert(replay.identities.stage14ResultSha256 === sha(readFileSync(stage14Path)), 'STAGE14_SOURCE_HASH_DRIFT');
assert(replay.identities.stage7ManifestSha256 === sha(readFileSync(stage7ManifestPath)), 'STAGE7_SOURCE_HASH_DRIFT');
assert(replay.identities.continuationSha256 === sha(readFileSync(continuationPath)), 'CONTINUATION_SOURCE_HASH_DRIFT');
assert(replay.frozenStrategy.parameterSearches === 0 && replay.frozenStrategy.futureFactsUsed === 0, 'BLIND_REPLAY_COUNTER_MISMATCH');
assert(replay.window.replayThrough === '2026-10-28' && replay.window.currentWindowPending === '2026-10-29..2026-10-30', 'REPLAY_WINDOW_MISMATCH');

// Independently verify the continuation source closure and every published CFO/NP
// observation. This deliberately does not import the production semantic adapter.
type SourceEntry = { path: string; sourceSha256: string };
type SemanticRow = { identity: string; symbol: string; reportPeriod: string; availableAt: string; cashflowAvailableAt: string; profitAvailableAt: string; value: number; unit: string; transformId: string; sourceIdentity: string; sourceSha256: string; raw: { netCashOperate: number; parentNetProfit: number } };
const continuationSources = continuation.sourceSurface?.entries as SourceEntry[];
const continuationSemanticRows = continuation.semanticAdapter?.rows as SemanticRow[];
assert(Array.isArray(continuationSources) && continuationSources.length === continuation.counts.sourceFiles, 'CONTINUATION_SOURCE_DENOMINATOR');
assert(Array.isArray(continuationSemanticRows) && continuationSemanticRows.length === continuation.counts.semanticRows, 'CONTINUATION_SEMANTIC_DENOMINATOR');
const sourcePaths = continuationSources.map((row) => row.path);
assert(new Set(sourcePaths).size === sourcePaths.length && JSON.stringify(sourcePaths) === JSON.stringify([...sourcePaths].sort()), 'CONTINUATION_SOURCE_EXACT_SET');
assert(continuation.sourceSurface.exactSetSha256 === sha(JSON.stringify(continuationSources)), 'CONTINUATION_SOURCE_EXACT_SET_HASH');
const sourceHashes = new Set<string>();
const physicalFundamentals = new Map<string, { entry: SourceEntry; value: any }>();
for (const row of continuationSources) {
  assert(!row.path.startsWith('/') && !row.path.includes('..'), `CONTINUATION_SOURCE_PATH:${row.path}`);
  const absolute = resolve(workspace, row.path);
  const actual = sha(readFileSync(absolute));
  assert(actual === row.sourceSha256, `CONTINUATION_SOURCE_FILE_HASH:${row.path}`);
  sourceHashes.add(actual);
  const match = /\/physical-staging\/(pit_fundamentals__(\d{6})__((?:\d{4})Q4))\/partition\.json$/u.exec(row.path);
  if (match) {
    const identity = `pit_fundamentals|${match[2]}|${match[3]}`;
    assert(!physicalFundamentals.has(identity), `CONTINUATION_SEMANTIC_SOURCE_DUPLICATE:${identity}`);
    physicalFundamentals.set(identity, { entry: row, value: JSON.parse(readFileSync(absolute, 'utf8')).value });
  }
}
const semanticIdentities = continuationSemanticRows.map((row) => row.identity).sort();
assert(JSON.stringify(semanticIdentities) === JSON.stringify(continuation.semanticAdapter.identities), 'CONTINUATION_SEMANTIC_IDENTITY_EXACT_SET');
assert(new Set(semanticIdentities).size === semanticIdentities.length, 'CONTINUATION_SEMANTIC_IDENTITY_DUPLICATE');
assert(continuation.semanticAdapter.exactSetSha256 === sha(JSON.stringify(semanticIdentities)), 'CONTINUATION_SEMANTIC_EXACT_SET_HASH');
for (const row of continuationSemanticRows) {
  const physical = physicalFundamentals.get(row.sourceIdentity);
  assert(physical !== undefined, `CONTINUATION_SEMANTIC_SOURCE_IDENTITY:${row.identity}`);
  if (!physical) continue;
  const cashflow = physical.value?.cashflow; const summary = physical.value?.summary;
  const reportDate = typeof physical.value?.reportDate === 'string' ? physical.value.reportDate.slice(0, 10) : '';
  const cashReportDate = typeof cashflow?.REPORT_DATE === 'string' ? cashflow.REPORT_DATE.slice(0, 10) : '';
  const profitReportDate = typeof summary?.REPORTDATE === 'string' ? summary.REPORTDATE.slice(0, 10) : '';
  const cashAvailableAt = typeof cashflow?.NOTICE_DATE === 'string' ? cashflow.NOTICE_DATE.slice(0, 10) : '';
  const profitAvailableAt = typeof summary?.NOTICE_DATE === 'string' ? summary.NOTICE_DATE.slice(0, 10) : '';
  const netCashOperate = Number(cashflow?.NETCASH_OPERATE); const parentNetProfit = Number(summary?.PARENT_NETPROFIT);
  const availableAt = cashAvailableAt > profitAvailableAt ? cashAvailableAt : profitAvailableAt;
  const expectedIdentity = `${row.symbol}|${reportDate}|${availableAt}|CFOToNP|long25.same_period_operating_cashflow_over_parent_net_profit.v1`;
  const ratio = netCashOperate / parentNetProfit;
  assert(reportDate === cashReportDate && reportDate === profitReportDate && reportDate.endsWith('-12-31'), `CONTINUATION_SEMANTIC_REPORT_PERIOD:${row.identity}`);
  assert(row.reportPeriod === `${reportDate.slice(0, 4)}Q4` && parentNetProfit !== 0 && Number.isFinite(ratio), `CONTINUATION_SEMANTIC_INPUT:${row.identity}`);
  assert(row.identity === expectedIdentity && row.availableAt === availableAt, `CONTINUATION_SEMANTIC_IDENTITY:${row.identity}`);
  assert(row.cashflowAvailableAt === cashAvailableAt && row.profitAvailableAt === profitAvailableAt, `CONTINUATION_SEMANTIC_AVAILABILITY:${row.identity}`);
  assert(row.sourceIdentity === `pit_fundamentals|${row.symbol}|${row.reportPeriod}` && row.sourceSha256 === physical.entry.sourceSha256 && sourceHashes.has(row.sourceSha256), `CONTINUATION_SEMANTIC_SOURCE:${row.identity}`);
  assert(row.raw.netCashOperate === netCashOperate && row.raw.parentNetProfit === parentNetProfit, `CONTINUATION_SEMANTIC_RAW_SOURCE:${row.identity}`);
  assert(row.unit === 'ratio_fraction' && row.transformId === 'long25.same_period_operating_cashflow_over_parent_net_profit.v1', `CONTINUATION_SEMANTIC_CONTRACT:${row.identity}`);
  assert(closeEnough(row.value, ratio, 1e-12), `CONTINUATION_SEMANTIC_RATIO:${row.identity}`);
}

type Allocation = { symbol: string; industryCode: string; weight: number; score: number };
type Target = { date: string; allocations: Allocation[] };
type Action = { symbol: string; exDate: string; cashDividendPerShare: number; stockDividendPerShare: number; reserveToStockPerShare: number };
type RecordRow = { date: string; value: number; dailyReturn: number; grossSleeveReturn: number; oneWayTurnover: number; equityExposure: number; cashExposure: number; cost: number; dividendCash: number; multiplier: number; holdings: Array<{ symbol: string; industryCode: string; value: number; weight: number }>; reason: string };
type Surface = { calendar: string[]; closes: Record<string, Record<string, number>>; b1Close: Record<string, number>; actions: Action[]; verifiedTradeState: Record<string, boolean> };

const targets = replay.targetSurface as Target[];
assert(targets.length === replay.denominators.targets && new Set(targets.map((row) => row.date)).size === targets.length, 'TARGET_DENOMINATOR_MISMATCH');
for (const target of targets) {
  const total = target.allocations.reduce((sum, row) => sum + row.weight, 0);
  assert(total <= .600000001, `TARGET_TOTAL_CAP:${target.date}`);
  assert(target.allocations.every((row) => row.weight >= 0 && row.weight <= .030000001 && Number.isFinite(row.score)), `TARGET_NAME_CAP:${target.date}`);
  const industries = new Map<string, number>(); for (const row of target.allocations) industries.set(row.industryCode, (industries.get(row.industryCode) ?? 0) + row.weight);
  assert([...industries.values()].every((weight) => weight <= .150000001), `TARGET_INDUSTRY_CAP:${target.date}`);
}
const lineage = replay.targetLineage as Array<{ effectiveDate: string; decisionAt: string | null }>;
assert(lineage.length === targets.length, 'TARGET_LINEAGE_DENOMINATOR');
for (const row of lineage) assert(row.decisionAt !== null && row.effectiveDate > row.decisionAt, `TARGET_NOT_FORWARD_EFFECTIVE:${row.effectiveDate}`);
const expectedMonths: string[] = []; for (let year = 2006, month = 10; year < 2026 || (year === 2026 && month <= 9);) { expectedMonths.push(`${year}-${String(month).padStart(2, '0')}`); month += 1; if (month === 13) { year += 1; month = 1; } }
const lineageMonths = lineage.map((row) => row.decisionAt!.slice(0, 7));
assert(JSON.stringify(lineageMonths) === JSON.stringify(expectedMonths), 'MONTHLY_DECISION_IDENTITY_GAP');

const excludedDecisionDates = new Set(replay.window.excludedPrefix.affectedDecisionDates as string[]);
assert(excludedDecisionDates.size === 9, 'EXCLUDED_PREFIX_DENOMINATOR');
for (const row of (early.classificationRows as Array<{ decisionAt: string; evaluations: Array<{ availableAtMax: string | null }> }>).filter((item) => !excludedDecisionDates.has(item.decisionAt))) {
  assert(row.evaluations.every((evaluation) => evaluation.availableAtMax === null || evaluation.availableAtMax <= row.decisionAt), `FUTURE_FACT:${row.decisionAt}`);
}

const capTargets = (rows: Allocation[]): Allocation[] => {
  const sorted = [...rows].sort((a, b) => b.score - a.score || a.symbol.localeCompare(b.symbol));
  const total = sorted.reduce((sum, row) => sum + row.weight, 0); const scale = total > .8 ? .8 / total : 1; const industry = new Map<string, number>();
  return sorted.flatMap((row) => { const prior = industry.get(row.industryCode) ?? 0; const weight = Math.max(0, Math.min(row.weight * scale, .04, .2 - prior)); industry.set(row.industryCode, prior + weight); return weight > 0 ? [{ ...row, weight }] : []; });
};
const volatilityMultiplier = (returns: number[]): number => {
  if (returns.length !== 60) return .5;
  const mean = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const variance = returns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / (returns.length - 1);
  const volatility = Math.sqrt(variance) * Math.sqrt(252);
  return Number.isFinite(volatility) && volatility > 0 ? Math.min(1, Math.max(.5, .08 / volatility)) : .5;
};
const surface = replay.inputSurface as Surface;
assert(surface.calendar.length === replay.denominators.tradingDays && surface.calendar[0] === replay.window.replayFrom && surface.calendar.at(-1) === replay.window.replayThrough, 'INPUT_CALENDAR_MISMATCH');
assert(new Set(surface.calendar).size === surface.calendar.length && surface.calendar.every((date, index) => index === 0 || date > surface.calendar[index - 1]!), 'INPUT_CALENDAR_ORDER');
const actionIds = surface.actions.map((row) => `${row.symbol}|${row.exDate}|${row.cashDividendPerShare}|${row.stockDividendPerShare}|${row.reserveToStockPerShare}`);
assert(new Set(actionIds).size === actionIds.length, 'ACTION_DUPLICATE');
for (const target of targets) for (const row of target.allocations) assert(surface.verifiedTradeState[`${row.symbol}|${target.date}`] === true, `TARGET_TRADE_STATE:${row.symbol}:${target.date}`);

const simulate = (startDate?: string, acquireLatest = false, endDate?: string): { records: RecordRow[]; transactionCost: number; dividendCash: number; stockActionValue: number; pricePnl: number; conservationResidual: number } => {
  const calendar = surface.calendar.filter((date) => date >= (startDate ?? surface.calendar[0]!) && date <= (endDate ?? surface.calendar.at(-1)!));
  const events = new Map(targets.map((row) => [row.date, row])); const actions = new Map<string, Action[]>();
  for (const row of surface.actions) actions.set(row.exDate, [...(actions.get(row.exDate) ?? []), row]);
  const run = (multipliers: Map<string, number>, dynamic: boolean) => {
    const units = new Map<string, number>(); const marks = new Map<string, number>(); const industries = new Map<string, string>();
    let cash = 30_000_000; let priorValue = 30_000_000; let active: Target | null = acquireLatest && startDate ? [...targets].filter((row) => row.date <= startDate).at(-1) ?? null : null;
    let transactionCost = 0; let dividendCash = 0; let stockActionValue = 0; let pricePnl = 0; const records: RecordRow[] = [];
    for (const date of calendar) {
      const beforeMark = cash + [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0);
      for (const [symbol, quantity] of units) { const close = surface.closes[symbol]?.[date]; if (close === undefined) throw new Error(`INDEPENDENT_MISSING_CLOSE:${symbol}:${date}`); const prior = marks.get(symbol); if (prior !== undefined) pricePnl += quantity * (close - prior); marks.set(symbol, close); }
      let dividendToday = 0;
      for (const action of actions.get(date) ?? []) { const quantity = units.get(action.symbol) ?? 0; if (quantity <= 0) continue; const cashAmount = quantity * action.cashDividendPerShare; cash += cashAmount; dividendToday += cashAmount; dividendCash += cashAmount; const stock = action.stockDividendPerShare + action.reserveToStockPerShare; if (stock > 0) { stockActionValue += quantity * stock * (marks.get(action.symbol) ?? 0); units.set(action.symbol, quantity * (1 + stock)); } }
      const event = events.get(date); if (event) active = event;
      const multiplier = multipliers.get(date) ?? 1; let cost = 0; let turnover = 0;
      if (active && (event || dynamic || (acquireLatest && records.length === 0))) {
        const rows = capTargets(active.allocations).map((row) => ({ ...row, weight: row.weight * multiplier })); for (const row of rows) industries.set(row.symbol, row.industryCode);
        const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const equity = cash + market;
        const current = new Map([...units].map(([symbol, quantity]) => [symbol, quantity * (marks.get(symbol) ?? 0)])); const target = new Map(rows.map((row) => [row.symbol, row.weight])); const symbols = new Set([...current.keys(), ...target.keys()]); const desired = new Map<string, number>();
        for (const symbol of symbols) { const value = current.get(symbol) ?? 0; const next = equity * (target.get(symbol) ?? 0); desired.set(symbol, next); turnover += Math.abs(next - value) / Math.max(equity, 1); }
        cost = turnover * equity * 5 / 10_000; const totalDesired = [...desired.values()].reduce((a, b) => a + b, 0); const scale = totalDesired + cost > equity && totalDesired > 0 ? Math.max(0, (equity - cost) / totalDesired) : 1;
        units.clear(); for (const [symbol, value] of desired) { const close = surface.closes[symbol]?.[date]; if (close === undefined) throw new Error(`INDEPENDENT_TARGET_CLOSE:${symbol}:${date}`); if (value * scale > 1e-9) { units.set(symbol, value * scale / close); marks.set(symbol, close); } }
        const invested = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * marks.get(symbol)!, 0); cash = equity - invested - cost; transactionCost += cost;
      }
      const market = [...units].reduce((sum, [symbol, quantity]) => sum + quantity * (marks.get(symbol) ?? 0), 0); const value = cash + market; const grossValue = value + cost;
      const holdings = [...units].map(([symbol, quantity]) => ({ symbol, industryCode: industries.get(symbol) ?? 'UNKNOWN', value: quantity * (marks.get(symbol) ?? 0), weight: value > 0 ? quantity * (marks.get(symbol) ?? 0) / value : 0 })).sort((a, b) => a.symbol.localeCompare(b.symbol));
      records.push({ date, value, dailyReturn: priorValue > 0 ? value / priorValue - 1 : 0, grossSleeveReturn: beforeMark > 0 ? grossValue / beforeMark - 1 : 0, oneWayTurnover: turnover, equityExposure: value > 0 ? market / value : 0, cashExposure: value > 0 ? cash / value : 1, cost, dividendCash: dividendToday, multiplier, holdings, reason: event ? 'scheduled_target' : dynamic ? 'controller_maintenance' : 'hold' }); priorValue = value;
    }
    return { records, transactionCost, dividendCash, stockActionValue, pricePnl, conservationResidual: (records.at(-1)?.value ?? 30_000_000) - 30_000_000 - (pricePnl + dividendCash + stockActionValue - transactionCost) };
  };
  const reference = run(new Map(), false); const multipliers = new Map<string, number>(); const priorReturns: number[] = [];
  for (const row of reference.records) { multipliers.set(row.date, volatilityMultiplier(priorReturns.slice(-60))); priorReturns.push(row.dailyReturn); }
  return run(multipliers, true);
};

const records = replay.full.records as RecordRow[]; const independent = simulate();
assert(independent.records.length === records.length, 'INDEPENDENT_DAILY_DENOMINATOR');
for (let index = 0; index < Math.min(records.length, independent.records.length); index += 1) {
  const actual = records[index]!; const expected = independent.records[index]!;
  assert(actual.date === expected.date, `INDEPENDENT_DATE:${index}`);
  for (const field of ['value', 'dailyReturn', 'grossSleeveReturn', 'oneWayTurnover', 'equityExposure', 'cashExposure', 'cost', 'dividendCash', 'multiplier'] as const) assert(closeEnough(actual[field], expected[field]), `INDEPENDENT_${field.toUpperCase()}:${actual.date}`);
  assert(JSON.stringify(actual.holdings) === JSON.stringify(expected.holdings), `INDEPENDENT_HOLDINGS:${actual.date}`);
}
for (const field of ['transactionCost', 'dividendCash', 'stockActionValue', 'pricePnl', 'conservationResidual'] as const) assert(closeEnough(replay.full[field], independent[field], 1e-6), `INDEPENDENT_${field.toUpperCase()}`);

assert(records.length === replay.denominators.tradingDays && new Set(records.map((row) => row.date)).size === records.length, 'DAILY_DENOMINATOR_MISMATCH');
const dailyReturns = records.map((row) => row.dailyReturn); const mean = dailyReturns.reduce((sum, value) => sum + value, 0) / dailyReturns.length;
const variance = dailyReturns.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, dailyReturns.length - 1); const volatility = Math.sqrt(variance) * Math.sqrt(252);
let peak = 30_000_000; let maxDrawdown = 0; for (const row of records) { peak = Math.max(peak, row.value); maxDrawdown = Math.min(maxDrawdown, row.value / peak - 1); }
assert(closeEnough(replay.full.summary.totalReturn, records.at(-1)!.value / 30_000_000 - 1, 1e-12), 'SUMMARY_TOTAL_RETURN');
assert(closeEnough(replay.full.summary.annualizedVolatility, volatility, 1e-12), 'SUMMARY_VOLATILITY');
assert(closeEnough(replay.full.summary.sharpeZeroRate, mean * 252 / volatility, 1e-12), 'SUMMARY_SHARPE');
assert(closeEnough(replay.full.summary.maxDrawdown, maxDrawdown, 1e-12), 'SUMMARY_MAX_DRAWDOWN');

const starts = replay.starts as Array<{ startDate: string; endDate: string; tradingDays: number; startingValue: number; endingValue: number; totalReturn: number; annualizedReturn: number | null; maxConservationResidual: number }>;
assert(starts.length === replay.denominators.startCases && new Set(starts.map((row) => row.startDate)).size === starts.length, 'START_DENOMINATOR_MISMATCH');
for (const row of starts) {
  const result = simulate(row.startDate, true); const last = result.records.at(-1)?.value ?? 30_000_000; const years = result.records.length / 252;
  assert(result.records.length === row.tradingDays && closeEnough(last, row.endingValue, 1e-6), `START_LEDGER:${row.startDate}`);
  assert(closeEnough(row.totalReturn, last / 30_000_000 - 1, 1e-12), `START_TOTAL_RETURN:${row.startDate}`);
  assert(row.annualizedReturn !== null && closeEnough(row.annualizedReturn, (last / 30_000_000) ** (1 / years) - 1, 1e-12), `START_ANNUALIZED_RETURN:${row.startDate}`);
  assert(row.endDate === records.at(-1)?.date && closeEnough(row.maxConservationResidual, Math.abs(result.conservationResidual), 1e-6), `START_END_OR_CONSERVATION:${row.startDate}`);
}

const holdingPeriodStarts = replay.holdingPeriodStarts as Array<{ startDate: string; endDate: string; holdingDays: 126 | 252 | 504; totalReturn: number; annualizedReturn: number; annualizedVolatility: number; sharpeZeroRate: number | null; maxDrawdown: number; endingValue: number; conservationResidual: number }>;
assert(holdingPeriodStarts.length > 0 && new Set(holdingPeriodStarts.map((row) => `${row.startDate}|${row.holdingDays}`)).size === holdingPeriodStarts.length, 'HOLDING_PERIOD_DENOMINATOR');
for (const row of holdingPeriodStarts) {
  const fullResult = simulate(row.startDate, true, row.endDate); const recordsInPeriod = fullResult.records; const last = recordsInPeriod.at(-1)?.value ?? 30_000_000;
  const returns = recordsInPeriod.map((item) => item.dailyReturn); const meanReturn = returns.reduce((sum, value) => sum + value, 0) / returns.length;
  const varianceReturn = returns.length > 1 ? returns.reduce((sum, value) => sum + (value - meanReturn) ** 2, 0) / (returns.length - 1) : 0; const volatilityReturn = Math.sqrt(varianceReturn) * Math.sqrt(252);
  let localPeak = 30_000_000; let localDrawdown = 0; for (const item of recordsInPeriod) { localPeak = Math.max(localPeak, item.value); localDrawdown = Math.min(localDrawdown, item.value / localPeak - 1); }
  assert(recordsInPeriod.length === row.holdingDays && recordsInPeriod.at(-1)?.date === row.endDate, `HOLDING_PERIOD_WINDOW:${row.startDate}:${row.holdingDays}`);
  assert(closeEnough(last, row.endingValue, 1e-6) && closeEnough(row.totalReturn, last / 30_000_000 - 1, 1e-12), `HOLDING_PERIOD_RETURN:${row.startDate}:${row.holdingDays}`);
  assert(closeEnough(row.annualizedReturn, (last / 30_000_000) ** (252 / row.holdingDays) - 1, 1e-12) && closeEnough(row.annualizedVolatility, volatilityReturn, 1e-12), `HOLDING_PERIOD_RISK:${row.startDate}:${row.holdingDays}`);
  assert(closeEnough(row.maxDrawdown, localDrawdown, 1e-12), `HOLDING_PERIOD_DRAWDOWN:${row.startDate}:${row.holdingDays}`);
  assert(closeEnough(row.conservationResidual, fullResult.conservationResidual, 1e-6), `HOLDING_PERIOD_CONSERVATION:${row.startDate}:${row.holdingDays}`);
}

const compound = (values: number[]): number => values.reduce((wealth, value) => wealth * (1 + value), 1) - 1;
const annualResults = [...new Set(independent.records.map((row) => row.date.slice(0, 4)))].map((year) => ({ year, return: compound(independent.records.filter((row) => row.date.startsWith(year)).map((row) => row.dailyReturn)) }));
let riskPeak = Number.NEGATIVE_INFINITY; let recovery = 0;
const riskSeries = independent.records.map((row, index) => { if (row.value >= riskPeak) { riskPeak = row.value; recovery = 0; } else recovery += 1; const window = independent.records.slice(Math.max(0, index - 251), index + 1); return { date: row.date, drawdown: row.value / riskPeak - 1, recoveryTradingDays: recovery, rollingAnnualizedReturn: window.length === 252 ? (1 + compound(window.map((item) => item.dailyReturn))) ** (252 / window.length) - 1 : null }; });
const blocks = (size: 61 | 122): Array<{ from: string; to: string; tradingDays: number; return: number }> => { const output = []; for (let index = 0; index < independent.records.length; index += size) { const block = independent.records.slice(index, index + size); if (block.length) output.push({ from: block[0]!.date, to: block.at(-1)!.date, tradingDays: block.length, return: compound(block.map((row) => row.dailyReturn)) }); } return output; };
const returnBlocks = { 61: blocks(61), 122: blocks(122) };
const contributionTotals = new Map<string, { price: number; dividend: number; stock: number }>(); const contributionActions = new Map(surface.actions.map((row) => [`${row.symbol}|${row.exDate}`, row]));
for (let index = 1; index < independent.records.length; index += 1) { const prior = independent.records[index - 1]!; const current = independent.records[index]!; for (const holding of prior.holdings) { const priorClose = surface.closes[holding.symbol]?.[prior.date]; const currentClose = surface.closes[holding.symbol]?.[current.date]; if (!priorClose || !currentClose) continue; const units = holding.value / priorClose; const action = contributionActions.get(`${holding.symbol}|${current.date}`); const value = contributionTotals.get(holding.symbol) ?? { price: 0, dividend: 0, stock: 0 }; value.price += units * (currentClose - priorClose); if (action) { value.dividend += units * action.cashDividendPerShare; value.stock += units * (action.stockDividendPerShare + action.reserveToStockPerShare) * currentClose; } contributionTotals.set(holding.symbol, value); } }
const grossContributions = [...contributionTotals].map(([symbol, value]) => ({ symbol, grossContribution: value.price + value.dividend + value.stock, priceContribution: value.price, dividendContribution: value.dividend, stockActionContribution: value.stock })).sort((a, b) => Math.abs(b.grossContribution) - Math.abs(a.grossContribution));
assert(JSON.stringify(replay.full.annualResults) === JSON.stringify(annualResults), 'INDEPENDENT_ANNUAL_RESULTS');
assert(JSON.stringify(replay.full.riskSeries) === JSON.stringify(riskSeries), 'INDEPENDENT_RISK_SERIES');
assert(JSON.stringify(replay.full.returnBlocks) === JSON.stringify(returnBlocks), 'INDEPENDENT_RETURN_BLOCKS');
assert(JSON.stringify(replay.full.grossContributions) === JSON.stringify(grossContributions), 'INDEPENDENT_GROSS_CONTRIBUTIONS');

assert(replay.contentHashes.targetSurface === sha(JSON.stringify(replay.targetSurface)), 'HASH_TARGET_SURFACE');
assert(replay.contentHashes.targetLineage === sha(JSON.stringify(replay.targetLineage)), 'HASH_TARGET_LINEAGE');
assert(replay.contentHashes.dailyLedger === sha(JSON.stringify(replay.full.records)), 'HASH_DAILY_LEDGER');
assert(replay.contentHashes.summary === sha(JSON.stringify(replay.full.summary)), 'HASH_SUMMARY');
assert(replay.contentHashes.starts === sha(JSON.stringify(replay.starts)), 'HASH_STARTS');
assert(replay.contentHashes.holdingPeriodStarts === sha(JSON.stringify(replay.holdingPeriodStarts)), 'HASH_HOLDING_PERIOD_STARTS');
assert(replay.contentHashes.annualResults === sha(JSON.stringify(replay.full.annualResults)), 'HASH_ANNUAL_RESULTS');
assert(replay.contentHashes.riskSeries === sha(JSON.stringify(replay.full.riskSeries)), 'HASH_RISK_SERIES');
assert(replay.contentHashes.returnBlocks === sha(JSON.stringify(replay.full.returnBlocks)), 'HASH_RETURN_BLOCKS');
assert(replay.contentHashes.grossContributions === sha(JSON.stringify(replay.full.grossContributions)), 'HASH_GROSS_CONTRIBUTIONS');
assert(replay.contentHashes.inputSurface === sha(JSON.stringify(replay.inputSurface)), 'HASH_INPUT_SURFACE');

const result = { schemaVersion: 'dlv3.u2-long25-independent-verification.v4', status: findings.length ? 'FAILED' : 'VERIFIED', findings, counts: { continuationSourceFiles: continuationSources.length, continuationSemanticRows: continuationSemanticRows.length, independentlyVerifiedSemanticRatios: continuationSemanticRows.length, targets: targets.length, targetLineage: lineage.length, monthlyDecisionIdentities: lineageMonths.length, earlyClassifications: early.classificationRows.length, dailyRecords: records.length, startCases: starts.length, independentlyReplayedStarts: starts.length, holdingPeriodStarts: holdingPeriodStarts.length, annualResults: annualResults.length, riskSeries: riskSeries.length, returnBlocks61: returnBlocks[61].length, returnBlocks122: returnBlocks[122].length, grossContributions: grossContributions.length }, attributionComparison: { published: { transactionCost: replay.full.transactionCost, dividendCash: replay.full.dividendCash, stockActionValue: replay.full.stockActionValue, pricePnl: replay.full.pricePnl, conservationResidual: replay.full.conservationResidual }, independent: { transactionCost: independent.transactionCost, dividendCash: independent.dividendCash, stockActionValue: independent.stockActionValue, pricePnl: independent.pricePnl, conservationResidual: independent.conservationResidual } }, replaySha256: sha(readFileSync(replayPath)) };
writeFileSync(resolve(root, 'replay-work/independent-verification-2006-2026.json'), `${JSON.stringify(result)}\n`);
process.stdout.write(`${JSON.stringify(result)}\n`);
if (findings.length) process.exitCode = 1;
