import { createHash } from 'node:crypto';
import { membersOn, type MembershipInterval } from '../../data/l1-identities.js';
import type { FieldFacts, IndustryFact, IndustryInterval, MasterFact, PriceRow } from '../../data/l1-field-evaluation.js';
import { membershipDigest } from './decision-evaluation.js';

export type SealedDecisionBytes = { bytes: Uint8Array; sha256: string; byteLength: number };
const hash = (x: Uint8Array | string) => createHash('sha256').update(x).digest('hex');
const isDay = (x: unknown): x is string => typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/u.test(x) &&
  Number.isFinite(Date.parse(x)) && new Date(x).toISOString().slice(0, 10) === x;
const numeric = (x: unknown) => x === null || (typeof x === 'number' && Number.isFinite(x));
function matches(entry: SealedDecisionBytes, maxBytes: number): boolean {
  return entry.byteLength === entry.bytes.length && entry.byteLength > 0 && entry.byteLength <= maxBytes &&
    /^[0-9a-f]{64}$/u.test(entry.sha256) && hash(entry.bytes) === entry.sha256;
}
function parse<T>(entry: SealedDecisionBytes, key: string, maxBytes = 16 * 1024 * 1024): T {
  if (!matches(entry, maxBytes)) throw new Error(`C1T_DECISION_SOURCE_IDENTITY:${key}`);
  return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(entry.bytes)) as T;
}
function add<T>(m: Map<string, T[]>, symbol: string, row: T) {
  const current = m.get(symbol);
  if (current) current.push(row); else m.set(symbol, [row]);
}

/** Applies the admitted 155 decision projection without files, network or scoring. */
export function projectDecisionMarketFacts(input: {
  decisionAt: string; expectedMembers: number; membershipSha256: string; scoringCalendarSha256: string;
  membership: SealedDecisionBytes; prices: SealedDecisionBytes; master: SealedDecisionBytes;
  industry: SealedDecisionBytes; industryV2: SealedDecisionBytes; scoreCalendar: SealedDecisionBytes;
}) {
  const { decisionAt } = input;
  if (!isDay(decisionAt)) throw new Error('C1T_MARKET_DECISION_CLOCK');
  const { intervals: full } = parse<{ intervals: MembershipInterval[] }>(input.membership, 'membership');
  if (!Array.isArray(full)) throw new Error('C1T_MARKET_MEMBERSHIP_SCHEMA');
  const active = membersOn(full, decisionAt);
  if (!active || active.length !== input.expectedMembers || new Set(active).size !== active.length ||
      active.some(s => !/^\d{6}$/u.test(s)) || membershipDigest(active) !== input.membershipSha256) {
    throw new Error('C1T_MARKET_MEMBERSHIP_IDENTITY');
  }
  const { effectiveFrom, memberCount } = full.find(row => row.members === active)!;
  if (!isDay(effectiveFrom) || memberCount !== active.length) throw new Error('C1T_MARKET_MEMBERSHIP_SCHEMA');
  const members = [...active].sort();
  const memberSet = new Set(members);
  const intervals: MembershipInterval[] = [{ effectiveFrom, effectiveTo: decisionAt, memberCount, members }];

  const scoreCal = parse<{ rows?: { date: string }[] }>(input.scoreCalendar, 'calendar');
  if (!Array.isArray(scoreCal.rows)) throw new Error('C1T_MARKET_CALENDAR_SCHEMA');
  if (scoreCal.rows.some(row => !isDay(row.date))) throw new Error('C1T_MARKET_CALENDAR_SCHEMA');
  const visibleCalendar = scoreCal.rows.map(row => row.date).filter(day => day <= decisionAt).sort();
  const scoreWindowDates = visibleCalendar.slice(-251);
  if (scoreWindowDates.length !== 251 || scoreWindowDates.at(-1) !== decisionAt ||
      new Set(scoreWindowDates).size !== 251 || hash(JSON.stringify(scoreWindowDates)) !== input.scoringCalendarSha256) {
    throw new Error('C1T_MARKET_CALENDAR_IDENTITY');
  }

  const priceEnvelope = parse<Array<{ symbol: string; rows: PriceRow[] }>>(input.prices, 'prices', 96 * 1024 * 1024);
  if (!Array.isArray(priceEnvelope)) throw new Error('C1T_MARKET_PRICE_SCHEMA');
  const prices: FieldFacts['prices'] = new Map();
  const year = Number(decisionAt.slice(0, 4));
  for (const entry of priceEnvelope) {
    if (!memberSet.has(entry.symbol)) continue;
    if (prices.has(entry.symbol) || !Array.isArray(entry.rows)) throw new Error(`C1T_MARKET_PRICE_CONFLICT:${entry.symbol}`);
    const visible: PriceRow[] = [];
    const seen = new Set<string>();
    for (const row of entry.rows) {
      if (!isDay(row.date)) throw new Error(`C1T_MARKET_PRICE_SCHEMA:${entry.symbol}`);
      if (row.date > decisionAt) continue;
      if (seen.has(row.date) || !numeric(row.close) || !numeric(row.amount) ||
          ![null, '0', '1'].includes(row.tradestatus) || ![null, '0', '1'].includes(row.isST)) {
        throw new Error(`C1T_MARKET_PRICE_CONFLICT:${entry.symbol}`);
      }
      seen.add(row.date);
      visible.push({ date: row.date, close: row.close, amount: row.amount,
        tradestatus: row.tradestatus, isST: row.isST });
    }
    visible.sort((a, b) => a.date.localeCompare(b.date));
    const tail = new Set([
      ...visible.filter(r => r.close !== null).slice(-250).map(r => r.date),
      ...visible.filter(r => r.amount !== null).slice(-60).map(r => r.date),
    ]);
    prices.set(entry.symbol, new Map(visible.filter(r => r.date === decisionAt || tail.has(r.date) ||
      (r.date >= `${year - 3}-01-01` && r.date < `${year}-01-01` && r.close !== null)).map(r => [r.date, r])));
  }

  const master: FieldFacts['master'] = new Map();
  const masterRows = parse<MasterFact[]>(input.master, 'master');
  if (!Array.isArray(masterRows)) throw new Error('C1T_MARKET_MASTER_SCHEMA');
  for (const m of masterRows) {
    if (!memberSet.has(m.symbol)) continue;
    if (master.has(m.symbol)) throw new Error(`C1T_MARKET_MASTER_CONFLICT:${m.symbol}`);
    if (!isDay(m.ipoDate) || m.ipoDate > decisionAt || (m.outDate && !isDay(m.outDate))) continue;
    master.set(m.symbol, { symbol: m.symbol, code: m.code, type: m.type, ipoDate: m.ipoDate,
      outDate: m.outDate && m.outDate <= decisionAt ? m.outDate : null });
  }
  const industry: FieldFacts['industry'] = new Map();
  const industryRows = parse<IndustryFact[]>(input.industry, 'industry');
  if (!Array.isArray(industryRows)) throw new Error('C1T_MARKET_INDUSTRY_SCHEMA');
  for (const row of industryRows) {
    if (!memberSet.has(row.symbol)) continue;
    if (!isDay(row.updateDate)) throw new Error(`C1T_MARKET_INDUSTRY_CLOCK:${row.symbol}`);
    if (row.updateDate <= decisionAt) {
      add(industry, row.symbol, { symbol: row.symbol, industry: row.industry, industryCode: row.industryCode, updateDate: row.updateDate });
    }
  }
  const industryIntervals = new Map<string, IndustryInterval[]>();
  const v2 = parse<{ intervals?: IndustryInterval[] }>(input.industryV2, 'industryV2');
  if (!Array.isArray(v2.intervals)) throw new Error('C1T_MARKET_INDUSTRY_SCHEMA');
  for (const row of v2.intervals) {
    if (!memberSet.has(row.symbol)) continue;
    if (!isDay(row.availableAt) || !isDay(row.effectiveFrom) ||
        (row.effectiveTo !== null && !isDay(row.effectiveTo))) throw new Error(`C1T_MARKET_INDUSTRY_CLOCK:${row.symbol}`);
    if (row.availableAt <= decisionAt && row.effectiveFrom <= decisionAt) {
      add(industryIntervals, row.symbol, { symbol: row.symbol, industryCode: row.industryCode, industryName: row.industryName,
        effectiveFrom: row.effectiveFrom, availableAt: row.availableAt,
        effectiveTo: isDay(row.effectiveTo) && row.effectiveTo <= decisionAt ? row.effectiveTo : null });
    }
  }
  return { members, intervals, scoreWindowDates, prices, master, industry, industryIntervals };
}
