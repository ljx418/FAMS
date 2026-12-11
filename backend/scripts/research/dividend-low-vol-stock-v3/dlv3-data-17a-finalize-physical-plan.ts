#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const BACKEND = resolve(import.meta.dirname, '../../..');
const ROOT = resolve(BACKEND, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017');
const V2_SHA = '84a27424042c2b07ba73e54a50154d1d8b9ac5b6111d428cff9af6df41d3ab13';
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const canonical = (value: unknown): string => {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') { const r = value as Record<string, unknown>; return `{${Object.keys(r).sort().map((k) => `${JSON.stringify(k)}:${canonical(r[k])}`).join(',')}}`; }
  return JSON.stringify(value);
};
const source = readFileSync(resolve(ROOT, 'physical-acquisition-plan.v2.json'));
if (sha(source) !== V2_SHA) throw new Error('STAGE17A_PHYSICAL_PLAN_V2_MISMATCH');
const v2 = JSON.parse(source.toString('utf8')) as any;
const additions = [
  { domain: 'benchmark_total_return', identity: 'benchmark_total_return|B0|H00300', provider: 'csindex_official_public', endpoint: 'index-perf', query: { code: 'H00300', from: '2010-01-01', to: '2017-12-31' } },
  { domain: 'benchmark_total_return', identity: 'benchmark_total_return|B1|H20269', provider: 'csindex_official_public', endpoint: 'index-perf', query: { code: 'H20269', from: '2010-01-01', to: '2017-12-31' } },
];
const partitions = [...v2.partitions, ...additions].sort((a, b) => a.identity.localeCompare(b.identity));
if (new Set(partitions.map((r: any) => r.identity)).size !== 33_329) throw new Error('STAGE17A_FINAL_IDENTITY_DUPLICATE');
const output = { ...v2, schemaVersion: 'dlv3.stage17a-physical-acquisition-plan.v3', status: 'FINAL_PHYSICAL_DENOMINATOR_FROZEN_BEFORE_VALUE_OPEN',
  supersedesSha256: V2_SHA, generatedAt: '2026-10-29T02:05:00Z', partitions,
  identitySetSha256: sha(canonical(partitions.map((r: any) => r.identity))),
  denominators: { ...v2.denominators, physicalPartitions: 33_329, byDomain: { ...v2.denominators.byDomain, benchmark_total_return: 2 } },
  counters: { providerRequestsBeforePlan: 668, valueOpens: 0, holdoutReads: 0 } };
const bytes = `${JSON.stringify(output, null, 2)}\n`, target = resolve(ROOT, 'physical-acquisition-plan.v3.json');
if (existsSync(target)) { if (readFileSync(target, 'utf8') !== bytes) throw new Error('STAGE17A_PHYSICAL_PLAN_V3_IMMUTABLE'); }
else writeFileSync(target, bytes, { flag: 'wx' });
process.stdout.write(`${JSON.stringify({ output: target, sha256: sha(bytes), identitySetSha256: output.identitySetSha256, physicalPartitions: 33329, valueOpens: 0 })}\n`);
