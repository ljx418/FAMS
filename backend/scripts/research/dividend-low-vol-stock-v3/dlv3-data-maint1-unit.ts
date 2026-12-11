#!/usr/bin/env node
import assert from 'node:assert/strict';
import { buildMaintenanceCatalog, FROZEN_MAINTENANCE_CATALOG, type ObservedArtifactHashes } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/catalog.js';
import { evaluateObservation } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/health.js';
import { buildAuditPacket } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/export.js';
import type { ObservationMetadata } from '../../../src/research/dividend-low-vol-stock-v3/maintenance/contracts.js';

const hashes = Object.fromEntries(FROZEN_MAINTENANCE_CATALOG.map((row) => [row.versionId, row.artifactSha256])) as ObservedArtifactHashes;
const observation = (versionId: 'U2' | 'V3' | 'X2' | 'X2Q', patch: Partial<ObservationMetadata> = {}): ObservationMetadata => ({
  versionId, artifactSha256: hashes[versionId], observedAt: '2026-10-29T00:00:00.000Z', asOf: '2026-10-29T00:00:00.000Z',
  coverageComplete: true, identityDrift: false, metricDiscrepancy: false, dataBlocked: false, ...patch,
});
let passed = 0;
const check = (name: string, run: () => void) => { run(); passed += 1; process.stdout.write(`PASS ${name}\n`); };
const rejects = (name: string, run: () => void, pattern: RegExp) => check(name, () => assert.throws(run, pattern));

check('M1-01 exact catalog', () => assert.deepEqual(buildMaintenanceCatalog(hashes).map((row) => row.versionId), ['U2', 'V3', 'X2', 'X2Q']));
rejects('M1-01 hash drift', () => buildMaintenanceCatalog({ ...hashes, U2: '0'.repeat(64) }), /MAINTENANCE_ARTIFACT_HASH_DRIFT/u);
rejects('M1-01 missing identity', () => buildMaintenanceCatalog({ U2: hashes.U2 } as never), /MAINTENANCE_EXACT_SET_MISMATCH/u);
check('M1-02 unfavorable metrics retained', () => assert.equal(buildMaintenanceCatalog(hashes).find((row) => row.versionId === 'X2Q')?.metrics.maxDrawdown, 0.24244140097606381));
check('M1-03 X2Q retirement visible', () => assert.equal(buildMaintenanceCatalog(hashes).find((row) => row.versionId === 'X2Q')?.lifecycle, 'retired_qualification'));
check('M1-04 healthy', () => assert.equal(evaluateObservation(observation('U2')).health, 'healthy'));
check('M1-04 retired terminal', () => assert.equal(evaluateObservation(observation('X2Q', { identityDrift: true })).health, 'retired'));
rejects('M1-04 unknown version', () => evaluateObservation(observation('BAD' as never)), /MAINTENANCE_UNKNOWN_VERSION/u);
check('M1-05 stale after seven days', () => assert.equal(evaluateObservation(observation('U2', { asOf: '2026-11-06T00:00:00.000Z' })).health, 'stale'));
check('M1-05 seven days allowed', () => assert.equal(evaluateObservation(observation('U2', { asOf: '2026-11-05T00:00:00.000Z' })).health, 'healthy'));
rejects('M1-05 future observation', () => evaluateObservation(observation('U2', { observedAt: '2026-10-30T00:00:00.000Z' })), /MAINTENANCE_TIME_ORDER/u);
rejects('M1-05 extra field', () => evaluateObservation({ ...observation('U2'), extra: true } as never), /MAINTENANCE_OBSERVATION_EXACT_SET/u);
check('M1-05 blocked precedence', () => assert.equal(evaluateObservation(observation('U2', { dataBlocked: true, asOf: '2026-11-30T00:00:00.000Z' })).health, 'data_blocked'));
check('M1-05 incomplete coverage', () => assert.equal(evaluateObservation(observation('U2', { coverageComplete: false })).health, 'data_blocked'));
check('M1-05 identity drift review', () => assert.deepEqual(evaluateObservation(observation('U2', { identityDrift: true })).reasons, ['IDENTITY_DRIFT']));
check('M1-05 metric drift review', () => assert.equal(evaluateObservation(observation('U2', { metricDiscrepancy: true })).humanReviewRequired, true));
check('M1-06 health cannot promote', () => assert.equal(buildMaintenanceCatalog(hashes).every((row) => row.eligibility === 'production_ineligible'), true));
const decisions = ['U2', 'V3', 'X2', 'X2Q'].map((id) => evaluateObservation(observation(id as never)));
const packet = buildAuditPacket(buildMaintenanceCatalog(hashes), decisions);
check('M1-07 deterministic export', () => assert.equal(packet.contentHash, buildAuditPacket([...buildMaintenanceCatalog(hashes)].reverse(), [...decisions].reverse()).contentHash));
check('M1-07 capability closed', () => assert.deepEqual(Object.values(packet.capabilities), [false, false, false, false, false, false]));
check('M1-09 failed gates retained', () => assert.equal(packet.catalog.every((row) => row.failedGates.length > 0), true));

process.stdout.write(`${JSON.stringify({ schemaVersion: 'dlv3.maint1-unit.v1', passed, failed: 0, skipped: 0 })}\n`);

