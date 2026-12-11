#!/usr/bin/env node
import assert from 'node:assert/strict';
import { FROZEN_MAINTENANCE_CATALOG, buildMaintenanceCatalog, type ObservedArtifactHashes } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/catalog.js';
import { evaluateObservation } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/health.js';
import { buildAuditPacket } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/export.js';

const hashes = Object.fromEntries(FROZEN_MAINTENANCE_CATALOG.map((row) => [row.versionId, row.artifactSha256])) as ObservedArtifactHashes;
const valid = { versionId: 'U2', artifactSha256: hashes.U2, observedAt: '2026-10-29T00:00:00.000Z', asOf: '2026-10-29T00:00:00.000Z', coverageComplete: true, identityDrift: false, metricDiscrepancy: false, dataBlocked: false } as const;
const cases = [
  ['hash-drift', () => buildMaintenanceCatalog({ ...hashes, U2: 'f'.repeat(64) }), 'MAINTENANCE_ARTIFACT_HASH_DRIFT'],
  ['missing-evidence', () => buildMaintenanceCatalog({ U2: hashes.U2 } as never), 'MAINTENANCE_EXACT_SET_MISMATCH'],
  ['unknown-lifecycle-input', () => evaluateObservation({ ...valid, versionId: 'Z9' } as never), 'MAINTENANCE_UNKNOWN_VERSION'],
  ['artifact-substitution', () => evaluateObservation({ ...valid, artifactSha256: hashes.X2 }), 'MAINTENANCE_ARTIFACT_HASH_DRIFT'],
  ['future-time', () => evaluateObservation({ ...valid, observedAt: '2026-10-30T00:00:00.000Z' }), 'MAINTENANCE_TIME_ORDER'],
  ['shape-expansion', () => evaluateObservation({ ...valid, promote: true } as never), 'MAINTENANCE_OBSERVATION_EXACT_SET'],
] as const;
let passed = 0;
for (const [name, fault, code] of cases) {
  const control = buildAuditPacket(buildMaintenanceCatalog(hashes), [evaluateObservation(valid)]).contentHash;
  assert.throws(fault, new RegExp(code, 'u'));
  const recovery = buildAuditPacket(buildMaintenanceCatalog(hashes), [evaluateObservation(valid)]).contentHash;
  assert.equal(recovery, control);
  passed += 1;
  process.stdout.write(`PASS ${name}\n`);
}
process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.maint1-falsification.v1', passed, failed: 0, skipped: 0 })}\n`);

