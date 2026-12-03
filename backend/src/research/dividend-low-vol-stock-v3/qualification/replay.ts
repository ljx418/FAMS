import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { CorporateAction, SimulationInput } from '../tail-risk/engine.js';
import type { TargetSnapshot } from '../tail-risk/contracts.js';
import { selectX2q } from './x2q.js';

type Physical = { value: any };
type Fundamental = { reportDate: string; availableAt: string; revenue: number; profit: number; roe: number };
type Action = CorporateAction & { availableAt: string; reportDate: string; totalShares: number | null };
export type FactorEvidence = { decisionAt: string; symbol: string; industryCode: string | null; dividendYield: number | null; marketCap: number | null; momentum: number | null; lowVol: number | null; leader: number | null; score: number | null; complete: boolean };
export type Replay = { calendar: string[]; decisionDates: string[]; targets: TargetSnapshot[]; factors: FactorEvidence[]; input: SimulationInput; benchmarkB0: Map<string, number>; benchmarkB1: Map<string, number>; classification: Record<string, number> };

const number = (value: unknown): number | null => { const parsed = Number(value); return value !== null && value !== '' && Number.isFinite(parsed) ? parsed : null; };
const date = (value: unknown): string => String(value ?? '').slice(0, 10);
const percentile = (value: number, rows: readonly number[]): number => rows.length === 1 ? .5 : (rows.filter((x) => x < value).length + .5 * (rows.filter((x) => x === value).length - 1)) / (rows.length - 1);
const physical = (root: string, identity: string): Physical => JSON.parse(readFileSync(resolve(root, 'physical-staging', identity.replaceAll('|', '__'), 'partition.json'), 'utf8')) as Physical;
const metadata = (root: string, key: string): any => JSON.parse(readFileSync(resolve(root, 'metadata-staging', key.replaceAll('|', '__'), 'response.json'), 'utf8')).response;
const membershipSnapshotDate = (decisionAt: string): string => {
  const [year, month] = decisionAt.split('-').map(Number);
  return new Date(Date.UTC(year!, month!, 0)).toISOString().slice(0, 10);
};

export function buildStage17aReplay(root: string): Replay {
  const plan = JSON.parse(readFileSync(resolve(root, 'physical-acquisition-plan.v3.json'), 'utf8')) as any;
  const calendar: string[] = [];
  for (let year = 2010; year <= 2017; year += 1) {
    const response = metadata(root, `calendar|${year}`), di = response.fields.indexOf('calendar_date'), ti = response.fields.indexOf('is_trading_day');
    calendar.push(...response.rows.filter((row: string[]) => row[ti] === '1').map((row: string[]) => row[di]));
  }
  const decisionDates = plan.decisionDates as string[];
  const members = new Map<string, string[]>();
  for (const decisionAt of decisionDates) {
    const response = metadata(root, `membership|${membershipSnapshotDate(decisionAt)}`), ci = response.fields.indexOf('code');
    members.set(decisionAt, response.rows.map((row: string[]) => row[ci].slice(3)).sort());
  }
  const closes = new Map<string, Map<string, number>>(), raw = new Map<string, Map<string, { close: number; amount: number | null; tradestatus: string; isST: string }>>();
  const actions = new Map<string, Action[]>(), fundamentals = new Map<string, Fundamental[]>();
  const industries = new Map<string, Map<string, string>>();
  for (const symbol of plan.symbols as string[]) {
    const rawMap = new Map<string, { close: number; amount: number | null; tradestatus: string; isST: string }>(), signalMap = new Map<string, number>(), acts: Action[] = [], funds: Fundamental[] = [];
    for (let year = 2010; year <= 2017; year += 1) {
      const rp = physical(root, `prices_raw|${symbol}|${year}`).value, ri = Object.fromEntries(rp.fields.map((field: string, index: number) => [field, index]));
      for (const row of rp.rows as string[][]) { const close = number(row[ri.close]); if (close !== null) rawMap.set(row[ri.date], { close, amount: number(row[ri.amount]), tradestatus: row[ri.tradestatus], isST: row[ri.isST] }); }
      const sp = physical(root, `prices_qfq_signal|${symbol}|${year}`).value;
      for (const row of sp.rows as string[][]) { const value = number(row[2]); if (value !== null) signalMap.set(row[0], value); }
      const ap = physical(root, `company_actions|${symbol}|${year}`).value as any[];
      for (const row of ap) {
        const exDate = date(row.EX_DIVIDEND_DATE), availableAt = date(row.PLAN_NOTICE_DATE ?? row.NOTICE_DATE), reportDate = date(row.REPORT_DATE);
        if (!exDate || !availableAt || !reportDate) continue;
        acts.push({ symbol, exDate, availableAt, reportDate, cashDividendPerShare: (number(row.PRETAX_BONUS_RMB) ?? 0) / 10,
          stockDividendPerShare: (number(row.BONUS_RATIO) ?? 0) / 10, reserveToStockPerShare: (number(row.IT_RATIO) ?? 0) / 10, totalShares: number(row.TOTAL_SHARES) });
      }
      for (let quarter = 1; quarter <= 4; quarter += 1) {
        const fp = physical(root, `pit_fundamentals|${symbol}|${year}Q${quarter}`).value, row = fp.summary;
        if (!row) continue;
        const availableAt = date(row.NOTICE_DATE ?? row.UPDATE_DATE), reportDate = date(row.REPORTDATE);
        const revenue = number(row.TOTAL_OPERATE_INCOME), profit = number(row.PARENT_NETPROFIT), roe = number(row.WEIGHTAVG_ROE);
        if (availableAt && reportDate && revenue !== null && profit !== null && roe !== null) funds.push({ reportDate, availableAt, revenue, profit, roe });
      }
    }
    raw.set(symbol, rawMap); closes.set(symbol, signalMap); actions.set(symbol, acts.sort((a, b) => a.availableAt.localeCompare(b.availableAt))); fundamentals.set(symbol, funds);
  }
  for (const decisionAt of decisionDates) {
    const response = physical(root, `pit_industry_snapshot|${decisionAt}`).value, ci = response.fields.indexOf('code'), ii = response.fields.indexOf('industry'), ui = response.fields.indexOf('updateDate');
    const map = new Map<string, string>();
    for (const row of response.rows as string[][]) if (row[ui] <= decisionAt && row[ii]) map.set(row[ci].slice(3), row[ii]);
    industries.set(decisionAt, map);
  }
  const factors: FactorEvidence[] = [], targets: TargetSnapshot[] = [];
  for (const decisionAt of decisionDates) {
    const memberList = members.get(decisionAt)!; const decisionIndex = calendar.indexOf(decisionAt); if (decisionIndex < 252) { targets.push({ date: decisionAt, allocations: [] }); continue; }
    const preliminary = memberList.map((symbol) => {
      const price = raw.get(symbol)?.get(decisionAt), industryCode = industries.get(decisionAt)?.get(symbol) ?? null;
      const visibleActions = (actions.get(symbol) ?? []).filter((row) => row.availableAt <= decisionAt);
      const from = new Date(`${decisionAt}T00:00:00Z`); from.setUTCDate(from.getUTCDate() - 365); const fromDate = from.toISOString().slice(0, 10);
      const ttm = visibleActions.filter((row) => row.availableAt > fromDate).reduce((sum, row) => sum + row.cashDividendPerShare, 0);
      const shares = visibleActions.filter((row) => row.totalShares !== null).at(-1)?.totalShares ?? null;
      const signal = closes.get(symbol), p21 = signal?.get(calendar[decisionIndex - 21]!), p252 = signal?.get(calendar[decisionIndex - 252]!);
      const series = calendar.slice(decisionIndex - 250, decisionIndex + 1).map((d) => signal?.get(d)).filter((v): v is number => v !== undefined);
      const returns = series.length === 251 ? series.slice(1).map((v, i) => Math.log(v / series[i]!)) : [];
      const mean = returns.length ? returns.reduce((a, b) => a + b, 0) / returns.length : null;
      const vol = mean === null ? null : Math.sqrt(returns.reduce((sum, v) => sum + (v - mean) ** 2, 0) / (returns.length - 1)) * Math.sqrt(250);
      const amounts = calendar.slice(Math.max(0, decisionIndex - 59), decisionIndex + 1).map((d) => raw.get(symbol)?.get(d)?.amount).filter((v): v is number => v !== null && v !== undefined);
      const avgAmount = amounts.length === 60 ? amounts.reduce((a, b) => a + b, 0) / 60 : null;
      return { symbol, industryCode, dividendYield: price ? ttm / price.close : null, marketCap: price && shares ? price.close * shares : null,
        momentum: p21 && p252 ? p21 / p252 - 1 : null, vol, avgAmount, price, leader: null as number | null };
    });
    const vols = preliminary.flatMap((row) => row.vol === null ? [] : [row.vol]);
    const lowVol = new Map(preliminary.flatMap((row) => row.vol === null ? [] : [[row.symbol, 1 - percentile(row.vol, vols)] as const]));
    for (const group of new Map([...new Set(preliminary.flatMap((row) => row.industryCode ? [row.industryCode] : []))].map((code) => [code, preliminary.filter((row) => row.industryCode === code)])).values()) {
      const periods = [...new Set(group.flatMap((row) => (fundamentals.get(row.symbol) ?? []).filter((f) => f.reportDate.endsWith('-12-31') && f.availableAt <= decisionAt).map((f) => f.reportDate)))].sort().reverse();
      for (const period of periods) {
        const peers = group.flatMap((row) => { const f = (fundamentals.get(row.symbol) ?? []).find((x) => x.reportDate === period && x.availableAt <= decisionAt); return f && row.marketCap !== null && row.avgAmount !== null ? [{ row, f, values: [row.marketCap, f.revenue, f.profit, f.roe, row.avgAmount] }] : []; });
        if (peers.length < 5) continue;
        for (const peer of peers) peer.row.leader = peer.values.reduce((score, value, column) => score + [ .30, .25, .25, .10, .10 ][column]! * percentile(value, peers.map((p) => p.values[column]!)), 0);
        break;
      }
    }
    const complete = preliminary.filter((row) => row.industryCode !== null && row.dividendYield !== null && row.marketCap !== null && row.momentum !== null && lowVol.has(row.symbol) && row.leader !== null);
    const score = new Map(complete.map((row) => [row.symbol, .35 * percentile(row.dividendYield!, complete.map((x) => x.dividendYield!)) + .15 * (1 - percentile(row.marketCap!, complete.map((x) => x.marketCap!))) + .25 * percentile(row.momentum!, complete.map((x) => x.momentum!)) + .15 * percentile(lowVol.get(row.symbol)!, complete.map((x) => lowVol.get(x.symbol)!)) + .10 * percentile(row.leader!, complete.map((x) => x.leader!))]));
    for (const row of preliminary) factors.push({ decisionAt, symbol: row.symbol, industryCode: row.industryCode, dividendYield: row.dividendYield, marketCap: row.marketCap, momentum: row.momentum, lowVol: lowVol.get(row.symbol) ?? null, leader: row.leader, score: score.get(row.symbol) ?? null, complete: score.has(row.symbol) });
    const selection = selectX2q(complete.map((row) => ({ symbol: row.symbol, industryCode: row.industryCode!, score: score.get(row.symbol)! })));
    targets.push({ date: decisionAt, allocations: selection.selected.map((row) => ({ symbol: row.symbol, industryCode: row.industryCode, score: row.score, weight: row.weight })) });
  }
  // Execution engine requires a mark on every exchange day; only suspended/missing bars are carried.
  const executionCloses = new Map<string, Map<string, number>>(), verifiedTradeState = new Map<string, boolean>();
  for (const symbol of plan.symbols as string[]) { const map = new Map<string, number>(); let prior: number | null = null; for (const day of calendar) { const row = raw.get(symbol)?.get(day); if (row) prior = row.close; if (prior !== null) map.set(day, prior); } executionCloses.set(symbol, map); }
  for (const target of targets) for (const row of target.allocations) verifiedTradeState.set(`${row.symbol}|${target.date}`, raw.get(row.symbol)?.get(target.date) !== undefined);
  const corporateActions = [...actions.values()].flat().filter((row) => row.exDate >= calendar[0]! && row.exDate <= calendar.at(-1)!);
  const benchmark = (arm: 'B0'|'B1', code: string): Map<string, number> => new Map((physical(root, `benchmark_total_return|${arm}|${code}`).value as any[]).map((row) => [`${String(row.tradeDate).slice(0, 4)}-${String(row.tradeDate).slice(4, 6)}-${String(row.tradeDate).slice(6, 8)}`, Number(row.close)]));
  const missingDecisionPrices = decisionDates.reduce((sum, decisionAt) => sum + (members.get(decisionAt) ?? []).filter((symbol) => !raw.get(symbol)?.has(decisionAt)).length, 0);
  const selectedExecutionEvidenceMissing = targets.reduce((sum, target) => sum + target.allocations.filter((row) => !raw.get(row.symbol)?.has(target.date)).length, 0);
  const b0 = benchmark('B0', 'H00300'), b1 = benchmark('B1', 'H20269');
  const missingBenchmarkDates = calendar.filter((day) => !b0.has(day) || !b1.has(day)).length;
  const classification = { expectedIdentities: decisionDates.length * 300, complete: factors.filter((row) => row.complete).length, selected: targets.reduce((sum, row) => sum + row.allocations.length, 0), insufficientDates: targets.filter((row) => row.allocations.length === 0).length, missingDecisionPrices, selectedExecutionEvidenceMissing, missingBenchmarkDates };
  return { calendar, decisionDates, targets, factors, input: { calendar, closes: executionCloses, b1Close: b1, targets, actions: corporateActions, verifiedTradeState }, benchmarkB0: b0, benchmarkB1: b1, classification };
}
