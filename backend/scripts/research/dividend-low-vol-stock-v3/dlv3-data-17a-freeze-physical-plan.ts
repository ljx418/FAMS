#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

type Request = { domain: string; provider: string; endpoint: string; partitionKey: string; query: Record<string, string> };
type MetadataPlan = { requests: Request[]; requestIdentitySetSha256: string; expectedRequestCount: number };
type Envelope = { request: Request; response: Record<string, unknown>; responseSha256: string; planSha256: string; authorizationSha256: string };
type Partition = { domain: string; identity: string; provider: string; endpoint: string; query: Record<string, string> };

const BACKEND_ROOT = resolve(import.meta.dirname, '../../..');
const ROOT = resolve(BACKEND_ROOT, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017');
const METADATA_PLAN_SHA256 = 'dc8d107313137bb872dd9d195e042f3697f8a530e71b941e7b106a3461e270e6';
const AUTHORIZATION_SHA256 = '0e3d98d83684cc14c2f3f33468c994883c052d397e27cdedff84f5c1aeaa3d1c';
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonicalJson = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  if (value !== null && typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort().map((key) => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};
const responsePath = (key: string): string => resolve(ROOT, 'metadata-staging', key.replaceAll('|', '__').replaceAll('/', '_'), 'response.json');
const planBytes = readFileSync(resolve(ROOT, 'metadata-request-plan.json'));
if (sha(planBytes) !== METADATA_PLAN_SHA256) throw new Error('STAGE17A_METADATA_PLAN_MISMATCH');
const metadataPlan = JSON.parse(planBytes.toString('utf8')) as MetadataPlan;
if (metadataPlan.expectedRequestCount !== 111 || metadataPlan.requests.length !== 111) throw new Error('STAGE17A_METADATA_DENOMINATOR_MISMATCH');

const metadataManifest: Array<{ partitionKey: string; sha256: string; responseSha256: string }> = [];
const envelopes = new Map<string, Envelope>();
for (const request of metadataPlan.requests) {
  const path = responsePath(request.partitionKey);
  if (!existsSync(path)) throw new Error(`STAGE17A_METADATA_EXACT_SET_MISSING:${request.partitionKey}`);
  const bytes = readFileSync(path);
  const envelope = JSON.parse(bytes.toString('utf8')) as Envelope;
  if (canonicalJson(envelope.request) !== canonicalJson(request)
    || envelope.planSha256 !== METADATA_PLAN_SHA256
    || envelope.authorizationSha256 !== AUTHORIZATION_SHA256
    || !/^[0-9a-f]{64}$/.test(envelope.responseSha256)) {
    throw new Error(`STAGE17A_METADATA_RESPONSE_DRIFT:${request.partitionKey}`);
  }
  metadataManifest.push({ partitionKey: request.partitionKey, sha256: sha(bytes), responseSha256: envelope.responseSha256 });
  envelopes.set(request.partitionKey, envelope);
}

const tradingDates: string[] = [];
for (let year = 2010; year <= 2017; year += 1) {
  const response = envelopes.get(`calendar|${year}`)!.response as { fields: string[]; rows: string[][] };
  const dateIndex = response.fields.indexOf('calendar_date');
  const tradingIndex = response.fields.indexOf('is_trading_day');
  if (dateIndex < 0 || tradingIndex < 0 || response.rows.length < 365) throw new Error(`STAGE17A_CALENDAR_INVALID:${year}`);
  tradingDates.push(...response.rows.filter((row) => row[tradingIndex] === '1').map((row) => row[dateIndex]!));
}
const decisionDates: string[] = [];
for (let year = 2010; year <= 2017; year += 1) {
  for (let month = 1; month <= 12; month += 1) {
    const prefix = `${year}-${String(month).padStart(2, '0')}`;
    const hits = tradingDates.filter((date) => date.startsWith(prefix));
    if (hits.length === 0) throw new Error(`STAGE17A_DECISION_MONTH_EMPTY:${prefix}`);
    decisionDates.push(hits.at(-1)!);
  }
}
if (decisionDates.length !== 96 || new Set(decisionDates).size !== 96) throw new Error('STAGE17A_DECISION_DATE_DENOMINATOR_MISMATCH');

const membershipRows: Array<{ queryDate: string; effectiveDate: string; symbol: string; providerCode: string; name: string }> = [];
for (const request of metadataPlan.requests.filter((row) => row.domain === 'historical_csi300_membership')) {
  const response = envelopes.get(request.partitionKey)!.response as { fields: string[]; rows: string[][]; errorCode: string };
  if (response.errorCode !== '0' || response.rows.length !== 300) throw new Error(`STAGE17A_MEMBERSHIP_COUNT_MISMATCH:${request.partitionKey}`);
  const update = response.fields.indexOf('updateDate');
  const code = response.fields.indexOf('code');
  const name = response.fields.indexOf('code_name');
  for (const row of response.rows) {
    const queryDate = request.query.date!;
    if (row[update]! > queryDate || !/^(sh|sz)\.[0-9]{6}$/.test(row[code]!)) throw new Error(`STAGE17A_MEMBERSHIP_PIT_INVALID:${request.partitionKey}`);
    membershipRows.push({ queryDate, effectiveDate: row[update]!, symbol: row[code]!.slice(3), providerCode: row[code]!, name: row[name]! });
  }
}
if (membershipRows.length !== 28_800) throw new Error('STAGE17A_MEMBERSHIP_DENOMINATOR_MISMATCH');
const symbols = [...new Set(membershipRows.map((row) => row.symbol))].sort();
const providerBySymbol = new Map(membershipRows.map((row) => [row.symbol, row.providerCode]));

const partitions: Partition[] = [];
for (const symbol of symbols) {
  const providerCode = providerBySymbol.get(symbol)!;
  partitions.push({ domain: 'security_master', identity: `security_master|${symbol}`, provider: 'baostock_public_api', endpoint: 'query_stock_basic', query: { code: providerCode } });
  for (let year = 2010; year <= 2017; year += 1) {
    const from = `${year}-01-01`, to = `${year}-12-31`;
    partitions.push(
      { domain: 'prices_raw', identity: `prices_raw|${symbol}|${year}`, provider: 'baostock_public_api', endpoint: 'query_history_k_data_plus', query: { code: providerCode, from, to, adjustflag: '3' } },
      { domain: 'prices_qfq_signal', identity: `prices_qfq_signal|${symbol}|${year}`, provider: 'baostock_public_api', endpoint: 'query_history_k_data_plus', query: { code: providerCode, from, to, adjustflag: '2' } },
      { domain: 'company_actions', identity: `company_actions|${symbol}|${year}`, provider: 'baostock_public_api', endpoint: 'query_dividend_data', query: { code: providerCode, year: String(year), yearType: 'report' } },
    );
    for (let quarter = 1; quarter <= 4; quarter += 1) {
      partitions.push({ domain: 'pit_fundamentals', identity: `pit_fundamentals|${symbol}|${year}Q${quarter}`, provider: 'baostock_public_api', endpoint: 'query_profit_data+query_cash_flow_data', query: { code: providerCode, year: String(year), quarter: String(quarter) } });
    }
  }
}
for (const date of decisionDates) {
  partitions.push({ domain: 'pit_industry_snapshot', identity: `pit_industry_snapshot|${date}`, provider: 'baostock_public_api', endpoint: 'query_stock_industry', query: { date } });
}
partitions.sort((left, right) => left.identity.localeCompare(right.identity));
const counts = Object.fromEntries([...new Set(partitions.map((row) => row.domain))].sort().map((domain) => [domain, partitions.filter((row) => row.domain === domain).length]));
const identitySetSha256 = sha(canonicalJson(partitions.map((row) => row.identity)));
const output = {
  schemaVersion: 'dlv3.stage17a-physical-acquisition-plan.v1',
  status: 'PHYSICAL_DENOMINATOR_FROZEN_BEFORE_VALUE_OPEN',
  stageId: 'DLV3-STAGE17A', attempt: 'C0',
  generatedAt: '2026-10-29T00:46:43Z',
  window: { from: '2010-01-01', to: '2017-12-31' },
  metadataPlanSha256: METADATA_PLAN_SHA256,
  metadataRequestIdentitySetSha256: metadataPlan.requestIdentitySetSha256,
  metadataManifest: metadataManifest.sort((a, b) => a.partitionKey.localeCompare(b.partitionKey)),
  metadataManifestSha256: sha(canonicalJson(metadataManifest.sort((a, b) => a.partitionKey.localeCompare(b.partitionKey)))),
  denominators: {
    tradingDates: tradingDates.length, decisionDates: decisionDates.length,
    membershipSnapshots: 96, membershipRows: membershipRows.length,
    unionSymbols: symbols.length, physicalPartitions: partitions.length,
    byDomain: counts,
  },
  decisionDates, symbols, identitySetSha256, partitions,
  counters: { providerRequestsBeforePlan: 112, valueOpens: 0, holdoutReads: 0 },
};
const bytes = `${JSON.stringify(output, null, 2)}\n`;
const outputPath = resolve(ROOT, 'physical-acquisition-plan.json');
if (existsSync(outputPath)) {
  if (readFileSync(outputPath, 'utf8') !== bytes) throw new Error('STAGE17A_PHYSICAL_PLAN_IMMUTABLE');
} else {
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, bytes, { encoding: 'utf8', flag: 'wx' });
}
process.stdout.write(`${JSON.stringify({
  status: output.status, output: outputPath, planSha256: sha(bytes),
  identitySetSha256, denominators: output.denominators, counters: output.counters,
})}\n`);

