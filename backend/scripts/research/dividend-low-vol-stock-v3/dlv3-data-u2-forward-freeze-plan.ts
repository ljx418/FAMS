#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '../../..');
const ROOT = resolve(BACKEND, 'data/research/dividend-low-vol-stock-v3/u2-forward-prep/2026-10-28');
const TARGET = resolve(ROOT, 'physical-acquisition-plan.json');
const CONTRACT_SHA256 = '55389ec379d34fbbd46d8837a7a194ad6abab4d35a1c933dd52000a446925baa';
const HANDOFF_SHA256 = 'ff98952b10f1dcd12a0b0bce1ffb048cc01e6a39801811894ba9d8171af43bcc';
const U2_RESULT_SHA256 = 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c';

const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return `{${Object.keys(row).sort().map((key) => `${JSON.stringify(key)}:${canonical(row[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};
const sha256 = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const slots = Array.from({ length: 300 }, (_, index) => `member-slot-${String(index + 1).padStart(3, '0')}`);
const partitions: Array<Record<string, unknown>> = [
  { identity: 'membership|CSI300|2026-10-28', domain: 'membership', provider: 'baostock_public_api', endpoint: 'query_hs300_stocks', query: { date: '2026-10-28' } },
  { identity: 'calendar|2026-10', domain: 'calendar', provider: 'baostock_public_api', endpoint: 'query_trade_dates', query: { from: '2026-10-01', to: '2026-10-31' } },
  ...slots.flatMap((slot) => [
    { identity: `raw_ohlc_trade_state|${slot}`, domain: 'raw_ohlc_trade_state', provider: 'baostock_public_api', endpoint: 'query_history_k_data_plus', query: { memberSlot: slot, from: '2021-01-01', to: '2026-10-28', adjustflag: '3', fields: 'date,code,open,high,low,close,preclose,volume,amount,tradestatus,isST,adjustflag' } },
    { identity: `pit_fundamentals|${slot}`, domain: 'pit_fundamentals', provider: 'eastmoney_public_datacenter', endpoint: 'RPT_LICO_FN_CPD+RPT_DMSK_FN_CASHFLOW', query: { memberSlot: slot, reportDateFrom: '2019-01-01', reportDateTo: '2026-09-30', availabilityCeiling: '2026-10-28' } },
    { identity: `pit_industry|${slot}`, domain: 'pit_industry', provider: 'baostock_public_api', endpoint: 'query_stock_industry', query: { memberSlot: slot, date: '2026-10-28' } },
    { identity: `company_actions|${slot}`, domain: 'company_actions', provider: 'eastmoney_public_datacenter', endpoint: 'RPT_SHAREBONUS_DET', query: { memberSlot: slot, reportDateFrom: '2018-01-01', reportDateTo: '2026-10-28', availabilityCeiling: '2026-10-28' } },
    { identity: `security_master|${slot}`, domain: 'security_master', provider: 'baostock_public_api', endpoint: 'query_stock_basic', query: { memberSlot: slot } },
  ]),
  { identity: 'benchmark_total_return|B0|H00300', domain: 'benchmark_total_return', provider: 'csindex_official_public', endpoint: 'index-perf', query: { code: 'H00300', from: '2026-10-01', to: '2026-10-28' } },
  { identity: 'benchmark_total_return|B1|H20269', domain: 'benchmark_total_return', provider: 'csindex_official_public', endpoint: 'index-perf', query: { code: 'H20269', from: '2026-10-01', to: '2026-10-28' } },
].sort((a, b) => String(a.identity).localeCompare(String(b.identity)));

const byDomain = Object.fromEntries([...new Set(partitions.map((row) => String(row.domain)))].sort().map((domain) => [domain, partitions.filter((row) => row.domain === domain).length]));
const identitySet = partitions.map((row) => row.identity);
const plan = {
  schemaVersion: 'dlv3.u2-forward-physical-plan.v1',
  stage: 'U2-FWD-PREP',
  attempt: 'C0',
  status: 'PHYSICAL_DENOMINATOR_FROZEN_BEFORE_CURRENT_VALUE_OPEN',
  owner: 'Codex',
  generatedAt: '2026-10-29T00:00:00+08:00',
  maximumFactDate: '2026-10-28',
  priceWarmupFrom: '2021-01-01',
  finalHoldoutReuseAllowed: false,
  immutableInputs: { contractSha256: CONTRACT_SHA256, handoffSha256: HANDOFF_SHA256, u2ResultSha256: U2_RESULT_SHA256 },
  membershipSlots: slots,
  slotBindingRule: 'sort unique six-digit CSI300 symbols ascending; bind one-to-one to member-slot-001..300; missing, duplicate, extra or non-A-share symbol fails closed',
  decisionClock: {
    rule: 'monthly final completed trading session; never off-cycle',
    completedPostHoldoutDecisionAtCutoff: null,
    reason: '2026-10 calendar month is incomplete at 2026-10-28 cutoff; 2026-09-30 belongs to the exposed final holdout and is not reused as promotion evidence',
  },
  partitions,
  denominators: { physicalPartitions: partitions.length, memberSlots: 300, byDomain },
  identitySetSha256: sha256(canonical(identitySet)),
  countersAtFreeze: { currentValueOpens: 0, networkCalls: 0, productionReads: 0, holdoutReuseReads: 0 },
};
const bytes = `${JSON.stringify(plan, null, 2)}\n`;
mkdirSync(ROOT, { recursive: true });
if (existsSync(TARGET)) {
  if (readFileSync(TARGET, 'utf8') !== bytes) throw new Error('U2_FORWARD_PHYSICAL_PLAN_IMMUTABLE');
} else writeFileSync(TARGET, bytes, { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ path: TARGET, sha256: sha256(bytes), identitySetSha256: plan.identitySetSha256, partitions: partitions.length, currentValueOpens: 0 })}\n`);
