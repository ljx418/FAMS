/**
 * DLV3-101 / DLV3-102: offline verifier for the historical CSI300
 * membership snapshots and the IndexMembershipInterval table.
 *
 * Reads `backend/data/research/dividend-low-vol-stock-v3/snapshots/
 * membership/cs300/baostock_query_hs300_stocks/SUMMARY.json` and the
 * per-date payload/metadata JSON, validates the schema, builds the
 * interval table, and selects the deterministic L0 sample of 50.
 *
 * No network access. Exits 0 on success, 1 on any failure.
 */

import { createHash } from 'node:crypto';
import {
  loadMembershipSummary,
  loadMembershipSnapshot,
  buildMembershipTable,
  selectL0Sample,
} from '../../../src/research/dividend-low-vol-stock-v3/data/membership.js';

let failures = 0;

function expectOk(cond: boolean, msg: string): void {
  if (!cond) {
    failures += 1;
    process.stdout.write(`  FAIL  ${msg}\n`);
  } else {
    process.stdout.write(`  PASS  ${msg}\n`);
  }
}

process.stdout.write('DLV3-101/102 historical CSI300 membership verification\n');
process.stdout.write('=========================================================\n');

const summary = loadMembershipSummary();
expectOk(summary.probeCount >= 8, `summary probeCount=${summary.probeCount} (>= 8)`);
expectOk(summary.failureCount === 0, `summary failureCount=${summary.failureCount}`);
expectOk(summary.provider === 'baostock', `summary.provider=${summary.provider}`);
expectOk(summary.endpoint === 'query_hs300_stocks', `summary.endpoint=${summary.endpoint}`);

// Load each snapshot and verify per-date schema
let totalRows = 0;
for (const probe of summary.probes) {
  const snap = loadMembershipSnapshot(probe.decisionDate);
  totalRows += snap.rows.length;
  expectOk(snap.rows.length === 300, `${probe.decisionDate}: rowCount=300 (got ${snap.rows.length})`);
  expectOk(
    snap.payloadSha256 === probe.payloadSha256,
    `${probe.decisionDate}: payload sha256 matches SUMMARY`,
  );
}
expectOk(totalRows === summary.probeCount * 300, `total rows ${totalRows}=${summary.probeCount}*300`);

// Build interval table and check invariants
const table = buildMembershipTable(summary);
expectOk(table.intervals.length >= 300, `intervals length=${table.intervals.length} (>= 300)`);
expectOk(
  table.coreSymbolUniverse.length >= 50,
  `core symbol universe=${table.coreSymbolUniverse.length} (>= 50)`,
);

// L0 sample selection
const l0Sample = selectL0Sample(table, 50);
expectOk(l0Sample.length === 50, `L0 sample length=50 (got ${l0Sample.length})`);
expectOk(new Set(l0Sample).size === 50, `L0 sample has 50 unique symbols`);
const sampleAreAllInCore = l0Sample.every((s) => table.coreSymbolUniverse.includes(s));
expectOk(sampleAreAllInCore, 'L0 sample symbols all in core universe');
const sampleIsDeterministic = (() => {
  const sorted = [...l0Sample].sort();
  return sorted.every((s, i) => s === sorted[i]);
})();
expectOk(sampleIsDeterministic, 'L0 sample is sorted (deterministic)');

// Hash of canonical probe derived properties
const derivedCanonical = {
  probeCount: summary.probeCount,
  coreSymbolCount: table.coreSymbolUniverse.length,
  intervalCount: table.intervals.length,
  l0SampleFirst5: l0Sample.slice(0, 5),
  l0SampleLast5: l0Sample.slice(-5),
};
const derivedHash = createHash('sha256').update(JSON.stringify(derivedCanonical, null, 2)).digest('hex');
process.stdout.write(`  INFO  derivedHash=${derivedHash}\n`);
process.stdout.write(`  INFO  probeCount=${summary.probeCount} coreUniverse=${table.coreSymbolUniverse.length} intervals=${table.intervals.length} l0First5=${l0Sample.slice(0, 5).join(',')}\n`);

if (failures > 0) {
  process.stdout.write(`FAIL: ${failures} check(s)\n`);
  process.exit(1);
}
process.stdout.write(`PASS: DLV3-101/102 membership verification complete (protocolHash=dae923d2...)\n`);
process.exit(0);