#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

type Partition = { domain: string; identity: string; provider: string; endpoint: string; query: Record<string, string> };
type Plan = { partitions: Partition[]; denominators: { physicalPartitions: number; byDomain: Record<string, number> }; identitySetSha256: string; [key: string]: unknown };

const BACKEND = resolve(import.meta.dirname, '../../..');
const ROOT = resolve(BACKEND, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017');
const V1_SHA256 = 'b77700c4a86263a8127f775ab3ece98f412de34e56deda50ed60381ba5df6da4';
const ADDENDUM_SHA256 = '764569b133f01d6dd61332d26507753d8e2142b586f524063bf59544bb602a99';
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const row = value as Record<string, unknown>;
    return `{${Object.keys(row).sort().map((key) => `${JSON.stringify(key)}:${canonical(row[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
};
const source = readFileSync(resolve(ROOT, 'physical-acquisition-plan.json'));
if (sha(source) !== V1_SHA256) throw new Error('STAGE17A_PHYSICAL_PLAN_V1_MISMATCH');
const plan = JSON.parse(source.toString('utf8')) as Plan;
if (plan.partitions.length !== 33_327 || plan.denominators.physicalPartitions !== 33_327) throw new Error('STAGE17A_PHYSICAL_DENOMINATOR_MISMATCH');

const partitions = plan.partitions.map((row): Partition => {
  const [domain, symbol, period] = row.identity.split('|');
  if (domain === 'pit_fundamentals') {
    const year = Number(period!.slice(0, 4));
    const quarter = Number(period!.slice(-1));
    const month = String(quarter * 3).padStart(2, '0');
    const day = quarter === 1 || quarter === 4 ? '31' : '30';
    return {
      ...row,
      provider: 'eastmoney_public_datacenter+eastmoney_public_capital_history',
      endpoint: 'RPT_LICO_FN_CPD+RPT_DMSK_FN_CASHFLOW+CapitalStockStructure/PageAjax',
      query: { securityCode: symbol!, reportDate: `${year}-${month}-${day}` },
    };
  }
  if (domain === 'company_actions') {
    return {
      ...row,
      provider: 'eastmoney_public_datacenter',
      endpoint: 'RPT_SHAREBONUS_DET',
      query: { securityCode: symbol!, reportYear: period! },
    };
  }
  if (domain === 'prices_qfq_signal') {
    return {
      ...row,
      provider: 'derived_from_baostock_raw_and_verified_actions',
      endpoint: 'derive_signal_total_return_series',
      query: { code: row.query.code!, from: row.query.from!, to: row.query.to!, basis: 'raw_plus_explicit_actions' },
    };
  }
  return row;
});
const identitySetSha256 = sha(canonical(partitions.map((row) => row.identity)));
if (identitySetSha256 !== plan.identitySetSha256) throw new Error('STAGE17A_PHYSICAL_IDENTITY_SET_DRIFT');
const output = {
  ...plan,
  schemaVersion: 'dlv3.stage17a-physical-acquisition-plan.v2',
  status: 'PHYSICAL_DENOMINATOR_SUPERSEDED_SOURCE_ONLY_BEFORE_VALUE_OPEN',
  supersedesSha256: V1_SHA256,
  sourceCapabilityAddendumSha256: ADDENDUM_SHA256,
  generatedAt: '2026-10-29T01:35:00Z',
  partitions,
  identitySetSha256,
  counters: { providerRequestsBeforePlan: 118, valueOpens: 0, holdoutReads: 0 },
};
const bytes = `${JSON.stringify(output, null, 2)}\n`;
const target = resolve(ROOT, 'physical-acquisition-plan.v2.json');
if (existsSync(target)) {
  if (readFileSync(target, 'utf8') !== bytes) throw new Error('STAGE17A_PHYSICAL_PLAN_V2_IMMUTABLE');
} else writeFileSync(target, bytes, { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ output: target, sha256: sha(bytes), identitySetSha256, partitions: partitions.length, valueOpens: 0 })}\n`);
