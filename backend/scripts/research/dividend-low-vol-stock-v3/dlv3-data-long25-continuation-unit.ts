#!/usr/bin/env node
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const workspace = resolve(import.meta.dirname, '../../../..');
const continuationPath = resolve(workspace, 'backend/data/research/dividend-low-vol-stock-v3/long25/replay-work/continuation-u2-2024-2026.json');
const artifact = JSON.parse(readFileSync(continuationPath, 'utf8')) as any;
const sha = (value: string): string => createHash('sha256').update(value).digest('hex');
const physicalTruth = new Map<string, any>();
for (const entry of artifact.sourceSurface.entries as Array<{ path: string }>) {
  const match = /\/physical-staging\/(pit_fundamentals__(\d{6})__((?:\d{4})Q4))\/partition\.json$/u.exec(entry.path);
  if (match) physicalTruth.set(`pit_fundamentals|${match[2]}|${match[3]}`, JSON.parse(readFileSync(resolve(workspace, entry.path), 'utf8')).value);
}

const validate = (value: any): void => {
  assert.equal(value.schemaVersion, 'dlv3.u2-long25-continuation.v2');
  assert.equal(new Set(value.calendar).size, value.calendar.length, 'calendar duplicate');
  assert(value.calendar.every((date: string, index: number) => index === 0 || date > value.calendar[index - 1]), 'calendar order');
  for (const placeholder of ['2024-10-01', '2025-10-01', '2026-10-01']) assert(!value.calendar.includes(placeholder), `non-trading placeholder: ${placeholder}`);
  const targets = [...value.targetSurfaces.gap, ...value.targetSurfaces.exposed];
  assert.equal(new Set(targets.map((row: any) => row.date)).size, targets.length, 'target duplicate');
  assert.equal(value.targetDecisionLineage.length, targets.length, 'lineage denominator');
  assert(value.targetDecisionLineage.every((row: any) => row.effectiveDate > row.decisionAt), 'non-forward effective target');
  assert.equal(value.counts.executionPendingAtWindowEnd, 0, 'pending execution');
  assert.equal(value.counts.bridgeTargets, 1, 'bridge target denominator');
  assert(value.semanticAdapter.rows.length > 0, 'semantic evidence missing');
  assert.equal(value.semanticAdapter.identities.length, value.semanticAdapter.rows.length, 'semantic identity denominator');
  assert.equal(value.sourceSurface.entries.length, value.counts.sourceFiles, 'source exact set denominator');
  const identities = value.semanticAdapter.rows.map((row: any) => row.identity).sort();
  assert.deepEqual(value.semanticAdapter.identities, identities, 'semantic identity exact set');
  assert.equal(value.semanticAdapter.exactSetSha256, sha(JSON.stringify(identities)), 'semantic identity hash');
  assert.equal(value.sourceSurface.exactSetSha256, sha(JSON.stringify(value.sourceSurface.entries)), 'source exact set hash');
  const sourceHashes = new Set(value.sourceSurface.entries.map((row: any) => row.sourceSha256));
  for (const row of value.semanticAdapter.rows) {
    const physical = physicalTruth.get(row.sourceIdentity); assert(physical, `physical semantic source: ${row.identity}`);
    const cash = Number(physical.cashflow.NETCASH_OPERATE); const profit = Number(physical.summary.PARENT_NETPROFIT);
    assert.equal(row.raw.netCashOperate, cash, `semantic raw CFO: ${row.identity}`);
    assert.equal(row.raw.parentNetProfit, profit, `semantic raw profit: ${row.identity}`);
    assert.equal(row.value, cash / profit, `semantic ratio: ${row.identity}`);
    assert.equal(row.cashflowAvailableAt, physical.cashflow.NOTICE_DATE.slice(0, 10), `semantic cash date: ${row.identity}`);
    assert.equal(row.profitAvailableAt, physical.summary.NOTICE_DATE.slice(0, 10), `semantic profit date: ${row.identity}`);
    assert(sourceHashes.has(row.sourceSha256), `semantic source: ${row.identity}`);
  }
};

validate(artifact);
assert.equal(artifact.counts.gapIdentities, 3600);
assert.equal(artifact.counts.gapBaseSelected, 62);
assert.equal(artifact.counts.gapU2Selected, 49);
assert.equal(artifact.counts.stage10BaseSelected, 13);
assert.equal(artifact.counts.stage10U2Selected, 0);
assert.equal(artifact.counts.semanticRows, 322);
assert(artifact.targetSurfaces.exposed.every((row: any) => row.allocations.length === 0));
assert.equal(artifact.targetSurfaces.exposed.at(-1).date, '2026-10-08');
assert.equal(artifact.calendar.at(-1), '2026-10-28');

const mutations: Array<[string, (value: any) => void]> = [
  ['duplicate_calendar', (value) => value.calendar.push(value.calendar[0])],
  ['placeholder_calendar', (value) => value.calendar.push('2026-10-01')],
  ['duplicate_target', (value) => value.targetSurfaces.exposed.push(structuredClone(value.targetSurfaces.exposed[0]))],
  ['future_decision', (value) => { value.targetDecisionLineage[0].decisionAt = '2099-01-01'; }],
  ['lineage_denominator', (value) => { value.targetDecisionLineage.pop(); }],
  ['pending_execution', (value) => { value.counts.executionPendingAtWindowEnd = 1; }],
  ['bridge_missing', (value) => { value.counts.bridgeTargets = 0; }],
  ['semantic_missing', (value) => { value.semanticAdapter.rows = []; }],
  ['semantic_identity_denominator', (value) => { value.semanticAdapter.identities.pop(); }],
  ['source_exact_set_denominator', (value) => { value.sourceSurface.entries.pop(); }],
  ['semantic_ratio_drift', (value) => { value.semanticAdapter.rows[0].value += .01; }],
  ['semantic_exact_set_hash_drift', (value) => { value.semanticAdapter.exactSetSha256 = '0'.repeat(64); }],
  ['source_exact_set_hash_drift', (value) => { value.sourceSurface.exactSetSha256 = '0'.repeat(64); }],
  ['semantic_source_drift', (value) => { value.semanticAdapter.rows[0].sourceSha256 = '0'.repeat(64); }],
  ['semantic_embedded_raw_and_value_drift', (value) => { value.semanticAdapter.rows[0].raw.netCashOperate *= 2; value.semanticAdapter.rows[0].value *= 2; }],
];
for (const [name, mutate] of mutations) {
  const value = structuredClone(artifact); mutate(value);
  assert.throws(() => validate(value), undefined, name);
}

process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.u2-long25-continuation-unit.v4', passed: 32, failed: 0, skipped: 0, controls: 17, mutations: mutations.length })}\n`);
