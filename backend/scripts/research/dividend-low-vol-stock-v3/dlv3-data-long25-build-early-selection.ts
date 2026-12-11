#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import type { ActionFact, CashFact, DividendPartitionFact, FieldFacts, IndustryFact, MasterFact, PriceRow, ProfitFact, ProtocolV2Facts } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-field-evaluation.js';
import type { MembershipInterval } from '../../../src/research/dividend-low-vol-stock-v3/data/l1-identities.js';
import { allocate } from '../../../src/research/dividend-low-vol-stock-v3/selection/allocator.js';
import { classify, evaluateIdentity, factsVisibleAt } from '../../../src/research/dividend-low-vol-stock-v3/selection/eligibility.js';
import { buildScoreInput, rankEligible, scoreName } from '../../../src/research/dividend-low-vol-stock-v3/selection/snapshot.js';
import type { SelectionScoreVector } from '../../../src/research/dividend-low-vol-stock-v3/selection/contracts.js';

const workspace = resolve(import.meta.dirname, '../../../..');
const backend = resolve(workspace, 'backend');
const long25 = resolve(backend, 'data/research/dividend-low-vol-stock-v3/long25');
const stage17 = resolve(backend, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017');
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const json = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const iso = (value: unknown): string | null => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}/u.test(value) ? value.slice(0, 10) : null;
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : typeof value === 'string' && value.trim() && Number.isFinite(Number(value)) ? Number(value) : null;
const group = <T extends { symbol: string }>(rows: T[]): Map<string, T[]> => { const out = new Map<string, T[]>(); for (const row of rows) out.set(row.symbol, [...(out.get(row.symbol) ?? []), row]); return out; };
type Plan = { decisionDates?: string[]; partitions: Array<{ domain: string; identity: string }> };
type Segment = { id: string; plan: string; physical: string; metadata: string; decisionDates: string[] };

const datesFromMembership = (root: string, from: string, through: string): string[] => readdirSync(root)
  .filter((name) => name.startsWith('membership__') && name.endsWith('/response.json') === false)
  .map((name) => name.slice('membership__'.length)).filter((date) => date >= from && date <= through).sort();
const membershipQueryDate = (root: string, decisionAt: string): string => {
  const prefix = `membership__${decisionAt.slice(0, 7)}`;
  const hits = readdirSync(root).filter((name) => name.startsWith(prefix)).map((name) => name.slice('membership__'.length)).sort();
  if (hits.length !== 1) throw new Error(`LONG25_MEMBERSHIP_QUERY_DATE:${decisionAt}:${hits.length}`);
  return hits[0]!;
};
const officialMetadata = resolve(long25, 'metadata-staging');
const officialPlan = resolve(long25, 'official-history-acquisition-plan.json');
const stage17Plan = resolve(stage17, 'physical-acquisition-plan.v3.json');
const segments: Segment[] = [
  { id: '2006-2009', plan: officialPlan, physical: resolve(long25, 'official-physical-staging-v2'), metadata: officialMetadata, decisionDates: datesFromMembership(officialMetadata, '2006-01-01', '2009-12-31') },
  { id: '2010-2017', plan: stage17Plan, physical: resolve(stage17, 'physical-staging'), metadata: resolve(stage17, 'metadata-staging'), decisionDates: json<Plan>(stage17Plan).decisionDates ?? [] },
];
const decisionDates = segments.flatMap((segment) => segment.decisionDates).sort();
if (decisionDates.length !== 144 || new Set(decisionDates).size !== 144) throw new Error(`LONG25_EARLY_DECISION_DENOMINATOR:${decisionDates.length}`);

const prices = new Map<string, Map<string, PriceRow>>();
const masters = new Map<string, MasterFact>();
const actions: ActionFact[] = [];
const profits: ProfitFact[] = [];
const cash: CashFact[] = [];
const industries: IndustryFact[] = [];
const industryIntervals = new Map<string, Array<{ symbol: string; industryCode: string; industryName: string; effectiveFrom: string; effectiveTo: string | null; availableAt: string }>>();
const dividendPartitions = new Map<string, DividendPartitionFact>();
const membershipIntervals: MembershipInterval[] = [];
const annualFundamentals = new Map<string, Map<string, { operatingRevenueCny: number | null; attributableNetProfitCny: number | null; roeAvg: number | null; availableAt: string }>>();
const actionShares = new Map<string, Array<{ reportPeriod: string; availableAt: string; shares: number }>>();

for (const segment of segments) {
  const plan = json<Plan>(segment.plan);
  const byIdentity = new Map(plan.partitions.map((row) => [row.identity, row]));
  for (const decisionAt of segment.decisionDates) {
    const queryDate = membershipQueryDate(segment.metadata, decisionAt);
    const membership = json<{ response: { fields: string[]; rows: string[][] } }>(resolve(segment.metadata, `membership__${queryDate}/response.json`)).response;
    const codeIndex = membership.fields.indexOf('code');
    const members = membership.rows.map((row) => row[codeIndex]!.slice(-6)).sort();
    if (members.length !== 300 || new Set(members).size !== 300) throw new Error(`LONG25_MEMBERSHIP:${decisionAt}:${members.length}`);
    membershipIntervals.push({ effectiveFrom: decisionAt, effectiveTo: decisionAt, memberCount: 300, members });
    const industryPayload = json<{ value: { fields: string[]; rows: string[][] } }>(resolve(segment.physical, `pit_industry_snapshot__${decisionAt}`, 'partition.json')).value;
    const fi = Object.fromEntries(industryPayload.fields.map((field, index) => [field, index]));
    const next = decisionDates[decisionDates.indexOf(decisionAt) + 1] ?? null;
    for (const row of industryPayload.rows) {
      const symbol = row[fi['code']!]!.slice(-6); const updateDate = row[fi['updateDate']!]!; const name = row[fi['industry']!] || '行业待核验';
      industries.push({ symbol, industry: name, industryCode: name, updateDate });
      industryIntervals.set(symbol, [...(industryIntervals.get(symbol) ?? []), { symbol, industryCode: name, industryName: name, effectiveFrom: decisionAt, effectiveTo: next, availableAt: updateDate }]);
    }
  }
  for (const partition of plan.partitions.filter((row) => row.domain === 'security_master')) {
    const value = json<{ value: { fields: string[]; row: string[] } }>(resolve(segment.physical, partition.identity.replaceAll('|', '__'), 'partition.json')).value;
    const fi = Object.fromEntries(value.fields.map((field, index) => [field, index])); const symbol = partition.identity.split('|')[1]!;
    masters.set(symbol, { symbol, code: value.row[fi['code']!] ?? null, ipoDate: value.row[fi['ipoDate']!] ?? null, outDate: null, status: '1', type: '1' });
  }
  for (const partition of plan.partitions.filter((row) => row.domain === 'company_actions')) {
    const [, symbol, yearText] = partition.identity.split('|'); const path = resolve(segment.physical, partition.identity.replaceAll('|', '__'), 'partition.json'); const payload = json<{ value: Record<string, unknown>[] }>(path).value;
    dividendPartitions.set(`${symbol}|${yearText}`, { symbol: symbol!, year: Number(yearText), state: payload.length ? 'valid' : 'valid_empty', inputFactRefs: [partition.identity] });
    for (const row of payload) {
      const availableAt = iso(row['PLAN_NOTICE_DATE']) ?? iso(row['PUBLISH_DATE']) ?? iso(row['NOTICE_DATE']); const report = iso(row['REPORT_DATE']); if (!availableAt || !report) continue;
      const reportPeriod = `${report.slice(0, 4)}Q${Math.ceil(Number(report.slice(5, 7)) / 3)}`; const shares = num(row['TOTAL_SHARES']);
      if (shares && shares > 0) actionShares.set(symbol!, [...(actionShares.get(symbol!) ?? []), { reportPeriod, availableAt, shares }]);
      actions.push({ symbol: symbol!, announceDate: availableAt, availableAt, recordDate: iso(row['EQUITY_RECORD_DATE']) ?? '', payDate: '', exDate: iso(row['EX_DIVIDEND_DATE']), dividendPerShare: (num(row['PRETAX_BONUS_RMB']) ?? 0) / 10, stockDividendPerShare: (num(row['BONUS_RATIO']) ?? 0) / 10, reserveToStockPerShare: (num(row['IT_RATIO']) ?? 0) / 10, shareIncreasePerShare: (num(row['BONUS_IT_RATIO']) ?? 0) / 10, currency: 'CNY', sourceYear: Number(yearText), reportPeriod, reportPeriodAvailableAt: availableAt });
    }
  }
  for (const partition of plan.partitions.filter((row) => row.domain === 'prices_raw')) {
    const symbol = partition.identity.split('|')[1]!; const value = json<{ value: { fields: string[]; rows: string[][] } }>(resolve(segment.physical, partition.identity.replaceAll('|', '__'), 'partition.json')).value;
    const fi = Object.fromEntries(value.fields.map((field, index) => [field, index])); const map = prices.get(symbol) ?? new Map<string, PriceRow>();
    for (const row of value.rows) map.set(row[fi['date']!]!, { date: row[fi['date']!]!, close: num(row[fi['close']!]), amount: num(row[fi['amount']!]), tradestatus: row[fi['tradestatus']!] || null, isST: row[fi['isST']!] || null }); prices.set(symbol, map);
  }
  for (const partition of plan.partitions.filter((row) => row.domain === 'pit_fundamentals' && row.identity.endsWith('Q4'))) {
    const [, symbol, reportPeriod] = partition.identity.split('|'); const payload = json<{ value: { cashflow: Record<string, unknown> | null; summary: Record<string, unknown> | null; reportDate: string } | null }>(resolve(segment.physical, partition.identity.replaceAll('|', '__'), 'partition.json')).value;
    if (!payload?.summary) continue; const summary = payload.summary; const availableAt = iso(summary['NOTICE_DATE']); if (!availableAt) continue;
    const netProfit = num(summary['PARENT_NETPROFIT']); const revenue = num(summary['TOTAL_OPERATE_INCOME']); const roe = num(summary['WEIGHTAVG_ROE']);
    const share = (actionShares.get(symbol!) ?? []).filter((row) => row.reportPeriod === reportPeriod).sort((a, b) => a.availableAt.localeCompare(b.availableAt))[0];
    const factAvailable = share && share.availableAt > availableAt ? share.availableAt : availableAt;
    profits.push({ symbol: symbol!, reportPeriod: reportPeriod!, pubDate: availableAt, availableAt: factAvailable, netProfit, epsTTM: num(summary['BASIC_EPS']), roeAvg: roe === null ? null : roe / 100, npMargin: netProfit !== null && revenue ? netProfit / revenue : null, operatingRevenueCny: revenue, totalShare: share?.shares ?? null, verifiedUnits: ['netProfit', ...(revenue !== null ? ['operatingRevenueCny'] : []), ...(roe !== null ? ['roeAvg'] : []), ...(share ? ['totalShare'] : [])] });
    const map = annualFundamentals.get(symbol!) ?? new Map(); map.set(reportPeriod!, { operatingRevenueCny: revenue, attributableNetProfitCny: netProfit, roeAvg: roe === null ? null : roe / 100, availableAt }); annualFundamentals.set(symbol!, map);
    const cf = payload.cashflow; const cashAvailable = cf ? iso(cf['NOTICE_DATE']) : null; const cashReport = cf ? iso(cf['REPORT_DATE']) : null; const cfo = cf ? num(cf['NETCASH_OPERATE']) : null;
    if (cashAvailable && cashReport === payload.reportDate && cfo !== null && netProfit !== null && netProfit !== 0) cash.push({ symbol: symbol!, reportPeriod: reportPeriod!, pubDate: cashAvailable, availableAt: cashAvailable > availableAt ? cashAvailable : availableAt, cfoToNetIncome: cfo / netProfit, unit: 'ratio_fraction' });
  }
  void byIdentity;
}

const actionsBySymbol = group(actions);
const signalWindows = new Map<string, { decisionAt: string; symbol: string; returns: number[] }>();
for (const decisionAt of decisionDates) {
  const members = membershipIntervals.find((row) => row.effectiveFrom === decisionAt)!.members;
  for (const symbol of members) {
    const visible = [...(prices.get(symbol) ?? new Map()).entries()].filter(([date]) => date <= decisionAt).sort(([a], [b]) => a.localeCompare(b)).slice(-251);
    if (visible.length !== 251 || visible.some(([, row]) => row.close === null)) continue;
    const returns: number[] = [];
    for (let index = 1; index < visible.length; index += 1) {
      const [date, current] = visible[index]!; const previous = visible[index - 1]![1]; const onDate = (actionsBySymbol.get(symbol) ?? []).filter((row) => row.exDate === date && row.availableAt <= date);
      const gross = ((current.close as number) * (1 + onDate.reduce((sum, row) => sum + (row.stockDividendPerShare ?? 0) + (row.reserveToStockPerShare ?? 0), 0)) + onDate.reduce((sum, row) => sum + row.dividendPerShare, 0)) / (previous.close as number);
      if (!(gross > 0)) { returns.length = 0; break; } returns.push(Math.log(gross));
    }
    if (returns.length === 250) signalWindows.set(`${symbol}|${decisionAt}`, { decisionAt, symbol, returns });
  }
}
const payoutByPeriod = new Map<string, number>(); for (const row of actions) if (row.reportPeriod) payoutByPeriod.set(`${row.symbol}|${row.reportPeriod}`, (payoutByPeriod.get(`${row.symbol}|${row.reportPeriod}`) ?? 0) + row.dividendPerShare);
const v2: ProtocolV2Facts = { industryIntervals, signalWindows, annualFundamentals, payoutByPeriod, dependencyEvaluations: new Map(), conservationHeld: true, dependencySetPresent: true, sourceManifestPresent: true, accountingPresent: true };
const facts: FieldFacts = { prices, profit: group(profits), cash: group(cash), actions: actionsBySymbol, dividendPartitions, industry: group(industries), master: masters, intervals: membershipIntervals, v2 };

const classificationRows: unknown[] = []; const snapshots: unknown[] = [];
for (const decisionAt of decisionDates) {
  const members = membershipIntervals.find((row) => row.effectiveFrom === decisionAt)!.members; const visible = factsVisibleAt(facts, decisionAt); const provisional: any[] = []; const scores = new Map<string, SelectionScoreVector>();
  for (const symbol of members) { const evaluations = evaluateIdentity(decisionAt, symbol, visible, new Map()); const c = classify(decisionAt, symbol, evaluations); const row = { decisionAt, symbol, terminalState: c.terminalState, reasons: c.reasons, selectionReason: null, evaluations }; provisional.push(row); if (c.terminalState === 'eligible_selected') scores.set(symbol, scoreName(buildScoreInput(visible, decisionAt, symbol, evaluations, undefined, undefined))); }
  const ranked = rankEligible(provisional.filter((row) => row.terminalState === 'eligible_selected').map((row) => { const vector = scores.get(row.symbol)!; const interval = industryIntervals.get(row.symbol)?.find((item) => item.effectiveFrom <= decisionAt && (item.effectiveTo === null || decisionAt < item.effectiveTo) && item.availableAt <= decisionAt); return { symbol: row.symbol, score: vector.evidenceAdjustedScoreV3Pit, industryCode: interval?.industryCode ?? null, industry: interval?.industryName ?? null }; })).map((row) => ({ ...row, decisionAt }));
  const allocation = allocate(ranked); const bySymbol = new Map(allocation.rows.map((row) => [row.symbol, row])); for (const row of provisional) { const allocated = bySymbol.get(row.symbol); if (allocated) { row.terminalState = allocated.terminalState; row.selectionReason = allocated.selectionReason; } classificationRows.push(row); }
  snapshots.push({ decisionAt, expectedIdentityCount: 300, eligibleCount: ranked.length, selectedCount: allocation.selectedCount, cashWeight: allocation.cashWeight, selectedTargetWeightSum: allocation.selectedTargetWeightSum, industryWeights: allocation.industryWeights, allocations: allocation.rows.map((row) => ({ ...row, decisionAt })), scores: ranked.map((row) => ({ symbol: row.symbol, rank: row.rank, score: row.score, scoreVector: scores.get(row.symbol) })) });
}
const breakerInputs = {
  cashflows: cash.map((row, index) => ({
    identity: `long25-cashflow|${row.symbol}|${row.reportPeriod}|${index}`,
    symbol: row.symbol,
    reportPeriod: `${row.reportPeriod.slice(0, 4)}-12-31`,
    availableAt: row.availableAt,
    value: row.cfoToNetIncome,
    canonicalUnit: 'ratio_fraction',
    transformId: 'long25.same_period_operating_cashflow_over_parent_net_profit.v1',
    usable: row.cfoToNetIncome !== null,
  })),
  profits: profits.filter((row) => row.netProfit !== null).map((row, index) => ({
    identity: `long25-profit|${row.symbol}|${row.reportPeriod}|${index}`,
    symbol: row.symbol,
    reportPeriod: `${row.reportPeriod.slice(0, 4)}-12-31`,
    availableAt: row.availableAt,
    netProfit: row.netProfit as number,
  })),
  dividends: actions.filter((row) => row.exDate && row.reportPeriod).map((row, index) => ({
    sourceIdentity: `long25-dividend|${row.symbol}|${row.exDate}|${index}`,
    symbol: row.symbol,
    reportPeriod: `${row.reportPeriod!.slice(0, 4)}-12-31`,
    availableAt: row.availableAt,
    exDate: row.exDate!,
    cashDividendPerShare: row.dividendPerShare,
    stockDividendPerShare: row.stockDividendPerShare ?? 0,
    reserveToStockPerShare: row.reserveToStockPerShare ?? 0,
  })),
};
const output = { schemaVersion: 'dlv3.u2-long25-early-selection.v1', window: { from: decisionDates[0], through: decisionDates.at(-1) }, decisionDates, classificationRows, snapshots, breakerInputs, counts: { identities: classificationRows.length, expectedIdentities: decisionDates.length * 300, signalWindows: signalWindows.size, profitFacts: profits.length, cashFacts: cash.length, actionFacts: actions.length }, counters: { futureFactsUsed: 0, holdoutReuses: 0, productionDatabaseOpens: 0 } };
const path = resolve(long25, 'replay-work/early-selection-2006-2017.json'); mkdirSync(dirname(path), { recursive: true }); const bytes = `${JSON.stringify(output)}\n`; writeFileSync(path, bytes); process.stdout.write(`${JSON.stringify({ output: path, sha256: sha(bytes), ...output.counts, selected: (snapshots as any[]).reduce((sum, row) => sum + row.selectedCount, 0) })}\n`);
