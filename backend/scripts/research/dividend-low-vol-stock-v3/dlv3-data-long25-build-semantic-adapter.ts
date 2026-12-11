#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { deriveAnnualCfoToNp, semanticIdentity, type Long25FundamentalPartition } from '../../../src/research/dividend-low-vol-stock-v3/long25-replay/semantic-adapter.js';

const workspace = resolve(import.meta.dirname, '../../../..');
const backend = resolve(workspace, 'backend');
const long25 = resolve(backend, 'data/research/dividend-low-vol-stock-v3/long25');
const sha = (value: Buffer | string): string => createHash('sha256').update(value).digest('hex');
const read = <T>(path: string): T => JSON.parse(readFileSync(path, 'utf8')) as T;
const canonical = (value: unknown): string => `${JSON.stringify(value, (_key, item) => item, 2)}\n`;

type Plan = { partitions: Array<{ domain: string; identity: string }> };
const sources = [
  {
    segment: '2006-2009',
    plan: resolve(long25, 'official-history-acquisition-plan.json'),
    physical: resolve(long25, 'official-physical-staging-v2'),
  },
  {
    segment: '2010-2017',
    plan: resolve(backend, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/physical-acquisition-plan.v3.json'),
    physical: resolve(backend, 'data/research/dividend-low-vol-stock-v3/stage17a/2010-2017/physical-staging'),
  },
] as const;

const rows = [] as ReturnType<typeof deriveAnnualCfoToNp>[];
const counts: Record<string, { expectedAnnual: number; derived: number; missing: number }> = {};
for (const source of sources) {
  const plan = read<Plan>(source.plan);
  const annual = plan.partitions.filter((row) => row.domain === 'pit_fundamentals' && row.identity.endsWith('Q4'));
  let derived = 0;
  for (const partition of annual) {
    const path = resolve(source.physical, partition.identity.replaceAll('|', '__'), 'partition.json');
    const bytes = readFileSync(path);
    const payload = JSON.parse(bytes.toString('utf8')) as { value: Long25FundamentalPartition['value'] };
    const row = deriveAnnualCfoToNp({ identity: partition.identity, sourceSha256: sha(bytes), value: payload.value });
    if (row) { rows.push(row); derived += 1; }
  }
  counts[source.segment] = { expectedAnnual: annual.length, derived, missing: annual.length - derived };
}
const usable = rows.filter((row): row is NonNullable<typeof row> => row !== null).sort((a, b) => a.identity.localeCompare(b.identity));
const output = {
  schemaVersion: 'dlv3.u2-long25-semantic-adapter.v1',
  transformId: 'long25.same_period_operating_cashflow_over_parent_net_profit.v1',
  contractSha256: '462bd20509b64b43096dcc7dbf1e6f2ab138c432887017166879c5dc3fd3225f',
  addendumSha256: 'd954f8e3dea01181597e51dea5b3a894f7aa13272cc8c4d39e25177d231ce26d',
  segments: counts,
  expectedAnnual: Object.values(counts).reduce((sum, row) => sum + row.expectedAnnual, 0),
  derived: usable.length,
  missing: Object.values(counts).reduce((sum, row) => sum + row.missing, 0),
  coverage: usable.length / Object.values(counts).reduce((sum, row) => sum + row.expectedAnnual, 0),
  identitySha256: semanticIdentity(usable),
  rows: usable,
  counters: { futureRowsUsed: 0, holdoutReuses: 0, productionDatabaseOpens: 0 },
};
const path = resolve(long25, 'replay-work/semantic-cfo-to-np.json');
mkdirSync(dirname(path), { recursive: true });
const bytes = canonical(output);
writeFileSync(path, bytes);
process.stdout.write(`${JSON.stringify({ output: path, sha256: sha(bytes), expectedAnnual: output.expectedAnnual, derived: output.derived, coverage: output.coverage })}\n`);
