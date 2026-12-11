#!/usr/bin/env node
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';

import { canonicalJson } from '../../../src/research/dividend-low-vol-stock-v3/studies/contracts.js';

const EXPECTED_MANIFEST_SHA256 = '0e482a6d633df45a459d7d647f0f7e9fd8662b67bad0922ba580a729bddb5cc3';
const argv = process.argv.slice(2);
const at = (name: string): string => { const index = argv.indexOf(`--${name}`); if (index < 0 || !argv[index + 1]) throw new Error(`missing --${name}`); return argv[index + 1]!; };
const stage7aRoot = resolve(at('stage7a-root'));
const output = resolve(at('output'));
const manifestPath = resolve(stage7aRoot, 'manifest.json');
const manifestBytes = readFileSync(manifestPath);
const observedManifest = createHash('sha256').update(manifestBytes).digest('hex');
if (observedManifest !== EXPECTED_MANIFEST_SHA256) throw new Error(`STAGE11_INPUT_IDENTITY_MISMATCH: ${observedManifest}`);

type Partition = { partitionKey: string; path: string; sha256: string; state: string };
type Manifest = { domains: Array<{ domain: string; partitions: Partition[] }> };
const manifest = JSON.parse(manifestBytes.toString('utf8')) as Manifest;
const masters = manifest.domains.find((domain) => domain.domain === 'security_master')?.partitions ?? [];
if (masters.length !== 508) throw new Error(`STAGE11_UNIVERSE_DENOMINATOR_MISMATCH: ${masters.length}`);
const periods = [
  { year: 2018, from: '2018-01-01', to: '2018-12-31' },
  { year: 2019, from: '2019-01-01', to: '2019-12-31' },
  { year: 2020, from: '2020-01-01', to: '2020-09-30' },
] as const;
const sha = (value: string | Buffer): string => createHash('sha256').update(value).digest('hex');
const partitions: Array<Record<string, unknown>> = [];
for (const master of [...masters].sort((left, right) => left.partitionKey.localeCompare(right.partitionKey))) {
  const bytes = readFileSync(resolve(stage7aRoot, master.path));
  if (sha(bytes) !== master.sha256) throw new Error(`STAGE11_SECURITY_MASTER_DRIFT: ${master.partitionKey}`);
  const payload = JSON.parse(bytes.toString('utf8')) as { rows: Array<{ code: string; ipoDate: string; outDate: string; status: string; type: string }> };
  const row = payload.rows[0];
  if (!row) throw new Error(`STAGE11_SECURITY_MASTER_EMPTY: ${master.partitionKey}`);
  const symbol = master.partitionKey.split('|')[1]!;
  for (const period of periods) {
    const structuralEmpty = row.ipoDate > period.to || (row.outDate !== '' && row.outDate < period.from);
    partitions.push({
      identity: `raw_ohlc|${symbol}|${period.year}`,
      symbol,
      providerCode: `${symbol.startsWith('6') ? 'sh' : 'sz'}.${symbol}`,
      year: period.year,
      from: period.from,
      to: period.to,
      expectedAdjustflag: '3',
      structuralEmpty,
      listingIdentity: { ipoDate: row.ipoDate, outDate: row.outDate || null, sourceSha256: master.sha256 },
    });
  }
}
const identities = partitions.map((partition) => partition['identity']);
const plan = {
  schemaVersion: 'dlv3.stage11-early-ohlc-acquisition-plan.v1',
  status: 'PLANNED_NOT_AUTHORIZED_NOT_ACQUIRED',
  contractSha256: '48dccecace65e001144c7ac487e911287de77dce2417c61b3d142f6410f84f8f',
  sourceUniverse: { runId: 'DLV3-STAGE7A-R1-20261027T090841Z', manifestSha256: observedManifest, symbols: masters.length },
  scope: { from: '2018-01-01', to: '2020-09-30', providers: ['public_free_no_credential_only'], fields: ['date', 'code', 'open', 'high', 'low', 'close', 'preclose', 'volume', 'amount', 'tradestatus', 'isST', 'adjustflag'] },
  expectedPartitions: partitions.length,
  identitySetSha256: sha(canonicalJson(identities)),
  networkRequestsPerformed: 0,
  partitions,
};
mkdirSync(dirname(output), { recursive: true });
writeFileSync(output, `${JSON.stringify(plan, null, 2)}\n`, 'utf8');
process.stdout.write(`${JSON.stringify({ status: plan.status, expectedPartitions: partitions.length, identitySetSha256: plan.identitySetSha256, output })}\n`);
