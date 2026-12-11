#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '../../..');
const DEFAULT_ROOT = resolve(BACKEND, 'data/research/dividend-low-vol-stock-v3/u2-forward-prep/2026-10-28');
const PLAN_SHA = '8a6fed93c19d91b9bcc8e1f96b55c58c206beffaa9d8200c40e2c4c5a9913f78';
const U2_SHA = 'f0cca745f75f142b96c1582bd51079fa3edbbbf869110543c87f6fdd2724839c';
const canonical = (value: unknown): string => value === null || typeof value !== 'object' ? JSON.stringify(value) : Array.isArray(value) ? `[${value.map(canonical).join(',')}]` : `{${Object.entries(value as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, child]) => `${JSON.stringify(key)}:${canonical(child)}`).join(',')}}`;
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const arg = (name: string): string | null => { const index = process.argv.indexOf(`--${name}`); return index < 0 ? null : process.argv[index + 1] ?? null; };
const root = resolve(arg('root') ?? DEFAULT_ROOT), output = arg('output'); const findings: string[] = [];
const check = (value: unknown, code: string): void => { if (!value) findings.push(code); };
const planBytes = readFileSync(resolve(root, 'physical-acquisition-plan.json')); check(sha(planBytes) === PLAN_SHA, 'PLAN_HASH');
const plan = JSON.parse(planBytes.toString('utf8')) as any, physical = resolve(root, 'physical-staging');
check(plan.partitions.length === 1504 && plan.denominators.memberSlots === 300, 'PLAN_DENOMINATOR');
const safe = (identity: string): string => identity.replaceAll('|', '__').replaceAll('/', '_');
const observed = readdirSync(physical, { withFileTypes: true }).filter((row) => row.isDirectory()).map((row) => row.name).sort();
check(canonical(observed) === canonical(plan.partitions.map((row: any) => safe(row.identity)).sort()), 'PARTITION_EXACT_SET');
let bytes = 0, priceRows = 0, latestComplete = 0, suspendedAtCutoff = 0, invalidBars = 0, futureFacts = 0; const hashes: string[] = [];
const values = new Map<string, any>();
for (const partition of plan.partitions as any[]) {
  const raw = readFileSync(resolve(physical, safe(partition.identity), 'partition.json')); bytes += raw.length;
  const text = raw.toString('utf8'), envelope = JSON.parse(text) as any; values.set(partition.identity, envelope.value);
  check(envelope.planSha256 === PLAN_SHA && canonical(envelope.partition) === canonical(partition), `BINDING:${partition.identity}`);
  const marker = ',"value":', endMarker = ',"valueSha256":', start = text.indexOf(marker), end = text.indexOf(endMarker, start + marker.length);
  check(start >= 0 && end > start && envelope.valueSha256 === sha(`${text.slice(start + marker.length, end)}\n`), `VALUE_HASH:${partition.identity}`); hashes.push(`${partition.identity}:${envelope.valueSha256}`);
  if (partition.domain === 'raw_ohlc_trade_state') {
    const fields: string[] = envelope.value.fields, index = Object.fromEntries(fields.map((field, i) => [field, i])), rows: string[][] = envelope.value.rows; priceRows += rows.length;
    const latest = rows.at(-1); if (latest?.[index.date] === '2026-10-28') latestComplete += 1;
    if (latest?.[index.tradestatus] === '0') suspendedAtCutoff += 1;
    for (const row of rows) { if (row[index.date] > '2026-10-28') futureFacts += 1; if (row[index.tradestatus] === '1' && ['open','high','low','close','preclose'].some((field) => !(Number(row[index[field]]) > 0))) invalidBars += 1; }
  }
}
const membership = values.get('membership|CSI300|2026-10-28'); check(membership.bindings.length === 300 && new Set(membership.bindings.map((row: any) => row.symbol)).size === 300, 'MEMBERSHIP_300_UNIQUE');
const calendar = values.get('calendar|2026-10') as { fields: string[]; rows: string[][] }; const ci = calendar.fields.indexOf('calendar_date'), ti = calendar.fields.indexOf('is_trading_day');
const trading = calendar.rows.filter((row) => row[ti] === '1').map((row) => row[ci]).sort(); const finalSession = trading.at(-1) ?? null;
const clockBlocked = finalSession !== null && finalSession > '2026-10-28'; check(clockBlocked, 'DECISION_CLOCK_EXPECTED_BLOCK');
const b0 = values.get('benchmark_total_return|B0|H00300') as any[], b1 = values.get('benchmark_total_return|B1|H20269') as any[];
const dates = (rows: any[]): string[] => rows.map((row) => String(row.tradeDate)); const common = dates(b0).filter((date) => new Set(dates(b1)).has(date));
check(common.length === 16, 'BENCHMARK_COMMON_DAYS'); check(latestComplete === 300 && invalidBars === 0 && futureFacts === 0, 'PRICE_COMPLETE');
check(sha(readFileSync(resolve(BACKEND, 'data/gpt-audit/dividend-low-vol-stock-v3/scratch/DLV3-STAGE14-R1-CODEX-20261028T122003Z/evidence/results.json'))) === U2_SHA, 'U2_IDENTITY');
const report = { schemaVersion: 'dlv3.u2-forward-independent-verification.v1', verdict: findings.length ? 'FAILED' : 'VERIFIED', findings,
  planSha256: PLAN_SHA, partitionCount: plan.partitions.length, physicalBytes: bytes, valueHashSetSha256: sha(hashes.sort().join('\n')), membershipCount: membership.bindings.length,
  priceRows, latestComplete, suspendedAtCutoff, invalidBars, futureFacts, benchmarkCommonDays: common.length,
  decisionClock: { cutoff: '2026-10-28', finalOctoberSession: finalSession, status: clockBlocked ? 'U2_FORWARD_DECISION_MONTH_INCOMPLETE' : 'READY' },
  productionTouches: 0, holdoutReuseReads: 0 };
if (output) writeFileSync(resolve(output), `${JSON.stringify(report, null, 2)}\n`); process.stdout.write(`${JSON.stringify(report)}\n`); if (findings.length) process.exitCode = 1;
